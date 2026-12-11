import { Injectable } from "@nestjs/common";
import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { arr, one, rows, type Tx } from "../db/db.service.js";
import { badRequest, notFound } from "../common/http.js";
import { FinanceService } from "./finance.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { ApiException } from "../common/http.js";
import { currencyMinorUnitExponent, providerAdapter, type ProviderSettlement } from "./provider-adapters.js";
import { requestPinnedProviderJson, resolvePublicProviderAddresses } from "./provider-http.js";
import { addDays, toCents } from "./fin-math.js";
import { lineHashes, parseProviderStatement, parseStatementCsv, scoreMatch, type BankLineIn, type Candidate, type ProviderCsvMapping } from "./fin-recon.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FEE_TOLERANCE = 0.01;
export function calculateProviderFee(amount: number | string, pct: number | string, fixed: number | string): number {
  return Math.abs(Number(amount)) * Number(pct) / 100 + Number(fixed);
}
export const importSchema = z.object({
  accountId: z.string().regex(UUID),
  csv: z.string().max(5_000_000).optional(),
  lines: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), description: z.string().max(300).default(""), amount: z.union([z.number(), z.string()]).transform(String) })).max(5000).optional(),
});
export const matchSchema = z.object({ entryId: z.string().regex(UUID).optional(), settlementId: z.string().regex(UUID).optional() }).refine((b) => !!b.entryId !== !!b.settlementId, "informe entryId ou settlementId");
const providerKey = z.string().trim().min(1).max(80);
export const providerMappingSchema = z.object({
  accountId: z.string().regex(UUID), provider: providerKey, paymentMethod: z.string().trim().min(1).max(64),
  columns: z.object({ transactionId: z.string().trim().min(1).max(80), date: z.string().trim().min(1).max(80), amount: z.string().trim().min(1).max(80), currency: z.string().trim().min(1).max(80), fee: z.string().trim().min(1).max(80), status: z.string().trim().min(1).max(80) }),
  delimiter: z.enum([",", ";", "\t"]).default(","), toleranceMinutes: z.number().int().min(0).max(10080).default(1440),
  webhookSecret: z.string().min(16).max(256).optional(), pollUrl: z.string().url().optional().nullable(),
  apiSecret: z.string().min(1).max(512).optional(), apiAuthHeader: z.string().trim().regex(/^[a-zA-Z0-9-]{1,80}$/).default("authorization"),
  pollIntervalSeconds: z.number().int().min(60).max(86400).default(300), adapterConfig: z.record(z.string(), z.unknown()).default({}),
});
export const providerImportSchema = z.object({ accountId: z.string().regex(UUID), provider: providerKey, csv: z.string().min(1).max(1_800_000) });
export const resolveProviderReconSchema = z.object({ note: z.string().trim().min(1).max(1000) });

interface Sug { kind: "entry" | "settlement"; id: string; score: number; description: string; date: string; amount: string }

/** Conciliacao simples: importa extrato CSV e casa cada linha com baixas existentes ou contas em aberto (valor exato + data + descricao). */
@Injectable()
export class FinanceReconService {
  constructor(private readonly fin: FinanceService, private readonly crypto: CryptoService) {}

