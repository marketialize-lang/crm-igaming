import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { arr, one, rows, type Tx } from "../db/db.service.js";
import { badRequest, notFound } from "../common/http.js";
import { FinanceService } from "./finance.service.js";
import { addDays, toCents } from "./fin-math.js";
import { lineHashes, parseStatementCsv, scoreMatch, type BankLineIn, type Candidate } from "./fin-recon.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const importSchema = z.object({
  accountId: z.string().regex(UUID),
  csv: z.string().max(5_000_000).optional(),
  lines: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), description: z.string().max(300).default(""), amount: z.union([z.number(), z.string()]).transform(String) })).max(5000).optional(),
});
export const matchSchema = z.object({ entryId: z.string().regex(UUID).optional(), settlementId: z.string().regex(UUID).optional() }).refine((b) => !!b.entryId !== !!b.settlementId, "informe entryId ou settlementId");

interface Sug { kind: "entry" | "settlement"; id: string; score: number; description: string; date: string; amount: string }

/** Conciliacao simples: importa extrato CSV e casa cada linha com baixas existentes ou contas em aberto (valor exato + data + descricao). */
@Injectable()
export class FinanceReconService {
  constructor(private readonly fin: FinanceService) {}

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
      const s = await one(tx, sql`select id from fin_settlements where id = ${settlementId} and account_id = ${l.account_id} and voided_at is null
        and not exists (select 1 from fin_bank_lines x where x.settlement_id = fin_settlements.id and x.status = 'matched')`);
      if (!s) throw badRequest("baixa invalida ou ja conciliada");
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
}
void arr;
