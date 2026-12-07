import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { applySaldoCanal } from "../liquidity/balance-event.js";
import { now as clockNow } from "../common/clock.js";
import { sql } from "drizzle-orm";
import {
  HEADERS,
  MAX_BATCH_SIZE,
  TIME_RULES,
  crmEventSchema,
  verifySignature,
  type IngestResponse,
  type IngestResult,
} from "@crm/shared";
import { DbService, one, type Tx } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { ApiException } from "../common/http.js";
import { applyMapping, mappingRulesSchema, type MappingRule } from "./mapping.js";
import { protectPayload, safeJsonParse } from "./pii.js";
import { SecurityService } from "../security/security.service.js";
import { LicenseService } from "../license/license.service.js";
import { QueueService } from "../queue/queue.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { config } from "../config.js";

interface KeyRow {
  id: string;
  tenant_id: string;
  brand_id: string;
  secret_enc: string;
  allowed_ips: string[];
  revoked_at: Date | null;
}

export interface ValidatedEvent {
  ok: true;
  event: Record<string, unknown> & { event_id: string; type: string; player_id: string; occurred_at: string };
  historical: boolean;
  fresh: boolean;
}
export interface InvalidEvent {
  ok: false;
  eventId: string | null;
  reason: string;
  details?: unknown;
}

/** Valida 1 evento ja mapeado contra o contrato v1 + regras de tempo. Puro (exceto `now`). */
export function validateEvent(mapped: Record<string, unknown>, now: Date = clockNow()): ValidatedEvent | InvalidEvent {
  const eventId = typeof mapped.event_id === "string" ? mapped.event_id : null;
  const r = crmEventSchema.safeParse(mapped);
  if (!r.success) {
    const first = r.error.issues[0];
    const where = first?.path.join(".") || "evento";
    return { ok: false, eventId, reason: `invalid_payload: ${where}: ${first?.message ?? "invalido"}`, details: r.error.issues.slice(0, 10) };
  }
  const ev = r.data as ValidatedEvent["event"];
  const occurred = new Date(ev.occurred_at).getTime();
  if (occurred - now.getTime() > TIME_RULES.maxFutureSkewMinutes * 60_000) {
    return { ok: false, eventId, reason: "occurred_at_in_future" };
  }
  const ageMin = (now.getTime() - occurred) / 60_000;
  return {
    ok: true,
    event: ev,
    historical: ageMin > TIME_RULES.historicalAfterDays * 1440,
    fresh: ageMin <= config.freshMinutes,
  };
}

/** Limite de 100 requisicoes/s por chave (janela deslizante simples em memoria). */
class KeyRateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private readonly perSecond = Number(process.env.INGEST_RATE_PER_SECOND ?? 100)) {}
  allow(key: string): boolean {
    const now = Date.now();
    const arr = (this.hits.get(key) ?? []).filter((t) => now - t < 1000);
    if (arr.length >= this.perSecond) {
      this.hits.set(key, arr);
      return false;
    }
    arr.push(now);
    this.hits.set(key, arr);
    if (this.hits.size > 10_000) this.hits.clear();
    return true;
  }
}

/** Limite por IP para requisicoes que FALHAM na autenticacao (chave/assinatura). Impede inundar a chave publica de outro. */
class FailureLimiter {
  private fails = new Map<string, number[]>();
  constructor(private readonly max = Number(process.env.INGEST_MAX_AUTH_FAILURES_PER_MIN ?? 60)) {}
  blocked(ip: string): boolean {
    const now = Date.now();
    const arr = (this.fails.get(ip) ?? []).filter((t) => now - t < 60_000);
    this.fails.set(ip, arr);
    return arr.length >= this.max;
  }
  hit(ip: string) {
    const arr = this.fails.get(ip) ?? [];
    arr.push(Date.now());
    this.fails.set(ip, arr);
    if (this.fails.size > 50_000) this.fails.clear();
  }
}

@Injectable()
export class IngestService {
  private readonly log = new Logger("Ingest");
  private readonly limiter = new KeyRateLimiter();
  private readonly authFailures = new FailureLimiter();

  constructor(
    private readonly db: DbService,
    private readonly crypto: CryptoService,
    private readonly queue: QueueService,
    private readonly realtime: RealtimeService,
    private readonly security: SecurityService,
    private readonly license: LicenseService,
  ) {}

