/**
 * Acao de saida assinada `conceder_rodadas_gratis` para a plataforma da casa (docs/CONTRATO-ACOES-DE-SAIDA.md).
 * Assinatura HMAC-SHA256 igual a do contrato de eventos (`signPayload`), retentativas com backoff e idempotencia por (casa, chave).
 */
import { randomBytes } from "node:crypto";
import { Injectable, Logger } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { signPayload, type SessionUser } from "@crm/shared";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { allowedBrand } from "../auth/permissions.js";
import { badRequest, iso, notFound } from "../common/http.js";
import { now as clockNow } from "../common/clock.js";
import { safeRequest } from "../common/safe-fetch.js";
import { freeRoundsCost } from "./stats.js";

/** "0.50000000" -> "0.5" (valores monetarios vao como string decimal). */
export const trimDec = (v: unknown): string => String(v).includes(".") ? String(v).replace(/0+$/, "").replace(/\.$/, "") : String(v);
export const ACTION_KIND = "conceder_rodadas_gratis" as const;
export const MAX_ATTEMPTS = 8;
/** Backoff: 1, 2, 4, 8, 16, 32, 64 min (teto 6h) apos a falha numero `attempts`. */
export const backoffMinutes = (attempts: number) => Math.min(2 ** Math.max(attempts - 1, 0), 360);

export interface FreeRoundsPayload {
  action: typeof ACTION_KIND; action_id: string; idempotency_key: string; occurred_at: string; brand_id: string;
  player: { external_id: string };
  free_rounds: { game_id: string; provider: string | null; rounds: number; value_per_round: string; currency: string; bonus_id: string; bonus_name: string; expires_at: string | null };
}
/** Corpo cru + cabecalhos (a assinatura cobre `timestamp.corpo`, como no contrato de eventos). */
export function buildSignedRequest(secret: string, payload: FreeRoundsPayload, ts: number): { raw: string; headers: Record<string, string> } {
  const raw = JSON.stringify(payload);
  return {
    raw,
    headers: {
      "content-type": "application/json", "x-timestamp": String(ts), "x-signature": signPayload(secret, ts, raw),
      "x-idempotency-key": payload.idempotency_key, "x-action": payload.action, "user-agent": "CAIYUAN-CRM/1",
    },
  };
}

/** Chamada pelo enfileirador quando uma oferta de bonus `rodadas_gratis` e registrada (sem DI: usa so a transacao). */
export async function enqueueFreeRoundsForOffer(tx: Tx, o: { tenantId: string; brandId: string; playerId: string; bonusId: string; messageId: string }): Promise<string | null> {
  const b = await one(tx, sql`select * from bonus_catalog where id = ${o.bonusId}`);
  if (!b || b.type !== "rodadas_gratis" || !b.fs_game_id) return null;
  const p = await one(tx, sql`select external_id from players where id = ${o.playerId}`);
  const g = await one(tx, sql`select provider, rtp::text as rtp, fs_provider_fee_pct::text as fee from cost_games where game_id = ${b.fs_game_id}`);
  const cost = freeRoundsCost({ rounds: b.fs_rounds, valuePerRound: String(b.fs_value_per_round), rtpPct: g?.rtp ?? "96", providerFeePct: g?.fee ?? "0" });
  const key = `frs:${o.bonusId}:${o.playerId}:${o.messageId}`;
  const payload: FreeRoundsPayload = {
    action: ACTION_KIND, action_id: "", idempotency_key: key, occurred_at: clockNow().toISOString(), brand_id: o.brandId, player: { external_id: p!.external_id },
    free_rounds: {
      game_id: b.fs_game_id, provider: g?.provider ?? null, rounds: b.fs_rounds, value_per_round: trimDec(b.fs_value_per_round),
      currency: b.fs_currency ?? "", bonus_id: b.id, bonus_name: b.name, expires_at: b.valid_until ? new Date(b.valid_until).toISOString() : null,
    },
  };
  const ins = await one(tx, sql`
    insert into outbound_actions (tenant_id, brand_id, player_id, kind, idempotency_key, payload, expected_cost)
    values (${o.tenantId}, ${o.brandId}, ${o.playerId}, ${ACTION_KIND}, ${key}, '{}'::jsonb, ${cost.total})
    on conflict (brand_id, idempotency_key) do nothing returning id`);
  if (!ins) return null; // ja enfileirada (idempotencia)
  payload.action_id = ins.id;
  await tx.execute(sql`update outbound_actions set payload = ${JSON.stringify(payload)}::jsonb where id = ${ins.id}`);
  return ins.id;
}