  importLines(user: SessionUser, b: z.infer<typeof importSchema>, ip?: string) {
    return this.fin.db.withTenant(user.tenantId, async (tx) => {
      if (!(await one(tx, sql`select 1 from fin_accounts where id = ${b.accountId}`))) throw notFound("conta financeira");
      let lines: BankLineIn[] = b.lines ?? [];
      let rejected = 0;
      if (b.csv) { const p = parseStatementCsv(b.csv); lines = [...lines, ...p.lines]; rejected = p.rejected; }
      if (!lines.length) throw badRequest("nenhuma linha valida no extrato (cabecalho com data e valor ou debito/credito)");
      const hashes = lineHashes(lines);
      let imported = 0;
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i]!;
        const ins = await one(tx, sql`insert into fin_bank_lines (tenant_id, account_id, line_date, description, amount, hash) values (${user.tenantId}, ${b.accountId}, ${l.date}::date, ${l.description}, ${l.amount}, ${hashes[i]!})
          on conflict (tenant_id, account_id, hash) do nothing returning id`);
        if (ins) imported++;
      }
      await this.fin.audit.log(tx, user.tenantId, user, "finance.recon.import", { type: "fin_account", id: b.accountId }, { imported, duplicates: lines.length - imported, rejected }, ip);
      return { imported, duplicates: lines.length - imported, rejected };
    });
  }

  private async candidates(tx: Tx, accountId: string, from: string, to: string): Promise<(Candidate & { direction: string; description: string; amount: string })[]> {
    const acc = (await one(tx, sql`select currency from fin_accounts where id = ${accountId}`))!;
    const sets = await rows(tx, sql`select s.id, s.direction, to_char(s.paid_on,'YYYY-MM-DD') as d, coalesce(s.account_amount, s.amount)::text as amt, e.description, p.name as party
      from fin_settlements s join fin_entries e on e.id = s.entry_id left join fin_parties p on p.id = e.party_id
      where s.account_id = ${accountId} and s.voided_at is null and s.paid_on between ${from}::date and ${to}::date
        and not exists (select 1 from fin_bank_lines l where l.settlement_id = s.id and l.status = 'matched')`);
    const ents = await rows(tx, sql`select e.id, e.direction, to_char(coalesce(e.due_date, e.competence_date),'YYYY-MM-DD') as d, (e.amount - e.paid_amount)::text as rem, e.amount::text as amt, e.description, p.name as party
      from fin_entries e left join fin_parties p on p.id = e.party_id
      where e.status = 'open' and e.cash and e.paid_amount < e.amount and e.currency = ${acc.currency} and (e.account_id is null or e.account_id = ${accountId})
        and coalesce(e.due_date, e.competence_date) between ${from}::date and ${to}::date`);
    return [
      ...sets.map((s) => ({ kind: "settlement" as const, id: s.id, direction: s.direction, date: s.d, amountCents: toCents(s.amt), text: `${s.description} ${s.party ?? ""}`, description: s.description, amount: s.amt })),
      ...ents.map((e) => ({ kind: "entry" as const, id: e.id, direction: e.direction, date: e.d, amountCents: toCents(e.rem), text: `${e.description} ${e.party ?? ""}`, description: e.description, amount: e.rem })),
    ];
  }

  private suggest(line: { date: string; amount: string; description: string }, cands: Awaited<ReturnType<FinanceReconService["candidates"]>>): Sug[] {
    const dir = Number(line.amount) >= 0 ? "in" : "out";
    return cands.filter((c) => c.direction === dir).map((c) => ({ c, score: scoreMatch(line, c) })).filter((x) => x.score >= 60)
      .sort((a, b) => b.score - a.score || (a.c.kind === "settlement" ? -1 : 1)).slice(0, 3)
      .map(({ c, score }) => ({ kind: c.kind, id: c.id, score, description: c.description, date: c.date, amount: c.amount }));
  }

  lines(user: SessionUser, q: { accountId?: string; status?: string; limit?: number }) {
    return this.fin.db.withTenant(user.tenantId, async (tx) => {
      if (!q.accountId || !UUID.test(q.accountId)) throw badRequest("accountId obrigatorio");
      const st = ["pending", "matched", "ignored"].includes(q.status ?? "") ? q.status! : "pending";
      const ls = await rows(tx, sql`select l.id, to_char(l.line_date,'YYYY-MM-DD') as d, l.description, l.amount::text as amount, l.status, l.settlement_id from fin_bank_lines l
        where l.account_id = ${q.accountId} and l.status = ${st} order by l.line_date desc, l.created_at limit ${Math.min(q.limit ?? 300, 1000)}`);
      let cands: Awaited<ReturnType<FinanceReconService["candidates"]>> = [];
      if (st === "pending" && ls.length) {
        const ds = ls.map((l) => l.d as string).sort();
        cands = await this.candidates(tx, q.accountId, addDays(ds[0]!, -15), addDays(ds[ds.length - 1]!, 15));
      }
      const counts = await rows(tx, sql`select status, count(*)::int as n from fin_bank_lines where account_id = ${q.accountId} group by 1`);
      return {
        counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
        items: ls.map((l) => ({ id: l.id, date: l.d, description: l.description, amount: l.amount, status: l.status, settlementId: l.settlement_id,
          suggestions: st === "pending" ? this.suggest({ date: l.d, amount: l.amount, description: l.description }, cands) : [] })),
      };
    });
  }

  private async applyMatch(tx: Tx, user: SessionUser, lineId: string, b: z.infer<typeof matchSchema>, ip?: string) {
    const l = await one(tx, sql`select id, account_id, to_char(line_date,'YYYY-MM-DD') as d, amount::text as amount, status from fin_bank_lines where id = ${lineId} for update`);
    if (!l) throw notFound("linha do extrato");
    if (l.status === "matched") throw badRequest("linha ja conciliada");
    let settlementId = b.settlementId ?? null;
    if (settlementId) {
      // A baixa e o mutex da conciliacao: duas linhas distintas podem estar
      // bloqueadas em paralelo, mas so uma pode reservar esta baixa.
      const s = await one(tx, sql`select id from fin_settlements where id = ${settlementId} and account_id = ${l.account_id} and voided_at is null for update`);
      if (!s) throw badRequest("baixa invalida ou ja conciliada");
      // Consulta separada para obter um snapshot novo caso este FOR UPDATE tenha
      // esperado outra conciliacao confirmar e commitar.
      const linked = await one(tx, sql`select 1 from fin_bank_lines where settlement_id = ${settlementId} and status = 'matched' limit 1`);
      if (linked) throw badRequest("baixa invalida ou ja conciliada");
    } else {
      const e = await one(tx, sql`select direction, currency from fin_entries where id = ${b.entryId!}`);
      if (!e) throw notFound("lancamento");
      if ((Number(l.amount) >= 0 ? "in" : "out") !== e.direction) throw badRequest("sentido da linha diferente do lancamento");
      const acc = await one(tx, sql`select currency from fin_accounts where id = ${l.account_id}`);
      if (acc?.currency !== e.currency) throw badRequest("moeda da conta difere da do lancamento: baixe manualmente");
      settlementId = (await this.fin.settleTx(tx, user, b.entryId!, { amount: Math.abs(Number(l.amount)), paidOn: l.d, accountId: l.account_id, note: "conciliacao" }, ip)).settlementId;
    }
    await tx.execute(sql`update fin_bank_lines set status = 'matched', settlement_id = ${settlementId} where id = ${lineId}`);
    await this.fin.audit.log(tx, user.tenantId, user, "finance.recon.match", { type: "fin_bank_line", id: lineId }, { settlementId, entryId: b.entryId ?? null }, ip);
    return { settlementId };
  }
  match(user: SessionUser, lineId: string, b: z.infer<typeof matchSchema>, ip?: string) {
    return this.fin.db.withTenant(user.tenantId, (tx) => this.applyMatch(tx, user, lineId, b, ip));
  }
  setStatus(user: SessionUser, lineId: string, status: "ignored" | "pending", ip?: string) {
    return this.fin.db.withTenant(user.tenantId, async (tx) => {
      const l = await one(tx, sql`update fin_bank_lines set status = ${status}, settlement_id = null where id = ${lineId} returning id`);
      if (!l) throw notFound("linha do extrato");
      await this.fin.audit.log(tx, user.tenantId, user, `finance.recon.${status === "ignored" ? "ignore" : "unmatch"}`, { type: "fin_bank_line", id: lineId }, {}, ip);
      return { ok: true };
    });
  }
  /** Aplica so as sugestoes inequivocas (nota >= minScore e melhor que a 2a por 5+ pontos); cada candidato e usado uma vez. */
  autoMatch(user: SessionUser, accountId: string, minScore = 85, ip?: string) {
    return this.fin.db.withTenant(user.tenantId, async (tx) => {
      const ls = await rows(tx, sql`select id, to_char(line_date,'YYYY-MM-DD') as d, description, amount::text as amount from fin_bank_lines where account_id = ${accountId} and status = 'pending' order by line_date limit 1000`);
      if (!ls.length) return { matched: 0, pending: 0 };
      const ds = ls.map((l) => l.d as string).sort();
      const cands = await this.candidates(tx, accountId, addDays(ds[0]!, -15), addDays(ds[ds.length - 1]!, 15));
      const used = new Set<string>();
      let matched = 0;
      for (const l of ls) {
        const sg = this.suggest({ date: l.d, amount: l.amount, description: l.description }, cands.filter((c) => !used.has(c.id)));
        const top = sg[0];
        if (!top || top.score < minScore || (sg[1] && top.score - sg[1].score < 5)) continue;
        used.add(top.id);
        await this.applyMatch(tx, user, l.id, top.kind === "entry" ? { entryId: top.id } : { settlementId: top.id }, ip);
        matched++;
      }
      return { matched, pending: ls.length - matched };
    });
  }

  providerMappings(user: SessionUser, accountId: string) {
    return this.fin.db.withTenant(user.tenantId, async (tx) => {
      if (!UUID.test(accountId)) throw badRequest("accountId obrigatorio");
      const acc = await one(tx, sql`select brand_id from fin_accounts where id = ${accountId}`);
      if (!acc) throw notFound("conta financeira");
      if (!acc.brand_id) throw badRequest("vincule a conta financeira a uma casa antes de configurar provedores");
      return rows(tx, sql`select id, provider, payment_method as "paymentMethod", columns, delimiter, tolerance_minutes as "toleranceMinutes",
        (webhook_secret_enc is not null) as "hasWebhookSecret", (api_secret_enc is not null) as "hasApiSecret", webhook_id as "webhookId",
        ('/api/v1/public/finance/recon/providers/' || webhook_id::text) as "webhookPath", poll_url as "pollUrl", api_auth_header as "apiAuthHeader",
        poll_interval_seconds as "pollIntervalSeconds", adapter_config as "adapterConfig"
        from fin_provider_mappings where account_id = ${accountId} order by provider`);
    });
  }

  saveProviderMapping(user: SessionUser, b: z.infer<typeof providerMappingSchema>, ip?: string) {
    return this.fin.db.withTenant(user.tenantId, async (tx) => {
      const acc = await one(tx, sql`select brand_id from fin_accounts where id = ${b.accountId}`);
      if (!acc) throw notFound("conta financeira");
      if (!acc.brand_id) throw badRequest("vincule a conta financeira a uma casa antes de configurar provedores");
      if (b.pollUrl) await this.validatePollUrl(b.pollUrl);
      const saved = await one(tx, sql`insert into fin_provider_mappings (tenant_id, brand_id, account_id, provider, payment_method, columns, delimiter, tolerance_minutes,
        webhook_secret_enc, api_secret_enc, api_auth_header, poll_url, poll_interval_seconds, adapter_config)
        values (${user.tenantId}, ${acc.brand_id}, ${b.accountId}, ${b.provider}, ${b.paymentMethod.toLowerCase()}, ${JSON.stringify(b.columns)}::jsonb, ${b.delimiter}, ${b.toleranceMinutes},
          ${b.webhookSecret ? this.crypto.encrypt(b.webhookSecret) : null}, ${b.apiSecret ? this.crypto.encrypt(b.apiSecret) : null}, ${b.apiAuthHeader.toLowerCase()},
          ${b.pollUrl ?? null}, ${b.pollIntervalSeconds}, ${JSON.stringify(b.adapterConfig)}::jsonb)
        on conflict (tenant_id, account_id, provider) do update set payment_method = excluded.payment_method, columns = excluded.columns,
          delimiter = excluded.delimiter, tolerance_minutes = excluded.tolerance_minutes,
          webhook_secret_enc = coalesce(excluded.webhook_secret_enc, fin_provider_mappings.webhook_secret_enc), poll_url = excluded.poll_url,
          api_secret_enc = coalesce(excluded.api_secret_enc, fin_provider_mappings.api_secret_enc), api_auth_header = excluded.api_auth_header,
          poll_interval_seconds = excluded.poll_interval_seconds, adapter_config = excluded.adapter_config, updated_at = now() returning id, webhook_id`);
      if (b.webhookSecret) await tx.execute(sql`insert into fin_provider_webhook_routes (webhook_id, tenant_id, mapping_id)
        values (${saved!.webhook_id}, ${user.tenantId}, ${saved!.id})
        on conflict (mapping_id) do update set webhook_id = excluded.webhook_id, tenant_id = excluded.tenant_id`);
      if (b.pollUrl) await tx.execute(sql`insert into fin_provider_poll_routes (mapping_id, tenant_id, poll_interval_seconds)
        values (${saved!.id}, ${user.tenantId}, ${b.pollIntervalSeconds})
        on conflict (mapping_id) do update set tenant_id = excluded.tenant_id, poll_interval_seconds = excluded.poll_interval_seconds`);
      else await tx.execute(sql`delete from fin_provider_poll_routes where mapping_id = ${saved!.id}`);
      await this.fin.audit.log(tx, user.tenantId, user, "finance.provider-recon.mapping", { type: "fin_provider_mapping", id: saved!.id }, { accountId: b.accountId, provider: b.provider, columns: b.columns, toleranceMinutes: b.toleranceMinutes }, ip);
      return { id: saved!.id, webhookSecret: b.webhookSecret, apiSecret: b.apiSecret,
        webhookPath: `/api/v1/public/finance/recon/providers/${saved!.webhook_id}` };
    });
  }

  importProviderFile(user: SessionUser, b: z.infer<typeof providerImportSchema>, ip?: string) {
    return this.fin.db.withTenant(user.tenantId, async (tx) => {
      const mapping = await one(tx, sql`select id, brand_id, payment_method, columns, delimiter, tolerance_minutes
        from fin_provider_mappings where account_id = ${b.accountId} and provider = ${b.provider}`);
      if (!mapping) throw notFound("mapeamento do provedor");
      const parsed = parseProviderStatement(b.csv, mapping.columns as ProviderCsvMapping, mapping.delimiter);
      if (!parsed.lines.length) throw badRequest("o CSV nao contem linhas validas para conciliar");
      const duplicates = new Set<string>();
      const seenRefs = new Set<string>();
      for (const line of parsed.lines) {
        if (seenRefs.has(line.transactionId)) duplicates.add(line.transactionId);
        seenRefs.add(line.transactionId);
      }
      const dates = parsed.lines.map((line) => Date.parse(line.date)).sort((a, b) => a - b);
      const toleranceMs = Number(mapping.tolerance_minutes) * 60_000;
      const from = new Date(dates[0]! - toleranceMs);
      const to = new Date(dates[dates.length - 1]! + toleranceMs);
      const crmRows = await rows(tx, sql`select id, transaction_id, kind, status, amount::text as amount, currency, occurred_at
        from transactions where brand_id = ${mapping.brand_id} and occurred_at between ${from} and ${to}
        order by occurred_at, transaction_id`);
      const usedCrm = new Set<string>();
      const report: { issue: string; row: number }[] = [];
      const addIssue = async (line: (typeof parsed.lines)[number] | null, issue: string, crm?: (typeof crmRows)[number] | null) => {
        const providerId = line?.transactionId ?? null;
        const statementAmount = line?.amount ?? null;
        const statementCurrency = line?.currency ?? null;
        const statementFee = line?.fee ?? null;
        const providerStatus = line?.status ?? null;
        const rowNumber = line?.row ?? 1;
        const crmAmount = crm?.amount ?? null;
        const crmCurrency = crm?.currency ?? null;
        const item = await one(tx, sql`insert into fin_provider_recon_items (tenant_id, brand_id, account_id, provider, row_number, provider_transaction_id,
          transaction_id, statement_date, statement_amount, statement_currency, statement_fee, provider_status, crm_amount, crm_currency, issue)
          values (${user.tenantId}, ${mapping.brand_id}, ${b.accountId}, ${b.provider}, ${rowNumber}, ${providerId}, ${crm?.transaction_id ?? null},
            ${line?.date ?? null}::timestamptz, ${statementAmount}::numeric, ${statementCurrency}, ${statementFee}::numeric, ${providerStatus}, ${crmAmount}::numeric, ${crmCurrency}, ${issue}) returning id`);
        report.push({ issue, row: rowNumber });
        return item;
      };
      for (const line of parsed.lines) {
        const found = line.transactionId ? crmRows.filter((r) => r.transaction_id === line.transactionId) : [];
        let crm = found.length === 1 ? found[0]! : null;
        if (!crm && found.length === 0) {
          const candidates = crmRows.filter((r) => !usedCrm.has(r.id) && r.currency === line.currency && Math.round(Math.abs(Number(r.amount)) * 100) === Math.round(Math.abs(Number(line.amount)) * 100)
            && Math.abs(Date.parse(String(r.occurred_at)) - Date.parse(line.date)) <= toleranceMs);
          if (candidates.length === 1) crm = candidates[0]!;
        }
        if (crm) usedCrm.add(crm.id);
        const rowIssues: string[] = [];
        if (duplicates.has(line.transactionId)) rowIssues.push("duplicate");
        if (!crm) rowIssues.push("unmatched_crm");
        if (crm) {
          if (line.currency !== crm.currency) rowIssues.push("fx_difference");
          else if (Math.round(Math.abs(Number(line.amount)) * 100) !== Math.round(Math.abs(Number(crm.amount)) * 100)) rowIssues.push("amount_difference");
          if (line.fee !== null && line.currency === crm.currency) {
            const direction = crm.kind === "withdrawal" ? "withdraw" : "deposit";
            const cost = await one(tx, sql`select pct::text as pct, fixed::text as fixed, currency from cost_payment_fees
              where method = ${mapping.payment_method} and direction = ${direction}`);
            if (cost) {
              if (cost.currency !== line.currency) rowIssues.push("fx_difference");
              const expected = calculateProviderFee(crm.amount, cost.pct, cost.currency === line.currency ? cost.fixed : 0);
              if (cost.currency === line.currency && Math.abs(Number(line.fee) - expected) >= FEE_TOLERANCE) {
                const inserted = await addIssue(line, "fee_difference", crm);
                await tx.execute(sql`update fin_provider_recon_items set expected_fee = ${expected}::numeric where id = ${inserted!.id}`);
              }
            }
          }
        }
        if (/pending|processing|settling|awaiting|pendente|processando|aguardando|未结算|处理中/i.test(line.status)) rowIssues.push("payout_pending");
        for (const issue of new Set(rowIssues)) await addIssue(line, issue, crm);
      }
      for (const crm of crmRows) {
        if (usedCrm.has(crm.id)) continue;
        await addIssue(null, "unmatched_statement", crm);
      }
      await this.fin.audit.log(tx, user.tenantId, user, "finance.provider-recon.import", { type: "fin_provider_mapping", id: mapping.id },
        { accountId: b.accountId, provider: b.provider, rows: parsed.lines.length, rejected: parsed.rejected, issues: report.length }, ip);
      return { imported: parsed.lines.length, rejected: parsed.rejected, issues: report.length, byType: Object.fromEntries([...new Set(report.map((r) => r.issue))].map((issue) => [issue, report.filter((r) => r.issue === issue).length])) };
    });
  }

  private async validatePollUrl(value: string) {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password || /^(localhost|.*\.localhost|.*\.local|metadata\.google\.internal)$/i.test(u.hostname)) throw badRequest("pollUrl deve ser HTTPS público");
    try { await resolvePublicProviderAddresses(u.hostname.replace(/^\[|\]$/g, "")); }
    catch { throw badRequest("pollUrl deve resolver somente para endereços públicos"); }
  }

  private async ingestEvents(tenantId: string, mappingId: string, events: ProviderSettlement[]) {
    return this.fin.db.withTenant(tenantId, async (tx) => {
      const mapping = await one(tx, sql`select id, tenant_id, brand_id, account_id, provider, payment_method from fin_provider_mappings where id = ${mappingId}`);
      if (!mapping) throw notFound("mapeamento");
      let accepted = 0, duplicates = 0, issues = 0;
      for (const [index, e] of events.entries()) {
        if (!e.eventId || !e.transactionId || !Number.isFinite(Date.parse(e.date)) || !Number.isFinite(Number(e.amount)) || !/^[A-Z]{3}$/i.test(e.currency)) throw badRequest("evento de liquidação inválido");
        const inserted = await one(tx, sql`insert into fin_provider_events (tenant_id, mapping_id, event_id, provider_transaction_id, occurred_at, payload)
          values (${mapping.tenant_id}, ${mapping.id}, ${e.eventId}, ${e.transactionId}, ${e.date}::timestamptz, ${JSON.stringify(e)}::jsonb)
          on conflict (mapping_id, event_id) do nothing returning id`);
        if (!inserted) { duplicates++; continue; }
        accepted++;
        const crm = await one(tx, sql`select transaction_id, kind, amount::text as amount, currency, occurred_at from transactions where brand_id = ${mapping.brand_id} and transaction_id = ${e.transactionId} limit 1`);
        const eventIssues = new Set<string>();
        let expectedFee: number | null = null;
        if (!crm) eventIssues.add("unmatched_crm");
        else if (crm.currency !== e.currency) eventIssues.add("fx_difference");
        else {
          const minorFactor = 10 ** currencyMinorUnitExponent(e.currency);
          if (Math.round(Math.abs(Number(crm.amount)) * minorFactor) !== Math.round(Math.abs(Number(e.amount)) * minorFactor)) eventIssues.add("amount_difference");
        }
        if (crm && e.fee !== null && crm.currency === e.currency) {
          const direction = crm.kind === "withdrawal" ? "withdraw" : "deposit";
          const cost = await one(tx, sql`select pct::text as pct, fixed::text as fixed, currency from cost_payment_fees
            where method = ${mapping.payment_method} and direction = ${direction}`);
          if (cost) {
            if (cost.currency !== e.currency) eventIssues.add("fx_difference");
            else {
              expectedFee = calculateProviderFee(crm.amount, cost.pct, cost.fixed);
              if (Math.abs(Number(e.fee) - expectedFee) >= FEE_TOLERANCE) eventIssues.add("fee_difference");
            }
          }
        }
        const newer = await one(tx, sql`select max(occurred_at) as latest from fin_provider_events where mapping_id = ${mapping.id} and id <> ${inserted.id}`);
        if (newer?.latest && Date.parse(e.date) < Date.parse(String(newer.latest))) eventIssues.add("out_of_order");
        if (/pending|processing|settling|awaiting|pendente|processando|aguardando/i.test(e.status)) eventIssues.add("payout_pending");
        for (const issue of eventIssues) {
          await tx.execute(sql`insert into fin_provider_recon_items (tenant_id, brand_id, account_id, provider, row_number, provider_transaction_id, transaction_id,
            statement_date, statement_amount, statement_currency, statement_fee, provider_status, crm_amount, crm_currency, expected_fee, issue)
            values (${mapping.tenant_id}, ${mapping.brand_id}, ${mapping.account_id}, ${mapping.provider}, ${index + 1}, ${e.transactionId}, ${crm?.transaction_id ?? null},
              ${e.date}::timestamptz, ${e.amount}::numeric, ${e.currency}, ${e.fee}::numeric, ${e.status}, ${crm?.amount ?? null}::numeric, ${crm?.currency ?? null}, ${issue === "fee_difference" ? expectedFee : null}::numeric, ${issue})`);
          issues++;
        }
      }
      return { ok: true, accepted, duplicates, issues };
    });
  }

  async webhook(webhookId: string, rawBody: Buffer | undefined, signature: string | undefined) {
    if (!rawBody || !signature || !/^sha256=[0-9a-f]{64}$/i.test(signature)) throw new ApiException(401, "invalid_signature", "assinatura inválida");
    const found = await this.fin.db.rawRows(sql`select tenant_id, mapping_id from provider_mapping_by_webhook(${webhookId}::uuid)`);
    const row = found[0];
    if (!row) throw new ApiException(401, "invalid_signature", "assinatura inválida");
    const mapping = await this.fin.db.withTenant(row.tenant_id, (tx) => one(tx, sql`select webhook_secret_enc, provider, adapter_config
      from fin_provider_mappings where id = ${row.mapping_id}`));
    if (!mapping?.webhook_secret_enc) throw new ApiException(401, "invalid_signature", "assinatura inválida");
    const expected = createHmac("sha256", this.crypto.decrypt(mapping.webhook_secret_enc)).update(rawBody).digest();
    const supplied = Buffer.from(signature.slice(7), "hex");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new ApiException(401, "invalid_signature", "assinatura inválida");
    let parsed: unknown;
    try { parsed = JSON.parse(rawBody.toString("utf8")); } catch { throw badRequest("JSON inválido"); }
    const events = providerAdapter(mapping.provider, mapping.adapter_config).normalize(parsed);
    return this.ingestEvents(row.tenant_id, row.mapping_id, events);
  }

  async pollDue() {
    const candidates = await this.fin.db.rawRows(sql`select * from provider_mappings_due()`);
    for (const candidate of candidates) {
      const m = await this.fin.db.withTenant(candidate.tenant_id, (tx) => one(tx, sql`select poll_url, provider, adapter_config, api_secret_enc, api_auth_header
        from fin_provider_mappings where id = ${candidate.id} and poll_url is not null`));
      if (!m) continue;
      try {
        await this.validatePollUrl(m.poll_url);
        const headers: Record<string, string> = { accept: "application/json" };
        if (m.api_secret_enc) headers[m.api_auth_header] = m.api_auth_header.toLowerCase() === "authorization" ? `Bearer ${this.crypto.decrypt(m.api_secret_enc)}` : this.crypto.decrypt(m.api_secret_enc);
        const json = await requestPinnedProviderJson(m.poll_url, headers);
        const events = providerAdapter(m.provider, m.adapter_config).normalize(json);
        await this.ingestEvents(candidate.tenant_id, candidate.id, events);
      } catch { /* uma falha de provedor não interrompe o lote de polling */ }
      finally { await this.fin.db.withTenant(candidate.tenant_id, async (tx) => {
        await tx.execute(sql`update fin_provider_mappings set last_polled_at = now() where id = ${candidate.id}`);
        await tx.execute(sql`update fin_provider_poll_routes set last_polled_at = now() where mapping_id = ${candidate.id}`);
      }).catch(() => undefined); }
    }
    return { checked: candidates.length };
  }

  providerReconItems(user: SessionUser, q: { accountId: string; status?: string; limit?: number }) {
    return this.fin.db.withTenant(user.tenantId, async (tx) => {
      if (!UUID.test(q.accountId)) throw badRequest("accountId obrigatorio");
      const status = q.status === "resolved" ? "resolved" : "open";
      const items = await rows(tx, sql`select i.id, i.provider, i.row_number as "rowNumber", i.provider_transaction_id as "providerTransactionId",
        i.transaction_id as "transactionId", i.statement_date as "statementDate", i.statement_amount::text as "statementAmount", i.statement_currency as "statementCurrency",
        i.statement_fee::text as "statementFee", i.provider_status as "providerStatus", i.crm_amount::text as "crmAmount", i.crm_currency as "crmCurrency",
        i.expected_fee::text as "expectedFee", i.issue, i.status, i.resolution_note as "resolutionNote", i.created_at as "createdAt"
        from fin_provider_recon_items i where i.account_id = ${q.accountId} and i.status = ${status}
        order by i.created_at desc, i.row_number limit ${Math.max(1, Math.min(q.limit ?? 300, 1000))}`);
      const counts = await rows(tx, sql`select issue, status, count(*)::int as n from fin_provider_recon_items where account_id = ${q.accountId} group by issue, status`);
      return { items, counts: counts.map((c) => ({ issue: c.issue, status: c.status, count: c.n })) };
    });
  }

  resolveProviderRecon(user: SessionUser, id: string, note: string, ip?: string) {
    return this.fin.db.withTenant(user.tenantId, async (tx) => {
      if (!UUID.test(id)) throw notFound("divergencia aberta");
      const item = await one(tx, sql`update fin_provider_recon_items set status = 'resolved', resolution_note = ${note}, resolved_by = ${user.id}, resolved_at = now()
        where id = ${id} and status = 'open' returning id, issue, provider`);
      if (!item) throw notFound("divergencia aberta");
      await this.fin.audit.log(tx, user.tenantId, user, "finance.provider-recon.resolve", { type: "fin_provider_recon_item", id }, { issue: item.issue, provider: item.provider, note }, ip);
      return { ok: true };
    });
  }
}
void arr;