  async ingest(headers: Record<string, string | string[] | undefined>, rawBody: Buffer | undefined, ip: string | undefined): Promise<IngestResponse> {
    const h = (n: string) => {
      const v = headers[n];
      return Array.isArray(v) ? v[0] : v;
    };
    const ipKey = (ip ?? "?").replace(/^::ffff:/, "");
    // 1) IP que acumula falhas de autenticacao e barrado (sem afetar quem assina certo).
    if (this.authFailures.blocked(ipKey)) throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "too_many_auth_failures", "muitas falhas de autenticacao deste IP");
    const fail = (status: number, code: string, msg: string) => {
      this.authFailures.hit(ipKey);
      return new ApiException(status, code, msg);
    };
    const publicKey = h(HEADERS.brandKey);
    if (!publicKey) throw fail(HttpStatus.UNAUTHORIZED, "missing_key", "cabecalho X-Brand-Key ausente");
    const [key] = await this.db.rawRows<KeyRow>(sql`select * from ingest_api_key(${publicKey})`);
    if (!key || key.revoked_at) throw fail(HttpStatus.UNAUTHORIZED, "invalid_key", "chave de API invalida ou revogada");
    if (key.allowed_ips.length && !key.allowed_ips.includes(ipKey)) {
      throw fail(HttpStatus.FORBIDDEN, "ip_not_allowed", "IP de origem nao permitido para esta chave");
    }
    // 2) Assinatura ANTES do limite da chave: requisicao nao assinada nao consome a cota da casa.
    const raw = rawBody?.toString("utf8") ?? "";
    const check = verifySignature(this.crypto.decrypt(key.secret_enc), h(HEADERS.timestamp), h(HEADERS.signature), raw);
    if (!check.ok) {
      throw fail(HttpStatus.UNAUTHORIZED, `signature_${check.reason}`, "assinatura HMAC invalida (confira segredo, timestamp e corpo bruto)");
    }
    // 3) Limite por chave so para requisicoes autenticadas.
    if (!this.limiter.allow(key.id)) throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "rate_limited", "limite de requisicoes por segundo excedido");
    await this.onKeyUsed(key, ipKey);
    // 4) Plano: teste/licenca vencidos = somente leitura (nada novo entra).
    const ent = await this.license.assertWritable(key.tenant_id);
    const isTrial = ent.mode === "hosted_trial" && ent.plan === "trial";
    const trialCap = isTrial ? config.trialMaxPlayers : null;

    let body: unknown;
    try {
      body = safeJsonParse(raw);
    } catch {
      throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_json", "corpo nao e JSON valido");
    }
    const list: unknown[] =
      body && typeof body === "object" && !Array.isArray(body) && Array.isArray((body as { events?: unknown }).events)
        ? (body as { events: unknown[] }).events
        : [body];
    if (list.length === 0) throw new ApiException(HttpStatus.BAD_REQUEST, "empty_batch", "lote vazio");
    if (list.length > MAX_BATCH_SIZE) throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "batch_too_large", `maximo de ${MAX_BATCH_SIZE} eventos por lote`);

    const accepted: { id: string; occurredAt: number; type: string; player: string }[] = [];
    const emits: { eventType: string; status: IngestResult["status"] }[] = [];
    const results = await this.db.withTenant(key.tenant_id, async (tx) => {
      const rules = await this.loadRules(tx, key.brand_id);
      const brandRow = await one(tx, sql`select settings->'countries'->>0 as country, is_demo from brands where id = ${key.brand_id}`);
      const country: string | null = brandRow?.country ?? null;
      // Casa de demonstracao (sem licenca) ou teste gratis hospedado: limite de jogadores novos.
      let demoRoom = Number.POSITIVE_INFINITY;
      const cap = brandRow?.is_demo ? config.demoMaxPlayers : trialCap;
      if (cap !== null) {
        const c = brandRow?.is_demo
          ? await one(tx, sql`select count(*)::int as n from players where brand_id = ${key.brand_id}`)
          : await one(tx, sql`select count(*)::int as n from players`);
        demoRoom = Math.max(0, cap - (c?.n ?? 0));
      }
      // Teste gratis: ate TRIAL_MAX_EVENTS_PER_DAY eventos aceitos por tenant e dia UTC (contador com lock da linha do dia).
      let eventRoom = Number.POSITIVE_INFINITY;
      if (isTrial) {
        await tx.execute(sql`insert into tenant_event_usage (tenant_id, day) values (${key.tenant_id}, (now() at time zone 'utc')::date) on conflict do nothing`);
        const u = await one(tx, sql`select events from tenant_event_usage where tenant_id = ${key.tenant_id} and day = (now() at time zone 'utc')::date for update`);
        eventRoom = Math.max(0, config.trialMaxEventsPerDay - (u?.events ?? 0));
      }
      let acceptedHere = 0;
      const knownPlayers = new Set<string>();
      const out: IngestResult[] = [];
      for (const item of list) {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          out.push({ event_id: null, status: "rejected", reason: "invalid_payload: evento deve ser um objeto" });
          continue;
        }
        const original = item as Record<string, unknown>;
        const mapped = applyMapping(original, rules);
        const v = validateEvent(mapped);
        if (!v.ok) {
          await this.storeRejected(tx, key, mapped, original, country, v);
          out.push({ event_id: v.eventId, status: "rejected", reason: v.reason });
          emits.push({ eventType: typeof mapped.type === "string" ? mapped.type : "", status: "rejected" });
          continue;
        }
        if (acceptedHere >= eventRoom) {
          out.push({ event_id: v.event.event_id, status: "rejected", reason: `trial_daily_limit: o teste gratis aceita ate ${config.trialMaxEventsPerDay} eventos por dia (UTC)` });
          emits.push({ eventType: v.event.type, status: "rejected" });
          continue;
        }
        // Radar de saque: `saldo_canal` nao e de jogador (nao conta no limite de jogadores, nao entra na fila do motor).
        if (v.event.type === "saldo_canal") {
          const res = await applySaldoCanal(tx, key.brand_id, v.event as never);
          const ins = await one(tx, sql`
            insert into events_raw (tenant_id, brand_id, event_id, type, player_ext_id, occurred_at, payload, status, historical, fresh, processed_at, error)
            values (${key.tenant_id}, ${key.brand_id}, ${v.event.event_id}, 'saldo_canal', null, ${v.event.occurred_at}, ${JSON.stringify(v.event)}::jsonb, 'processed', ${v.historical}, ${v.fresh}, now(), ${res === "applied" ? null : `saldo_canal: ${res}`})
            on conflict (brand_id, event_id) where status <> 'rejected' do nothing returning id`);
          out.push({ event_id: v.event.event_id, status: ins ? "accepted" : "duplicate" });
          emits.push({ eventType: "saldo_canal", status: ins ? "accepted" : "duplicate" });
          if (ins) acceptedHere++;
          continue;
        }
        if (demoRoom !== Number.POSITIVE_INFINITY && !knownPlayers.has(v.event.player_id)) {
          const exists = await one(tx, sql`select 1 from players where brand_id = ${key.brand_id} and external_id = ${v.event.player_id}`);
          if (!exists) {
            if (demoRoom <= 0) {
              out.push({ event_id: v.event.event_id, status: "rejected", reason: brandRow?.is_demo
                ? `demo_limit: casa de demonstracao aceita ate ${config.demoMaxPlayers} jogadores; instale uma licenca`
                : `trial_limit: o teste gratis aceita ate ${config.trialMaxPlayers} jogadores` });
              emits.push({ eventType: v.event.type, status: "rejected" });
              continue;
            }
            demoRoom--;
          }
          knownPlayers.add(v.event.player_id);
        }
        // Dados pessoais protegidos antes de gravar (A1 / A-2).
        const payload = protectPayload(this.crypto, v.event, { original: rules.length ? original : null, country });
        const ins = await one(tx, sql`
          insert into events_raw (tenant_id, brand_id, event_id, type, player_ext_id, occurred_at, payload, status, historical, fresh)
          values (${key.tenant_id}, ${key.brand_id}, ${v.event.event_id}, ${v.event.type}, ${v.event.player_id},
                  ${v.event.occurred_at}, ${JSON.stringify(payload)}::jsonb, 'pending', ${v.historical}, ${v.fresh})
          on conflict (brand_id, event_id) where status <> 'rejected' do nothing
          returning id`);
        if (!ins) {
          out.push({ event_id: v.event.event_id, status: "duplicate" });
          emits.push({ eventType: v.event.type, status: "duplicate" });
          continue;
        }
        accepted.push({ id: String(ins.id), occurredAt: new Date(v.event.occurred_at).getTime(), type: v.event.type, player: v.event.player_id });
        acceptedHere++;
        out.push({ event_id: v.event.event_id, status: "accepted" });
        emits.push({ eventType: v.event.type, status: "accepted" });
      }
      if (isTrial && acceptedHere) {
        await tx.execute(sql`update tenant_event_usage set events = events + ${acceptedHere} where tenant_id = ${key.tenant_id} and day = (now() at time zone 'utc')::date`);
      }
      await tx.execute(sql`update api_keys set last_used_at = now() where id = ${key.id}
                           and (last_used_at is null or last_used_at < now() - interval '30 seconds')`);
      return out;
    });

    // Ordem por occurred_at, nunca pela chegada.
    accepted.sort((a, b) => a.occurredAt - b.occurredAt);
    if (accepted.length) await this.queue.enqueueEvents(key.tenant_id, accepted.map((a) => ({ id: a.id, player: a.player })));
    for (const e of emits.slice(0, 50)) {
      this.realtime.emit(key.tenant_id, key.brand_id, { type: "event.ingested", brandId: key.brand_id, ...e });
    }
    return { results };
  }

  /**
   * Ingestao interna (dados de exemplo do teste gratis): mesmo caminho de validacao, protecao de dados e fila,
   * sem HMAC (nao e exposta por HTTP). Retorna quantos eventos foram aceitos.
   */
  async ingestInternal(tenantId: string, brandId: string, events: Record<string, unknown>[]): Promise<number> {
    const results = await this.ingestInternalDetailed(tenantId, brandId, events);
    return results.filter((r) => r.status === "accepted").length;
  }

  /** Mesmo processamento v1 das origens internas, com resultado por evento para relatórios de importação. */
  async ingestInternalDetailed(tenantId: string, brandId: string, events: Record<string, unknown>[], options: { liveAfter?: Date } = {}): Promise<Array<{ eventId: string | null; status: "accepted" | "duplicate" | "rejected"; reason?: string }>> {
    const accepted: { id: string; occurredAt: number; player: string }[] = [];
    const outcomes: Array<{ eventId: string | null; status: "accepted" | "duplicate" | "rejected"; reason?: string }> = [];
    await this.db.withTenant(tenantId, async (tx) => {
      const brandRow = await one(tx, sql`select settings->'countries'->>0 as country from brands where id = ${brandId}`);
      for (const e of events) {
        const v = validateEvent(e);
        if (!v.ok) { outcomes.push({ eventId: v.eventId, status: "rejected", reason: v.reason }); continue; }
        const payload = protectPayload(this.crypto, v.event, { original: null, country: brandRow?.country ?? null });
        const ins = await one(tx, sql`
          insert into events_raw (tenant_id, brand_id, event_id, type, player_ext_id, occurred_at, payload, status, historical, fresh)
          values (${tenantId}, ${brandId}, ${v.event.event_id}, ${v.event.type}, ${v.event.player_id}, ${v.event.occurred_at},
                  ${JSON.stringify(payload)}::jsonb, 'pending', ${v.historical}, ${!!options.liveAfter && v.fresh && new Date(v.event.occurred_at) >= options.liveAfter})
          on conflict (brand_id, event_id) where status <> 'rejected' do nothing
          returning id`);
        if (ins) {
          accepted.push({ id: String(ins.id), occurredAt: new Date(v.event.occurred_at).getTime(), player: v.event.player_id });
          outcomes.push({ eventId: v.event.event_id, status: "accepted" });
        } else outcomes.push({ eventId: v.event.event_id, status: "duplicate" });
      }
    });
    accepted.sort((a, b) => a.occurredAt - b.occurredAt);
    if (accepted.length) await this.queue.enqueueEvents(tenantId, accepted.map((a) => ({ id: a.id, player: a.player })));
    return outcomes;
  }

  /** Hook de seguranca: alerta de chave usada a partir de IP novo (implementado em SecurityService). */
  private async onKeyUsed(key: KeyRow, ip: string): Promise<void> {
    await this.security.onApiKeyUsed(key.tenant_id, key.brand_id, key.id, ip);
  }

  private async loadRules(tx: Tx, brandId: string): Promise<MappingRule[]> {
    const fm = await one(tx, sql`select rules from field_mappings where brand_id = ${brandId}`);
    const parsed = mappingRulesSchema.safeParse(fm?.rules ?? []);
    return parsed.success ? parsed.data : [];
  }

  private async storeRejected(tx: Tx, key: KeyRow, mapped: Record<string, unknown>, original: Record<string, unknown>, country: string | null, v: InvalidEvent) {
    let payload: unknown = protectPayload(this.crypto, mapped, { original: mapped === original ? null : original, country });
    if (JSON.stringify(payload).length > 400_000) payload = { truncated: true, event_id: v.eventId };
    const occurred = typeof mapped.occurred_at === "string" && !Number.isNaN(Date.parse(mapped.occurred_at)) ? mapped.occurred_at : null;
    await tx.execute(sql`
      insert into events_raw (tenant_id, brand_id, event_id, type, player_ext_id, occurred_at, payload, status, error)
      values (${key.tenant_id}, ${key.brand_id}, ${v.eventId}, ${typeof mapped.type === "string" ? mapped.type.slice(0, 64) : null},
              ${typeof mapped.player_id === "string" ? mapped.player_id.slice(0, 128) : null}, ${occurred},
              ${JSON.stringify(payload)}::jsonb, 'rejected', ${v.reason.slice(0, 500)})`);
    this.log.debug(`evento rejeitado (${v.reason})`);
  }
}