const endpointSchema = z.object({ url: z.string().url().max(500), enabled: z.boolean().optional(), rotateSecret: z.boolean().optional() });
export const endpointBody = endpointSchema;

@Injectable()
export class OutboundActionsService {
  private readonly log = new Logger(OutboundActionsService.name);
  private last = 0;
  constructor(private readonly db: DbService, private readonly crypto: CryptoService, private readonly audit: AuditService) {}

  // ------------------------------------------------------------------ configuracao por casa
  async getEndpoint(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.assertBrand(tx, user, brandId);
      const e = await one(tx, sql`select url, enabled, updated_at from action_endpoints where brand_id = ${brandId}`);
      return e ? { configured: true, url: e.url, enabled: e.enabled, updatedAt: iso(e.updated_at) } : { configured: false, url: null, enabled: false, updatedAt: null };
    });
  }
  /** Salva a URL da plataforma da casa. O segredo HMAC e mostrado UMA vez (ao criar ou girar). */
  async putEndpoint(user: SessionUser, brandId: string, body: z.infer<typeof endpointSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.assertBrand(tx, user, brandId);
      const u = new URL(body.url);
      if (u.protocol !== "https:" && !(process.env.ACTIONS_ALLOW_HTTP === "1" && u.protocol === "http:")) throw badRequest("a URL precisa ser https");
      const cur = await one(tx, sql`select 1 from action_endpoints where brand_id = ${brandId}`);
      let secret: string | null = null;
      if (!cur || body.rotateSecret) secret = "whsec_" + randomBytes(24).toString("hex");
      if (!cur) {
        await tx.execute(sql`insert into action_endpoints (tenant_id, brand_id, url, secret_enc, enabled) values (${user.tenantId}, ${brandId}, ${body.url}, ${this.crypto.encrypt(secret!)}, ${body.enabled ?? true})`);
      } else {
        await tx.execute(sql`update action_endpoints set url = ${body.url}, enabled = ${body.enabled ?? true}, ${secret ? sql`secret_enc = ${this.crypto.encrypt(secret)},` : sql``} updated_at = now() where brand_id = ${brandId}`);
      }
      // acoes que estavam esperando uma URL voltam para a fila
      await tx.execute(sql`update outbound_actions set status = 'pendente', next_attempt_at = now() where brand_id = ${brandId} and status = 'sem_endpoint'`);
      await this.audit.log(tx, user.tenantId, user, "actions.endpoint", { type: "brand", id: brandId }, { url: body.url, enabled: body.enabled ?? true, rotated: !!secret }, ip);
      return { configured: true, url: body.url, enabled: body.enabled ?? true, secret };
    });
  }
  private async assertBrand(tx: Tx, user: SessionUser, brandId: string) {
    if (!allowedBrand(user, brandId) || !(await one(tx, sql`select 1 from brands where id = ${brandId}`))) throw notFound("casa");
  }

  async list(user: SessionUser, brandId?: string, limit = 100) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = await rows(tx, sql`select * from outbound_actions ${brandId ? sql`where brand_id = ${brandId}` : sql``} order by created_at desc limit ${Math.min(limit, 500)}`);
      return r.filter((a) => allowedBrand(user, a.brand_id)).map((a) => ({
        id: a.id, brandId: a.brand_id, playerId: a.player_id, kind: a.kind, status: a.status, attempts: a.attempts, lastError: a.last_error, lastStatus: a.last_status,
        expectedCost: String(a.expected_cost), createdAt: iso(a.created_at), sentAt: iso(a.sent_at), nextAttemptAt: iso(a.next_attempt_at),
      }));
    });
  }
  async retry(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const a = await one(tx, sql`select brand_id from outbound_actions where id = ${id}`);
      if (!a || !allowedBrand(user, a.brand_id)) throw notFound("acao");
      await tx.execute(sql`update outbound_actions set status = 'pendente', attempts = 0, next_attempt_at = now() where id = ${id} and status in ('desistiu','rejeitada','sem_endpoint')`);
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------ entrega
  /** Tick (no maximo 1x por 10s por processo): entrega as acoes vencidas de todos os tenants. */
  async dispatchAll(force = false): Promise<number> {
    if (!force && Date.now() - this.last < 10_000) return 0;
    this.last = Date.now();
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let n = 0;
    for (const t of tenants) n += await this.dispatchTenant(t.id).catch((e) => { this.log.warn(`acoes de saida (${t.id}): ${(e as Error).message}`); return 0; });
    return n;
  }
  async dispatchTenant(tenantId: string, limit = 50): Promise<number> {
    const due = await this.db.withTenant(tenantId, (tx) => rows(tx, sql`select id from outbound_actions where (status = 'pendente' and next_attempt_at <= ${clockNow()}) or (status = 'enviando' and locked_until < now()) order by next_attempt_at limit ${limit}`));
    let n = 0;
    for (const a of due) { await this.deliver(tenantId, a.id); n++; }
    return n;
  }

  /** Uma tentativa de entrega. 2xx = enviada; 4xx (exceto 408/429) = rejeitada (nao repete); demais = tenta de novo com backoff ate MAX_ATTEMPTS. */
  async deliver(tenantId: string, id: string): Promise<{ status: string; httpStatus?: number }> {
    const ctx = await this.db.withTenant(tenantId, async (tx) => {
      const a = await one(tx, sql`select * from outbound_actions where id = ${id} for update`);
      // V15-10: so entrega quem RESERVA a linha (pendente, ou 'enviando' com lease vencido de um processo que caiu); o outro processo ve 'enviando' e sai.
      if (!a || !(a.status === "pendente" || (a.status === "enviando" && a.locked_until && new Date(a.locked_until).getTime() < Date.now()))) return null;
      const e = await one(tx, sql`select url, secret_enc, enabled from action_endpoints where brand_id = ${a.brand_id}`);
      if (!e || !e.enabled) {
        await tx.execute(sql`update outbound_actions set status = 'sem_endpoint', last_error = 'sem URL configurada para esta casa' where id = ${id}`);
        return { done: "sem_endpoint" };
      }
      await tx.execute(sql`update outbound_actions set status = 'enviando', locked_until = now() + interval '2 minutes' where id = ${id}`);
      return { a, url: e.url as string, secret: this.crypto.decrypt(e.secret_enc) };
    });
    if (!ctx) return { status: "ignorada" };
    if ("done" in ctx) return { status: ctx.done as string };
    let httpStatus = 0, err: string | null = null;
    try {
      const req = buildSignedRequest(ctx.secret, ctx.a.payload as FreeRoundsPayload, Math.floor(Date.now() / 1000));
      // V15-1: DNS resolvido uma vez, IP validado e usado na conexao; redirect nunca e seguido (3xx = falha).
      const res = await safeRequest(ctx.url, {
        method: "POST", headers: req.headers, body: req.raw, timeoutMs: 10_000, maxBytes: 64_000,
        allowPrivate: process.env.ACTIONS_ALLOW_PRIVATE_HOSTS === "1", allowHttp: process.env.ACTIONS_ALLOW_HTTP === "1", redirect: "manual",
      });
      httpStatus = res.status;
      if (res.status < 200 || res.status >= 300) err = `HTTP ${res.status}`;
    } catch (e) {
      err = (e as Error).message.slice(0, 200);
    }
    return this.db.withTenant(tenantId, async (tx) => {
      const attempts = ctx.a.attempts + 1;
      if (!err) {
        await tx.execute(sql`update outbound_actions set status = 'enviada', attempts = ${attempts}, sent_at = ${clockNow()}, last_error = null, last_status = ${httpStatus}, locked_until = null where id = ${id}`);
        return { status: "enviada", httpStatus };
      }
      const permanent = httpStatus >= 400 && httpStatus < 500 && httpStatus !== 408 && httpStatus !== 429;
      const status = permanent ? "rejeitada" : attempts >= MAX_ATTEMPTS ? "desistiu" : "pendente";
      await tx.execute(sql`
        update outbound_actions set status = ${status}, attempts = ${attempts}, last_error = ${err}, last_status = ${httpStatus || null}, locked_until = null,
          next_attempt_at = ${new Date(clockNow().getTime() + backoffMinutes(attempts) * 60_000)} where id = ${id}`);
      return { status, httpStatus };
    });
  }
}
export type { Row };
