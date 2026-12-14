import { Injectable } from "@nestjs/common";
import { arr } from "../db/db.service.js";
import { sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import type { ApiKeyCreated, ApiKeySummary, ConnectionTestResult, Paginated, SessionUser } from "@crm/shared";
import { DbService, one, rows } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { QueueService } from "../queue/queue.service.js";
import { applyMapping, type MappingRule } from "../ingest/mapping.js";
import { validateEvent } from "../ingest/ingest.service.js";
import { redactForLog, revealPayload } from "../ingest/pii.js";
import { decodeCursor, encodeCursor, iso, notFound } from "../common/http.js";
import { config } from "../config.js";

function toSummary(r: Record<string, any>): ApiKeySummary {
  return {
    id: r.id,
    brandId: r.brand_id,
    name: r.name,
    publicKey: r.public_key,
    createdAt: iso(r.created_at)!,
    lastUsedAt: iso(r.last_used_at),
    revokedAt: iso(r.revoked_at),
    allowedIps: r.allowed_ips ?? [],
  };
}

export interface EventLogItem {
  id: string;
  eventId: string;
  type: string;
  playerId: string;
  occurredAt: string;
  receivedAt: string;
  status: string;
  /** Motivo da rejeicao/falha (mesmo valor de `error`, nome usado pelo painel). */
  reason: string | null;
  error: string | null;
  historical: boolean;
  payload: unknown;
}

@Injectable()
export class IntegrationsService {
  constructor(
    private readonly db: DbService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly brands: BrandsService,
    private readonly queue: QueueService,
  ) {}

  async listKeys(user: SessionUser, brandId: string): Promise<ApiKeySummary[]> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      return (await rows(tx, sql`select * from api_keys where brand_id = ${brandId} order by created_at desc`)).map(toSummary);
    });
  }

  /** Cria chave: segredo mostrado UMA vez; guardado criptografado (HMAC precisa dele) + hash para auditoria. */
  async createKey(user: SessionUser, brandId: string, name: string, allowedIps: string[] = [], ip?: string): Promise<ApiKeyCreated> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const publicKey = "brk_live_" + randomBytes(18).toString("base64url").replace(/[-_]/g, "x").slice(0, 24);
      const secret = randomBytes(32).toString("base64url");
      const r = await one(tx, sql`
        insert into api_keys (tenant_id, brand_id, name, public_key, secret_enc, secret_hash, allowed_ips, created_by)
        values (${user.tenantId}, ${brandId}, ${name}, ${publicKey}, ${this.crypto.encrypt(secret)},
                ${CryptoService.sha256(secret)}, ${arr(allowedIps)}::text[], ${user.id})
        returning *`);
      await this.audit.log(tx, user.tenantId, user, "apikey.create", { type: "api_key", id: r!.id }, { brandId, name, publicKey }, ip);
      return { ...toSummary(r!), secret, webhookUrl: `${config.publicBaseUrl.replace(/\/$/, "")}/api/v1/events` };
    });
  }

  async revokeKey(user: SessionUser, brandId: string, keyId: string, ip?: string): Promise<ApiKeySummary> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const r = await one(tx, sql`
        update api_keys set revoked_at = coalesce(revoked_at, now()) where id = ${keyId} and brand_id = ${brandId} returning *`);
      if (!r) throw notFound("chave");
      await this.audit.log(tx, user.tenantId, user, "apikey.revoke", { type: "api_key", id: keyId }, { brandId }, ip);
      return toSummary(r);
    });
  }

  async getMapping(user: SessionUser, brandId: string): Promise<{ rules: MappingRule[]; version: number; updatedAt: string | null }> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const r = await one(tx, sql`select rules, version, updated_at from field_mappings where brand_id = ${brandId}`);
      return { rules: r?.rules ?? [], version: r?.version ?? 0, updatedAt: iso(r?.updated_at) };
    });
  }

  async putMapping(user: SessionUser, brandId: string, rules: MappingRule[]): Promise<{ rules: MappingRule[]; version: number; updatedAt: string | null }> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const r = await one(tx, sql`
        insert into field_mappings (brand_id, tenant_id, rules) values (${brandId}, ${user.tenantId}, ${JSON.stringify(rules)}::jsonb)
        on conflict (brand_id) do update set rules = excluded.rules, version = field_mappings.version + 1, updated_at = now()
        returning rules, version, updated_at`);
      await this.audit.log(tx, user.tenantId, user, "mapping.update", { type: "brand", id: brandId }, { rules: rules.length, version: r!.version });
      return { rules: r!.rules, version: r!.version, updatedAt: iso(r!.updated_at) };
    });
  }

  /** Teste de conexao: aplica mapeamento + valida o contrato. NAO grava nada. */
  async connectionTest(user: SessionUser, brandId: string, sample: unknown, rulesOverride?: MappingRule[]): Promise<ConnectionTestResult> {
    const { rules } = rulesOverride ? { rules: rulesOverride } : await this.getMapping(user, brandId);
    const list: unknown[] =
      sample && typeof sample === "object" && !Array.isArray(sample) && Array.isArray((sample as { events?: unknown }).events)
        ? (sample as { events: unknown[] }).events
        : Array.isArray(sample) ? sample : [sample];
    if (list.length === 0) return { ok: false, rulesApplied: rules.length, results: [] };
    const results = list.slice(0, 500).map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, mapped: item, reason: "evento deve ser um objeto" };
      const mapped = applyMapping(item as Record<string, unknown>, rules);
      const v = validateEvent(mapped);
      return v.ok
        ? { ok: true, mapped, type: v.event.type, historical: v.historical, fresh: v.fresh }
        : { ok: false, mapped, reason: v.reason, details: v.details };
    });
    return { ok: results.every((r) => r.ok), rulesApplied: rules.length, results };
  }

  /** Diagnóstico agregado de 30 dias. Nunca retorna payloads, IDs de eventos ou dados de jogadores. */
  async validateIntegration(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const brand = await this.brands.getBrand(tx, brandId, user);
      const currency = String((brand.settings as { currency?: string }).currency ?? "USD").toUpperCase();
      const timezone = String((brand.settings as { timezone?: string }).timezone ?? "UTC");
      const counts = await rows(tx, sql`
        select type, count(*)::int as count,
          count(*) filter (where status = 'rejected')::int as rejected
        from events_raw where brand_id = ${brandId} and received_at >= now() - interval '30 days'
        group by type`);
      const paymentReport = await one(tx, sql`select count(*)::int as count from events_raw where brand_id = ${brandId}
        and received_at >= now() - interval '30 days' and status <> 'rejected'
        and type in ('deposito','deposito_iniciado','deposito_falhou','saque_solicitado','saque_pago','saque_recusado','saque_cancelado')
        and (payload ? 'method' or payload ? 'gateway' or payload ? 'fee')`);
      const totals = await one(tx, sql`
        select count(*)::int as total,
          count(*) filter (where status <> 'rejected')::int as accepted,
          count(*) filter (where status = 'rejected')::int as rejected,
          count(*) filter (where occurred_at < received_at - interval '2 hours' and status <> 'rejected')::int as delayed,
          count(*) filter (where payload ? 'currency' and upper(payload->>'currency') <> ${currency})::int as currency_mismatch,
          count(*) filter (where type in ('deposito','deposito_iniciado','saque_solicitado','saque_pago','saque_cancelado','deposito_falhou','chargeback','aposta','saldo_canal')
            and (payload->>'amount') is not null and nullif(payload->>'currency', '') is null)::int as currency_missing,
          count(*) filter (where status = 'rejected' and coalesce(error, '') like 'invalid_payload: occurred_at%')::int as timezone_rejected,
          count(*) filter (where status <> 'rejected' and coalesce(payload->>'occurred_at', '') !~ '([Zz]|[+-][0-9]{2}:[0-9]{2})$')::int as timezone_without_offset
        from events_raw where brand_id = ${brandId} and received_at >= now() - interval '30 days'`);
      const duplicateEvents = await one(tx, sql`
        select count(*)::int as count from (
          select event_id from events_raw where brand_id = ${brandId} and received_at >= now() - interval '30 days'
            and event_id is not null group by event_id having count(*) > 1
        ) d`);
      const duplicateTransactions = await one(tx, sql`
        select count(*)::int as count from (
          select type, payload->>'transaction_id' from events_raw where brand_id = ${brandId}
            and received_at >= now() - interval '30 days' and status <> 'rejected' and payload ? 'transaction_id'
          group by type, payload->>'transaction_id' having count(*) > 1
        ) d`);
      const requiredFields = await rows(tx, sql`
        select error from events_raw where brand_id = ${brandId} and received_at >= now() - interval '30 days'
          and status = 'rejected' and coalesce(error, '') like 'invalid_payload:%'`);
      const fieldCounts = new Map<string, number>();
      for (const row of requiredFields) {
        const field = /^invalid_payload:\s*([^:]+)/.exec(String(row.error))?.[1]?.trim() ?? "evento";
        fieldCounts.set(field, (fieldCounts.get(field) ?? 0) + 1);
      }
      const eventTypes = counts.map((row) => ({ type: row.type ?? "unknown", count: row.count, rejected: row.rejected }));
      const byType = new Map(eventTypes.map((row) => [row.type, row.count - row.rejected]));
      const reports = [
        { reportType: "players", eventTypes: ["cadastro", "atualizacao_jogador"], limitedFeatures: ["automations", "agents"] },
        { reportType: "deposits", eventTypes: ["deposito"], limitedFeatures: ["real_profit", "automations", "agents", "profit_proof"] },
        { reportType: "withdrawals", eventTypes: ["saque_solicitado", "saque_pago"], limitedFeatures: ["real_profit", "money_queue", "withdrawal_radar"] },
        { reportType: "bets_ggr", eventTypes: ["aposta", "resumo_apostas"], limitedFeatures: ["real_profit", "game_analytics"] },
        { reportType: "bonuses", eventTypes: ["bonus_concedido"], limitedFeatures: ["real_profit", "bonus_effectiveness"] },
        { reportType: "payment_transactions", eventTypes: [], limitedFeatures: ["payment_fees"] },
      ].map((report) => {
        const count = report.reportType === "payment_transactions" ? Number(paymentReport?.count ?? 0) : report.eventTypes.reduce((sum, type) => sum + (byType.get(type) ?? 0), 0);
        const limitations = report.reportType === "payment_transactions" ? report.limitedFeatures : count > 0 ? [] : report.limitedFeatures;
        return { reportType: report.reportType, arrived: count > 0, events: count, limitedFeatures: limitations };
      });
      const requiredTypes = ["cadastro", "deposito"];
      const recommendedTypes = ["deposito_iniciado", "saque_solicitado", "saque_pago", "chargeback", "autoexclusao"];
      const missingRequiredEvents = requiredTypes.filter((type) => !byType.get(type));
      const missingRecommendedEvents = recommendedTypes.filter((type) => !byType.get(type));
      const n = (v: unknown) => Number(v ?? 0);
      const total = n(totals?.total);
      const duplicateCount = n(duplicateEvents?.count) + n(duplicateTransactions?.count);
      const currencyIssues = n(totals?.currency_mismatch) + n(totals?.currency_missing);
      const timestampIssues = n(totals?.timezone_rejected) + n(totals?.timezone_without_offset);
      const rejectedRate = total ? n(totals?.rejected) / total : 1;
      const delayedRate = total ? n(totals?.delayed) / total : 0;
      const score = total ? Math.max(0, Math.round(100
        - missingRequiredEvents.length * 15
        - Math.min(25, rejectedRate * 100)
        - Math.min(20, duplicateCount * 5)
        - Math.min(20, delayedRate * 100)
        - Math.min(20, currencyIssues * 5)
        - Math.min(15, timestampIssues * 5))) : 0;
      return {
        brandId, windowDays: 30, score,
        timezone, currency,
        totals: { events: total, accepted: n(totals?.accepted), rejected: n(totals?.rejected) },
        eventTypes, missingRequiredEvents, missingRecommendedEvents,
        reports,
        duplicates: { eventIds: n(duplicateEvents?.count), transactions: n(duplicateTransactions?.count) },
        delayedEvents: n(totals?.delayed),
        currencyIssues: { mismatched: n(totals?.currency_mismatch), missing: n(totals?.currency_missing) },
        timezoneIssues: { rejectedTimestamp: n(totals?.timezone_rejected), acceptedWithoutOffset: n(totals?.timezone_without_offset) },
        requiredFields: [...fieldCounts.entries()].map(([field, count]) => ({ field, count })).sort((a, b) => b.count - a.count),
      };
    });
  }

  async events(user: SessionUser, brandId: string, q: { status?: string; type?: string; cursor?: string; limit?: number }): Promise<Paginated<EventLogItem>> {
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const offset = decodeCursor(q.cursor);
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const conds = [sql`brand_id = ${brandId}`];
      if (q.status) conds.push(sql`status = ${q.status}`);
      if (q.type) conds.push(sql`type = ${q.type}`);
      const r = await rows(tx, sql`
        select id, event_id, type, player_ext_id, occurred_at, received_at, status, error, historical, payload
        from events_raw where ${sql.join(conds, sql` and `)} order by id desc limit ${limit + 1} offset ${offset}`);
      return {
        items: r.slice(0, limit).map((e) => ({
          id: String(e.id),
          eventId: e.event_id ?? "",
          type: e.type ?? "",
          playerId: e.player_ext_id ?? "",
          occurredAt: iso(e.occurred_at) ?? iso(e.received_at)!,
          receivedAt: iso(e.received_at)!,
          status: e.status,
          reason: e.error ?? null,
          error: e.error,
          historical: e.historical,
          payload: redactForLog(e.payload),
        })),
        nextCursor: r.length > limit ? encodeCursor(offset + limit) : null,
      };
    });
  }

  /** Payload completo (descriptografado): exige players.read_full_phone e fica na auditoria (A1 / A-2). */
  async eventPayload(user: SessionUser, brandId: string, rawId: string, ip?: string): Promise<Record<string, unknown>> {
    if (!/^\d+$/.test(rawId)) throw notFound("evento");
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const r = await one(tx, sql`select payload from events_raw where id = ${rawId} and brand_id = ${brandId}`);
      if (!r) throw notFound("evento");
      await this.audit.log(tx, user.tenantId, user, "event.payload_revealed", { type: "event", id: rawId }, { brandId }, ip);
      return revealPayload(this.crypto, r.payload);
    });
  }

  /** Reprocessar evento que falhou (ou reaplicar um processado). Rejeitados precisam ser reenviados pela casa. */
  async reprocess(user: SessionUser, brandId: string, rawId: string): Promise<{ status: string }> {
    if (!/^\d+$/.test(rawId)) throw notFound("evento");
    await this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const r = await one(tx, sql`
        update events_raw set status = 'pending', error = null where id = ${rawId} and brand_id = ${brandId} and status in ('failed','processed')
        returning id`);
      if (!r) throw notFound("evento (rejeitados devem ser reenviados pela casa)");
      await this.audit.log(tx, user.tenantId, user, "event.reprocess", { type: "event", id: rawId }, { brandId });
    });
    await this.queue.enqueueEvents(user.tenantId, [rawId]);
    return { status: "queued" };
  }
}
