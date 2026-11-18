import { HttpStatus, Injectable, Logger } from "@nestjs/common";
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

@Injectable()
export class IngestService {
  private readonly log = new Logger("Ingest");
  private readonly limiter = new KeyRateLimiter();

  constructor(
    private readonly db: DbService,
    private readonly crypto: CryptoService,
    private readonly queue: QueueService,
    private readonly realtime: RealtimeService,
  ) {}

  async ingest(headers: Record<string, string | string[] | undefined>, rawBody: Buffer | undefined, ip: string | undefined): Promise<IngestResponse> {
    const h = (n: string) => {
      const v = headers[n];
      return Array.isArray(v) ? v[0] : v;
    };
    const publicKey = h(HEADERS.brandKey);
    if (!publicKey) throw new ApiException(HttpStatus.UNAUTHORIZED, "missing_key", "cabecalho X-Brand-Key ausente");
    const [key] = await this.db.rawRows<KeyRow>(sql`select * from ingest_api_key(${publicKey})`);
    if (!key || key.revoked_at) throw new ApiException(HttpStatus.UNAUTHORIZED, "invalid_key", "chave de API invalida ou revogada");
    if (key.allowed_ips.length && (!ip || !key.allowed_ips.includes(ip.replace(/^::ffff:/, "")))) {
      throw new ApiException(HttpStatus.FORBIDDEN, "ip_not_allowed", "IP de origem nao permitido para esta chave");
    }
    if (!this.limiter.allow(key.id)) throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "rate_limited", "limite de requisicoes por segundo excedido");

    const raw = rawBody?.toString("utf8") ?? "";
    const check = verifySignature(this.crypto.decrypt(key.secret_enc), h(HEADERS.timestamp), h(HEADERS.signature), raw);
    if (!check.ok) {
      throw new ApiException(HttpStatus.UNAUTHORIZED, `signature_${check.reason}`, "assinatura HMAC invalida (confira segredo, timestamp e corpo bruto)");
    }

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_json", "corpo nao e JSON valido");
    }
    const list: unknown[] =
      body && typeof body === "object" && !Array.isArray(body) && Array.isArray((body as { events?: unknown }).events)
        ? (body as { events: unknown[] }).events
        : [body];
    if (list.length === 0) throw new ApiException(HttpStatus.BAD_REQUEST, "empty_batch", "lote vazio");
    if (list.length > MAX_BATCH_SIZE) throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "batch_too_large", `maximo de ${MAX_BATCH_SIZE} eventos por lote`);

    const accepted: { id: string; occurredAt: number; type: string }[] = [];
    const emits: { eventType: string; status: IngestResult["status"] }[] = [];
    const results = await this.db.withTenant(key.tenant_id, async (tx) => {
      const rules = await this.loadRules(tx, key.brand_id);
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
          await this.storeRejected(tx, key, mapped, original, rules.length > 0, v);
          out.push({ event_id: v.eventId, status: "rejected", reason: v.reason });
          emits.push({ eventType: typeof mapped.type === "string" ? mapped.type : "", status: "rejected" });
          continue;
        }
        const payload = rules.length ? { ...v.event, _original: original } : v.event;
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
        accepted.push({ id: String(ins.id), occurredAt: new Date(v.event.occurred_at).getTime(), type: v.event.type });
        out.push({ event_id: v.event.event_id, status: "accepted" });
        emits.push({ eventType: v.event.type, status: "accepted" });
      }
      await tx.execute(sql`update api_keys set last_used_at = now() where id = ${key.id}
                           and (last_used_at is null or last_used_at < now() - interval '30 seconds')`);
      return out;
    });

    // Ordem por occurred_at, nunca pela chegada.
    accepted.sort((a, b) => a.occurredAt - b.occurredAt);
    if (accepted.length) await this.queue.enqueueEvents(key.tenant_id, accepted.map((a) => a.id));
    for (const e of emits.slice(0, 50)) {
      this.realtime.emit(key.tenant_id, key.brand_id, { type: "event.ingested", brandId: key.brand_id, ...e });
    }
    return { results };
  }

  private async loadRules(tx: Tx, brandId: string): Promise<MappingRule[]> {
    const fm = await one(tx, sql`select rules from field_mappings where brand_id = ${brandId}`);
    const parsed = mappingRulesSchema.safeParse(fm?.rules ?? []);
    return parsed.success ? parsed.data : [];
  }

  private async storeRejected(tx: Tx, key: KeyRow, mapped: Record<string, unknown>, original: Record<string, unknown>, mappedUsed: boolean, v: InvalidEvent) {
    let payload: unknown = mappedUsed ? { ...mapped, _original: original } : mapped;
    if (JSON.stringify(payload).length > 200_000) payload = { truncated: true, event_id: v.eventId };
    const occurred = typeof mapped.occurred_at === "string" && !Number.isNaN(Date.parse(mapped.occurred_at)) ? mapped.occurred_at : null;
    await tx.execute(sql`
      insert into events_raw (tenant_id, brand_id, event_id, type, player_ext_id, occurred_at, payload, status, error)
      values (${key.tenant_id}, ${key.brand_id}, ${v.eventId}, ${typeof mapped.type === "string" ? mapped.type.slice(0, 64) : null},
              ${typeof mapped.player_id === "string" ? mapped.player_id.slice(0, 128) : null}, ${occurred},
              ${JSON.stringify(payload)}::jsonb, 'rejected', ${v.reason.slice(0, 500)})`);
    this.log.debug(`evento rejeitado (${v.reason})`);
  }
}
