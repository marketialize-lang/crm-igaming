/**
 * Modulo FINANCEIRO: parcelas, recorrencia, baixa parcial, conversao de moeda, lancamentos automaticos idempotentes (jogo, folha, influenciadores,
 * mensagens, 提成) com chave de origem e opcao de desligar, DRE (soma correta), orcado x realizado, fluxo de caixa, conciliacao, periodo fechado e RLS.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { setup, login, api, ownerQuery, type TestCtx } from "./helpers.js";
import {
  addMonthsClamped, buildDre, csvEscape, displayStatus, installmentDates, recurrenceDates, splitInstallments, toCents,
} from "../src/finance/fin-math.js";
import { parseAmount, parseDate, parseProviderStatement, parseStatementCsv, scoreMatch } from "../src/finance/fin-recon.js";
import { providerAdapter, stripeMinorUnitAmount } from "../src/finance/provider-adapters.js";
import { createPinnedLookup, isPublicProviderAddress, resolvePublicProviderAddresses } from "../src/finance/provider-http.js";

describe("matematica pura", () => {
  test("parcelas: soma exata, sobra na ultima; datas mantem o dia (31 -> fim de mes -> 31)", () => {
    assert.deepEqual(splitInstallments(100, 3), ["33.33", "33.33", "33.34"]);
    assert.equal(splitInstallments("1000.01", 7).reduce((a, x) => a + toCents(x), 0), 100001);
    assert.deepEqual(installmentDates("2026-01-31", 4), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    assert.equal(addMonthsClamped("2026-12-15", 2), "2027-02-15");
  });
  test("recorrencia: mensal, semanal, anual, com fim e dentro da janela", () => {
    assert.deepEqual(recurrenceDates({ frequency: "monthly", intervalN: 1, startDate: "2026-01-31" }, "2026-01-01", "2026-04-30"), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    assert.deepEqual(recurrenceDates({ frequency: "weekly", intervalN: 2, startDate: "2026-01-05", endDate: "2026-02-01" }, "2026-01-01", "2026-12-31"), ["2026-01-05", "2026-01-19"]);
    assert.deepEqual(recurrenceDates({ frequency: "yearly", intervalN: 1, startDate: "2024-02-29" }, "2025-01-01", "2028-12-31"), ["2025-02-28", "2026-02-28", "2027-02-28", "2028-02-29"]);
    assert.deepEqual(recurrenceDates({ frequency: "monthly", intervalN: 3, startDate: "2026-01-10" }, "2026-02-01", "2026-12-31"), ["2026-04-10", "2026-07-10", "2026-10-10"]);
  });
  test("estado exibido: aberto, parcial, atrasado, pago, cancelado", () => {
    const s = (status: "open" | "paid" | "canceled", paid: string, due: string | null) => displayStatus({ status, amount: "100.00", paidAmount: paid, dueDate: due }, "2026-11-10");
    assert.equal(s("open", "0", "2026-11-20"), "open");
    assert.equal(s("open", "0", "2026-11-09"), "overdue");
    assert.equal(s("open", "40", "2026-11-20"), "partial");
    assert.equal(s("open", "100", "2026-01-01"), "paid");
    assert.equal(s("canceled", "0", null), "canceled");
  });
  test("DRE: receita - custos = bruto; - despesas = liquido; sinais por tipo", () => {
    const d = buildDre([
      { categoryId: "a", kind: "revenue", code: "1.01", name: "GGR", sort: 1, net: 1000.1 }, { categoryId: "a", kind: "revenue", code: "1.01", name: "GGR", sort: 1, net: 499.9 },
      { categoryId: "b", kind: "cost", code: "2.01", name: "Royalty", sort: 2, net: 300 }, { categoryId: "c", kind: "expense", code: "3.03", name: "Folha", sort: 3, net: 450.55 },
    ]);
    assert.equal(d.totals.revenue, 1500);
    assert.equal(d.totals.grossProfit, 1200);
    assert.equal(d.totals.netProfit, 749.45);
    assert.equal(d.totals.marginPct, 49.96);
    assert.equal(d.revenue.length, 1);
  });
  test("CSV: protege contra formula; extrato: formatos de data e valor, debito/credito", () => {
    assert.equal(csvEscape("=SOMA(A1)"), "'=SOMA(A1)");
    assert.equal(csvEscape("-12.50"), "-12.50");
    assert.equal(parseAmount("1.234,56"), 1234.56);
    assert.equal(parseAmount("-1,234.56"), -1234.56);
    assert.equal(parseAmount("(50,00)"), -50);
    assert.equal(parseDate("31/10/2026"), "2026-10-31");
    const p = parseStatementCsv("Data;Histórico;Débito;Crédito\n01/11/2026;PIX Fornecedor X;250,00;\n02/11/2026;Deposito;;1.000,00\nxx;lixo;1;2");
    assert.equal(p.lines.length, 2);
    assert.equal(p.rejected, 1);
    assert.deepEqual(p.lines.map((l) => l.amount), ["-250.00", "1000.00"]);
    const q = parseStatementCsv("date,description,amount\n2026-11-01,Servidor AWS,-80.00\n");
    assert.equal(q.lines[0]!.amount, "-80.00");
  });
  test("pontuacao da conciliacao: valor exato obrigatorio; data e descricao desempatam", () => {
    const line = { date: "2026-11-10", amount: "-80.00", description: "AWS servidor" };
    const c = { kind: "entry" as const, id: "1", date: "2026-11-10", amountCents: 8000, text: "Servidor AWS novembro" };
    assert.ok(scoreMatch(line, c) >= 90);
    assert.ok(scoreMatch(line, { ...c, date: "2026-11-20", text: "outra coisa" }) < scoreMatch(line, c));
    assert.equal(scoreMatch(line, { ...c, amountCents: 8001 }), 0);
    assert.equal(scoreMatch(line, { ...c, date: "2027-01-01" }), 0);
  });
  test("CSV de provedor: cabecalhos mapeados, virgula decimal e ponto decimal", () => {
    const mapping = { transactionId: "ID", date: "Data", amount: "Valor", currency: "Moeda", fee: "Taxa", status: "Status" };
    const pt = parseProviderStatement("ID;Data;Valor;Moeda;Taxa;Status\nTX-1;01/11/2026;1.234,56;BRL;12,34;Pago", mapping, ";");
    assert.equal(pt.lines[0]!.amount, "1234.56");
    assert.equal(pt.lines[0]!.fee, "12.34");
    assert.equal(pt.lines[0]!.currency, "BRL");
    const en = parseProviderStatement("ID,Date,Amount,Currency,Fee,Status\nTX-2,2026-11-01,1234.56,USD,12.34,paid", { transactionId: "ID", date: "Date", amount: "Amount", currency: "Currency", fee: "Fee", status: "Status" }, ",");
    assert.equal(en.lines[0]!.amount, "1234.56");
    assert.equal(en.lines[0]!.fee, "12.34");
  });
  test("Stripe converte unidade menor com expoentes ISO 0/2/3 e DNS pinado bloqueia IPv4 privado mapeado em IPv6", async () => {
    assert.equal(stripeMinorUnitAmount(1234, "JPY"), "1234");
    assert.equal(stripeMinorUnitAmount(1234, "MGA"), "1234");
    assert.equal(stripeMinorUnitAmount(1234, "USD"), "12.34");
    assert.equal(stripeMinorUnitAmount(1234, "KWD"), "1.234");
    assert.equal(isPublicProviderAddress("::ffff:127.0.0.1"), false);
    assert.equal(isPublicProviderAddress("::ffff:10.1.2.3"), false);
    assert.equal(isPublicProviderAddress("::ffff:8.8.8.8"), true);
    assert.equal(isPublicProviderAddress("64:ff9b::a00:1"), false, "prefixo NAT64 bloqueado para impedir acesso a IPv4 privado");
    await assert.rejects(resolvePublicProviderAddresses("provider.example", (async () => [
      { address: "8.8.8.8", family: 4 }, { address: "::ffff:127.0.0.1", family: 6 },
    ]) as never), /public unicast/);
    const pinnedLookup = createPinnedLookup({ address: "8.8.8.8", family: 4 });
    pinnedLookup("provider.example", { all: true }, (err, addresses) => {
      if (err) throw err;
      assert.deepEqual(addresses, [{ address: "8.8.8.8", family: 4 }]);
    });
    pinnedLookup("provider.example", { all: false }, (err, address, family) => {
      if (err) throw err;
      assert.equal(address, "8.8.8.8");
      assert.equal(family, 4);
    });
    const stripe = providerAdapter("stripe-example", {});
    assert.equal(stripe.normalize({ id: "evt-zero", data: { object: { id: "pi-1", created: 1793534400, amount: 1234, currency: "jpy", status: "succeeded" } } })[0]!.amount, "1234");
    assert.equal(stripe.normalize({ id: "evt-three", data: { object: { id: "pi-2", created: 1793534400, amount: 1234, currency: "kwd", status: "succeeded" } } })[0]!.amount, "1.234");
  });
});

let ctx: TestCtx;
let owner: string, ownerB: string, agent: string;
const T = () => ctx.a.tenantId;
const json = (b: unknown) => ({ method: "POST", body: JSON.stringify(b) });
const put = (b: unknown) => ({ method: "PUT", body: JSON.stringify(b) });
const q = (sql: string, p: unknown[] = []) => ownerQuery(T(), sql, p);

before(async () => {
  ctx = await setup();
  const o = ctx.a.users.find((u) => u.role === "owner")!, a = ctx.a.users.find((u) => u.role === "agent")!, ob = ctx.b.users.find((u) => u.role === "owner")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, a.email, a.password);
  ownerB = await login(ctx.url, ob.email, ob.password);
  await q(`delete from fx_rates where currency in ('BRL','USD')`);
  await q(`insert into fx_rates (tenant_id, currency, date, rate_to_base) values ($1, 'BRL', '2026-01-01', 0.2)`, [T()]);
});
after(async () => { await ctx.close(); });

let cats: Record<string, string> = {}, accUsd = "", accBrl = "";
const cat = (key: string) => cats[key]!;
const sync = async (body: object = { from: "2026-07-01", to: "2026-10-31" }) => (await api(ctx.url, owner, "/finance/sync", json(body))).body.result;

describe("cadastros, permissoes e RLS", () => {
  test("plano de contas padrao de iGaming nasce pronto; agente nao acessa; outro tenant nao ve", async () => {
    const l = await api(ctx.url, owner, "/finance/lists");
    assert.equal(l.status, 200);
    for (const c of l.body.categories) if (c.systemKey) cats[c.systemKey] = c.id;
    for (const k of ["game_ggr", "game_royalty", "game_payment_fees", "game_tax", "game_bonus", "influencers", "payroll", "team_commission", "messages"]) assert.ok(cats[k], k);
    cats.other = l.body.categories.find((c: any) => c.code === "3.99").id;
    cats.rent = l.body.categories.find((c: any) => c.code === "3.06").id;
    cats.servers = l.body.categories.find((c: any) => c.code === "3.05").id;
    cats.revOther = l.body.categories.find((c: any) => c.code === "1.02").id;
    assert.equal((await api(ctx.url, agent, "/finance/lists")).status, 403);
    assert.equal((await api(ctx.url, agent, "/finance/entries", json({}))).status, 403);
    assert.equal((await api(ctx.url, ownerB, "/finance/entries")).body.items.length, 0);
    const ca = await api(ctx.url, owner, "/finance/accounts", json({ name: "Banco USD", currency: "USD", openingBalance: 1000, openingDate: "2026-01-01" }));
    accUsd = ca.body.id;
    accBrl = (await api(ctx.url, owner, "/finance/accounts", json({ name: "Banco BRL", currency: "BRL", openingBalance: 0, openingDate: "2026-01-01" }))).body.id;
    assert.equal((await api(ctx.url, owner, "/finance/accounts", json({ name: "Banco USD", currency: "USD" }))).status, 409);
    assert.equal((await api(ctx.url, ownerB, "/finance/lists")).body.accounts.length, 0);
    const db = ctx.app.get((await import("../src/db/db.service.js")).DbService);
    const { sql } = await import("drizzle-orm");
    assert.equal((await db.db.execute(sql`select count(*)::int as n from fin_entries`)).rows[0]!.n, 0);
    assert.equal((await db.withTenant(ctx.b.tenantId, (tx) => tx.execute(sql`select count(*)::int as n from fin_accounts`))).rows[0]!.n, 0);
  });
});

describe("contas a pagar/receber: parcelas, baixa parcial e moeda", () => {
  test("parcelamento em BRL converte pelo fx e fecha a soma; baixa parcial e total", async () => {
    const r = await api(ctx.url, owner, "/finance/entries", json({ direction: "out", description: "Servidor", categoryId: cats.servers, currency: "BRL", amount: 100, installments: 3, dueDate: "2026-09-10", competenceDate: "2026-09-10" }));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.ids.length, 3);
    const l = await api(ctx.url, owner, "/finance/entries?direction=out&dateField=competence&from=2026-09-01&to=2026-12-31&q=Servidor");
    const items = l.body.items;
    assert.deepEqual(items.map((i: any) => i.amount), ["33.33", "33.33", "33.34"]);
    assert.deepEqual(items.map((i: any) => i.dueDate), ["2026-09-10", "2026-10-10", "2026-11-10"]);
    assert.equal(items[0].amountBase, "6.67", "33.33 BRL x 0.2");
    assert.equal(items[0].fxRate, "0.200000000000");
    const id = items[0].id;
    assert.equal(items[0].status, "overdue");
    // baixa parcial na conta BRL (mesma moeda) e depois total em conta USD (convertida pela base)
    const s1 = await api(ctx.url, owner, `/finance/entries/${id}/settle`, json({ amount: 10, paidOn: "2026-10-01", accountId: accBrl }));
    assert.equal(s1.status, 200, JSON.stringify(s1.body));
    assert.equal(s1.body.remaining, "23.33");
    assert.equal((await api(ctx.url, owner, `/finance/entries/${id}/settle`, json({ amount: 50, paidOn: "2026-10-01", accountId: accBrl }))).status, 400, "acima do saldo");
    const p = (await api(ctx.url, owner, "/finance/entries?q=Servidor&dateField=competence&from=2026-09-01&to=2026-09-30")).body.items[0];
    assert.equal(p.paidAmount, "10.00");
    assert.equal(p.status, "overdue", "vencido continua atrasado ate quitar");
    const s2 = await api(ctx.url, owner, `/finance/entries/${id}/settle`, json({ paidOn: "2026-10-02", accountId: accUsd }));
    assert.equal(s2.body.remaining, "0.00");
    assert.equal((await api(ctx.url, owner, "/finance/entries?status=paid&q=Servidor")).body.items.length, 1);
    const bal = (await api(ctx.url, owner, "/finance/balances?asOf=2026-12-31")).body;
    assert.equal(bal.accounts.find((a: any) => a.id === accBrl).balance, -10);
    assert.equal(bal.accounts.find((a: any) => a.id === accUsd).balance, 1000 - 4.67, "23.33 BRL x 0.2 = 4.67 USD");
    // estornar baixa reabre o saldo
    const sets = (await api(ctx.url, owner, `/finance/entries/${id}/settlements`)).body;
    assert.equal(sets.length, 2);
    assert.equal((await api(ctx.url, owner, `/finance/settlements/${sets[1].id}`, { method: "DELETE" })).status, 200);
    assert.equal((await api(ctx.url, owner, "/finance/entries?q=Servidor&dateField=competence&from=2026-09-01&to=2026-09-30")).body.items[0].remaining, "23.33");
    assert.equal((await api(ctx.url, owner, `/finance/entries/${id}/cancel`, json({}))).status, 400, "com baixa: estornar antes");
  });

  test("moeda sem cambio cadastrado e recusada; lancamento realizado exige conta", async () => {
    const r = await api(ctx.url, owner, "/finance/entries", json({ direction: "out", description: "x", categoryId: cats.other, currency: "XYZ", amount: 5, dueDate: "2026-10-10" }));
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, "missing_fx_rate");
    assert.equal((await api(ctx.url, owner, "/finance/entries", json({ direction: "in", description: "y", categoryId: cats.revOther, amount: 5, paidOn: "2026-10-10" }))).status, 400);
  });

  test("recorrencia gera as ocorrencias uma unica vez (idempotente) e encerrar cancela as futuras abertas", async () => {
    const r = await api(ctx.url, owner, "/finance/recurrences", json({ direction: "out", description: "Aluguel", categoryId: cats.rent, amount: 500, frequency: "monthly", startDate: "2026-07-05", endDate: "2026-10-05" }));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.generated, 4);
    const auto = ctx.app.get((await import("../src/finance/finance-auto.service.js")).FinanceAutoService);
    await auto.runDaily(true);
    await auto.runDaily(true);
    const n = await q(`select count(*)::int as n from fin_entries where recurrence_id = $1`, [r.body.id]);
    assert.equal(n[0].n, 4);
    const open = await api(ctx.url, owner, "/finance/entries?q=Aluguel&dateField=competence&from=2026-07-01&to=2026-10-31");
    assert.deepEqual(open.body.items.map((i: any) => i.competenceDate), ["2026-07-05", "2026-08-05", "2026-09-05", "2026-10-05"]);
  });
});

describe("conciliacao de extrato do provedor", () => {
  test("mapeamento por casa, pareamento e resolucao auditada sob RLS", async () => {
    const brandId = ctx.a.brands[0]!.id;
    const accountId = (await api(ctx.url, owner, "/finance/accounts", json({ name: "Conta conciliação T33", currency: "BRL", brandId, openingDate: "2026-01-01" }))).body.id as string;
    const playerId = (await q(`insert into players (tenant_id, brand_id, external_id) values ($1,$2,'t33-player') returning id`, [T(), brandId]))[0].id as string;
    await q(`insert into transactions (tenant_id, brand_id, player_id, kind, transaction_id, status, state_rank, amount, currency, occurred_at, first_seen_at)
      values ($1,$2,$3,'deposit','provider-tx-1','confirmado',1,100,'BRL','2026-11-01T10:00:00Z','2026-11-01T10:00:00Z'),
             ($1,$2,$3,'deposit','crm-only-tx','confirmado',1,200,'BRL','2026-11-01T11:00:00Z','2026-11-01T11:00:00Z'),
             ($1,$2,$3,'deposit','fx-tx','confirmado',1,75,'BRL','2026-11-01T12:00:00Z','2026-11-01T12:00:00Z'),
             ($1,$2,$3,'deposit','payout-tx','iniciado',0,30,'BRL','2026-11-01T13:00:00Z','2026-11-01T13:00:00Z')`, [T(), brandId, playerId]);
    await q(`insert into cost_payment_fees (tenant_id, method, direction, pct, fixed, currency) values ($1,'pix','deposit',2,1,'BRL')`, [T()]);
    const mapping = { accountId, provider: "gateway-x", paymentMethod: "pix", columns: { transactionId: "id", date: "date", amount: "amount", currency: "currency", fee: "fee", status: "status" }, delimiter: ",", toleranceMinutes: 1440 };
    assert.equal((await api(ctx.url, owner, "/finance/recon/providers", put(mapping))).status, 200);
    assert.equal((await api(ctx.url, owner, `/finance/recon/providers?accountId=${accountId}`)).body.length, 1);
    const csv = "id,date,amount,currency,fee,status\nprovider-tx-1,2026-11-01T10:00:00Z,101.00,BRL,2.00,paid\nmissing-tx,2026-11-01T10:30:00Z,50.00,BRL,1.00,settled\nprovider-tx-1,2026-11-01T10:05:00Z,100.00,BRL,3.00,paid\nfx-tx,2026-11-01T12:00:00Z,75.00,USD,1.00,paid\npayout-tx,2026-11-01T13:00:00Z,30.00,BRL,1.60,pending";
    const imported = await api(ctx.url, owner, "/finance/recon/providers/import", json({ accountId, provider: "gateway-x", csv }));
    assert.equal(imported.status, 200, JSON.stringify(imported.body));
    assert.equal(imported.body.imported, 5);
    assert.equal(imported.body.byType.amount_difference, 1);
    assert.equal(imported.body.byType.fee_difference, 1);
    assert.equal(imported.body.byType.unmatched_crm, 1);
    assert.equal(imported.body.byType.unmatched_statement, 1);
    assert.equal(imported.body.byType.duplicate, 2);
    assert.equal(imported.body.byType.fx_difference, 1);
    assert.equal(imported.body.byType.payout_pending, 1);
    const open = await api(ctx.url, owner, `/finance/recon/providers/items?accountId=${accountId}&status=open`);
    assert.equal(open.body.items.length, 8);
    const missing = open.body.items.find((item: any) => item.issue === "unmatched_crm");
    assert.equal((await api(ctx.url, owner, `/finance/recon/providers/items/${missing.id}/resolve`, json({ note: "Conferido no portal do provedor" }))).status, 200);
    assert.equal((await api(ctx.url, owner, `/finance/recon/providers/items?accountId=${accountId}&status=resolved`)).body.items.length, 1);
    assert.equal((await api(ctx.url, ownerB, `/finance/recon/providers/items?accountId=${accountId}`)).body.items.length, 0);
    assert.equal((await q(`select count(*)::int as n from fin_provider_recon_items`))[0].n, 8);
    const rls = await q(`select c.relrowsecurity, c.relforcerowsecurity, exists (select 1 from pg_policies p where p.schemaname='public' and p.tablename=c.relname and p.policyname='tenant_isolation') as policy
      from pg_class c where c.relname in ('fin_provider_mappings','fin_provider_recon_items','fin_provider_events') order by c.relname`);
    assert.equal(rls.length, 3);
    for (const table of rls) { assert.equal(table.relrowsecurity, true); assert.equal(table.relforcerowsecurity, true); assert.equal(table.policy, true); }
    const routeRls = await q(`select c.relname, c.relrowsecurity, c.relforcerowsecurity, exists (select 1 from pg_policies p where p.schemaname='public' and p.tablename=c.relname and p.policyname='tenant_isolation') as policy
      from pg_class c where c.relname in ('fin_provider_webhook_routes','fin_provider_poll_routes') order by c.relname`);
    assert.equal(routeRls.length, 2);
    for (const table of routeRls) { assert.equal(table.relrowsecurity, true); assert.equal(table.relforcerowsecurity, false); assert.equal(table.policy, true); }
  });

  test("webhook assinado rejeita assinatura inválida, é idempotente e aponta evento fora de ordem", async () => {
    const brandId = ctx.a.brands[0]!.id;
    const accountId = (await api(ctx.url, owner, "/finance/accounts", json({ name: "Conta webhook T40", currency: "BRL", brandId, openingDate: "2026-01-01" }))).body.id as string;
    const playerId = (await q(`insert into players (tenant_id, brand_id, external_id) values ($1,$2,'t40-player') returning id`, [T(), brandId]))[0].id as string;
    await q(`insert into transactions (tenant_id, brand_id, player_id, kind, transaction_id, status, state_rank, amount, currency, occurred_at, first_seen_at)
      values ($1,$2,$3,'deposit','t40-tx-new','confirmado',1,100,'BRL','2026-11-01T10:00:00Z','2026-11-01T10:00:00Z')`, [T(), brandId, playerId]);
    await q(`insert into cost_payment_fees (tenant_id, method, direction, pct, fixed, currency) values ($1,'pix','deposit',2,1,'BRL')
      on conflict (tenant_id, method, direction) do update set pct = excluded.pct, fixed = excluded.fixed, currency = excluded.currency`, [T()]);
    const secret = "webhook-secret-t40-123456";
    await api(ctx.url, owner, "/finance/recon/providers", put({ accountId, provider: "gateway-t40", paymentMethod: "pix", columns: { transactionId: "id", date: "date", amount: "amount", currency: "currency", fee: "fee", status: "status" }, webhookSecret: secret }));
    const mapping = (await api(ctx.url, owner, `/finance/recon/providers?accountId=${accountId}`)).body[0];
    assert.equal(mapping.hasWebhookSecret, true);
    const { default: pg } = await import("pg");
    const appDb = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await appDb.connect();
    try {
      // A rota pública não tem contexto tenant; só a função reduzida, SECURITY DEFINER, resolve os IDs.
      const lookup = await appDb.query(`select tenant_id, mapping_id from provider_mapping_by_webhook($1::uuid)`, [mapping.webhookId]);
      assert.equal(lookup.rows.length, 1, "webhookId deve localizar o mapeamento pelo papel app sem tenant configurado");
      assert.equal(lookup.rows[0].mapping_id, mapping.id);
      assert.equal(lookup.rows[0].tenant_id, T());
      assert.deepEqual(Object.keys(lookup.rows[0]).sort(), ["mapping_id", "tenant_id"]);
    } finally { await appDb.end(); }
    const endpoint = new URL(mapping.webhookPath as string, ctx.url).toString();
    const raw = JSON.stringify({ events: [
      { eventId: "newer-event", transactionId: "t40-tx-new", date: "2026-11-01T10:05:00Z", amount: "100.00", currency: "BRL", fee: "5.00", status: "settled" },
      { eventId: "older-event", transactionId: "t40-tx-new", date: "2026-11-01T09:00:00Z", amount: "100.00", currency: "BRL", fee: "3.00", status: "settled" },
    ] });
    const sign = (body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    const bad = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json", "x-signature": `sha256=${"0".repeat(64)}` }, body: raw });
    assert.equal(bad.status, 401);
    const send = () => fetch(endpoint, { method: "POST", headers: { "content-type": "application/json", "x-signature": sign(raw) }, body: raw });
    const first = await send();
    const firstBody = await first.text();
    assert.equal(first.status, 200, firstBody);
    assert.deepEqual(JSON.parse(firstBody), { ok: true, accepted: 2, duplicates: 0, issues: 2 });
    const replay = await send();
    assert.deepEqual(await replay.json(), { ok: true, accepted: 0, duplicates: 2, issues: 0 });
    const itemResponse = await api(ctx.url, owner, `/finance/recon/providers/items?accountId=${accountId}`);
    assert.equal(itemResponse.status, 200, JSON.stringify(itemResponse.body));
    const items = itemResponse.body.items;
    assert.equal(items.filter((x: any) => x.issue === "out_of_order").length, 1);
    assert.equal(items.filter((x: any) => x.issue === "fee_difference").length, 1);
    assert.equal(items.find((x: any) => x.issue === "fee_difference").expectedFee, "3.00000000");
    assert.equal((await q(`select count(*)::int n from fin_provider_events where mapping_id = $1`, [mapping.id]))[0].n, 2);
  });
});

describe("lancamentos automaticos", () => {
  let brand: string, player: string;
  before(async () => {
    brand = ctx.a.brands[0]!.id;
    player = (await q(`insert into players (tenant_id, brand_id, external_id) values ($1,$2,'fin-1') returning id`, [T(), brand]))[0].id;
    await q(`insert into player_profit_daily (tenant_id, brand_id, player_id, date, country, currency, ggr, bonus_cost, royalty_cost, payment_fees, tax) values ($1,$2,$3,'2026-08-05','BR','USD',1000,100,120,30,80)`, [T(), brand, player]);
    await q(`insert into player_profit_daily (tenant_id, brand_id, player_id, date, country, currency, ggr, bonus_cost, royalty_cost, payment_fees, tax) values ($1,$2,$3,'2026-08-06','BR','USD',-50,0,0,0,0)`, [T(), brand, player]);
  });

  test("jogo: GGR, royalty, taxas, imposto e bonus por casa/pais/dia; repetir nao duplica; mudanca atualiza; GGR negativo vira saida", async () => {
    const r1 = await sync();
    assert.equal(r1.game.created, 6);
    const r2 = await sync();
    assert.equal(r2.game.created, 0);
    assert.equal(r2.game.same, 6);
    const rows = await q(`select e.source_key, e.direction, e.amount::text as amount, e.cash, e.source_ref, c.system_key from fin_entries e join fin_categories c on c.id = e.category_id where e.source = 'game' order by e.source_key`);
    const g = rows.find((x: any) => x.system_key === "game_ggr" && x.source_key.includes("2026-08-05"))!;
    assert.equal(g.direction, "in");
    assert.equal(g.cash, false, "resultado de jogo nao entra no caixa");
    assert.equal(g.source_ref.table, "player_profit_daily", "rastreavel a origem");
    assert.equal(rows.find((x: any) => x.system_key === "game_ggr" && x.source_key.includes("2026-08-06")).direction, "out");
    await q(`update player_profit_daily set ggr = 1200 where date = '2026-08-05'`);
    const r3 = await sync();
    assert.equal(r3.game.updated, 1);
    assert.equal((await q(`select amount::text as a from fin_entries where source_key like '%2026-08-05:ggr'`))[0].a, "1200.00");
    assert.equal((await q(`select count(*)::int as n from fin_entries where source = 'game'`))[0].n, 6);
  });

  test("DRE soma correta: receita de jogo - custos - despesas manuais, por mes e por casa", async () => {
    await api(ctx.url, owner, "/finance/entries", json({ direction: "out", description: "Hospedagem", categoryId: cats.servers, amount: 200, competenceDate: "2026-08-15", dueDate: "2026-08-20", brandId: brand }));
    const d = (await api(ctx.url, owner, "/finance/dre?from=2026-07&to=2026-09&by=brand")).body;
    const aug = d.months.find((m: any) => m.month === "2026-08").dre.totals;
    assert.equal(aug.revenue, 1150, "1200 - 50");
    assert.equal(aug.costs, 330, "royalty 120 + taxas 30 + imposto 80 + bonus 100");
    assert.equal(aug.grossProfit, 820);
    assert.equal(aug.netProfit, 820 - 200 - 500 - 33.33 * 0, "despesas de agosto: hospedagem 200 + aluguel 500 (+ parcela em BRL so em setembro)");
    assert.equal(d.total.totals.netProfit, d.months.reduce((a: number, m: any) => Math.round((a + m.dre.totals.netProfit) * 100) / 100, 0), "total = soma dos meses");
    assert.equal(d.split.find((s: any) => s.key === brand).dre.totals.revenue, 1150);
    assert.equal(d.compare.totals.revenue.current, 0, "setembro sem receita");
    assert.equal(d.compare.totals.revenue.previous, 1150);
    assert.equal(d.compare.totals.revenue.deltaPct, -100);
    const csv = await fetch(`${ctx.url}/finance/export?type=dre&from=2026-07&to=2026-09`, { headers: { cookie: owner } });
    assert.equal(csv.status, 200);
    assert.match(await csv.text(), /Lucro liquido/);
  });

  test("orcado x realizado por categoria", async () => {
    assert.equal((await api(ctx.url, owner, "/finance/budgets", put({ period: "2026-08", items: [{ categoryId: cats.servers, amountBase: 150 }, { categoryId: cats.game_ggr, amountBase: 2000 }] }))).status, 200);
    const b = (await api(ctx.url, owner, "/finance/budget-vs-actual?period=2026-08")).body;
    const s = b.lines.find((l: any) => l.categoryId === cats.servers);
    assert.equal(s.budget, 150);
    assert.equal(s.actual, 200);
    assert.equal(s.diff, 50);
    const gg = b.lines.find((l: any) => l.categoryId === cats.game_ggr);
    assert.equal(gg.diffPct, -42.5);
  });

  test("folha fechada (payroll_closed): idempotente, reabertura cancela e novo fechamento reativa; desligar a fonte nao consome o evento", async () => {
    const payload = { event: "payroll_closed", payrollId: "11111111-1111-4111-8111-111111111111", period: "2026-09", revision: 1, baseCurrency: "USD", totalBase: "700.00",
      expenses: [{ employeeId: "22222222-2222-4222-8222-222222222222", brandId: brand, category: "payroll", currency: "BRL", gross: "3000", net: "2500", amountBase: "600.00" }, { employeeId: "33333333-3333-4333-8333-333333333333", brandId: null, category: "payroll", currency: "USD", gross: "100", net: "90", amountBase: "100.00" }] };
    // fonte desligada: evento fica pendente
    assert.equal((await api(ctx.url, owner, "/finance/config", put({ sources: { payroll: false } }))).status, 200);
    await q(`insert into hr_events (tenant_id, type, payload) values ($1, 'payroll_closed', $2::jsonb)`, [T(), JSON.stringify(payload)]);
    assert.equal((await sync()).payroll, undefined);
    assert.equal((await q(`select count(*)::int as n from hr_events where consumed_at is null`))[0].n, 1);
    await api(ctx.url, owner, "/finance/config", put({ sources: { payroll: true } }));
    const r1 = await sync();
    assert.equal(r1.payroll.created, 2);
    assert.equal((await q(`select count(*)::int as n from hr_events where consumed_at is null`))[0].n, 0);
    const e = (await q(`select e.amount::text as amount, e.due_date::text as due, e.cash, e.source_ref from fin_entries e where e.source = 'payroll' order by e.amount desc`))[0];
    assert.equal(e.amount, "600.00");
    assert.equal(e.cash, true);
    assert.equal(e.source_ref.payrollId, payload.payrollId);
    // reabre -> cancela; fecha de novo com revisao 2 e valor novo -> reativa e atualiza, sem duplicar
    await q(`insert into hr_events (tenant_id, type, payload) values ($1, 'payroll_reopened', $2::jsonb)`, [T(), JSON.stringify({ event: "payroll_reopened", payrollId: payload.payrollId, period: "2026-09", revision: 1 })]);
    await sync();
    assert.equal((await q(`select count(*)::int as n from fin_entries where source = 'payroll' and status = 'canceled'`))[0].n, 2);
    payload.revision = 2; payload.expenses[0]!.amountBase = "650.00";
    await q(`insert into hr_events (tenant_id, type, payload) values ($1, 'payroll_closed', $2::jsonb)`, [T(), JSON.stringify(payload)]);
    await sync();
    const all = await q(`select amount::text as amount, status from fin_entries where source = 'payroll' order by amount desc`);
    assert.equal(all.length, 2);
    assert.deepEqual(all.map((x: any) => `${x.amount}/${x.status}`), ["650.00/open", "100.00/open"]);
  });

  test("influenciadores: aprovado vira conta a pagar; pago vira baixa; sem duplicar", async () => {
    const inf = (await q(`insert into influencers (tenant_id, brand_id, ref_id, name, currency, country) values ($1,$2,'INF-9','Maria Influencer','USD','BR') returning id`, [T(), brand]))[0].id;
    const st = async (n: string, status: string, total: number, period: string) => (await q(`insert into commission_statements (tenant_id, brand_id, influencer_id, period, number, currency, total, snapshot, next_state, hash, closed_at, status, paid_at)
      values ($1,$2,$3,$4,$5,'USD',$6,'{}','{}','h',now(),$7, ${status === "pago" ? "'2026-10-12 12:00:00+00'" : "null"}) returning id`, [T(), brand, inf, period, n, total, status]))[0].id;
    const a = await st("S-1", "aprovado", 300, "2026-09");
    await st("S-2", "pago", 120, "2026-10");
    await st("S-3", "pendente", 999, "2026-07");
    const r = await sync();
    assert.equal(r.influencers.created, 2, "pendente nao entra");
    await sync();
    assert.equal((await q(`select count(*)::int as n from fin_entries where source = 'influencer'`))[0].n, 2);
    const list = (await api(ctx.url, owner, "/finance/entries?source=influencer&dateField=competence&from=2026-09-01&to=2026-10-31")).body.items;
    assert.deepEqual(list.map((i: any) => `${i.amount}/${i.status}`), ["300.00/overdue", "120.00/paid"]);
    assert.equal(list[0].sourceRef.statementId, a);
    assert.equal((await q(`select count(*)::int as n from fin_settlements where paid_on = '2026-10-12'`))[0].n, 1);
  });

  test("custos de mensagens (BM) viram despesa de competencia; 提成 desligado por padrao e ligavel sem erro", async () => {
    await q(`insert into wa_wallet_ledger (tenant_id, kind, amount_usd, balance_after_usd, created_at) values ($1,'debit',-1.5,10,'2026-08-10 10:00:00+00'), ($1,'debit',-0.5,9,'2026-08-10 11:00:00+00'), ($1,'refund',0.25,9.25,'2026-08-10 12:00:00+00')`, [T()]);
    const r = await sync();
    assert.equal(r.messages.created, 1);
    assert.equal((await q(`select amount::text as a, cash from fin_entries where source_key = 'messages:bm:2026-08-10'`))[0].a, "1.75");
    assert.equal(r.team, undefined, "提成 vem desligado (ja entra na folha)");
    await api(ctx.url, owner, "/finance/config", put({ sources: { team: true } }));
    const r2 = await sync();
    assert.equal(typeof r2.team.created, "number");
    await api(ctx.url, owner, "/finance/config", put({ sources: { team: false } }));
  });
});

describe("periodo fechado, fluxo de caixa e conciliacao", () => {
  test("fechamento e lancamentos concorrentes usam o mesmo lock transacional por tenant/mes", async () => {
    const { default: pg } = await import("pg");
    const tenantB = ctx.b.tenantId;
    const qB = (query: string, params: unknown[] = []) => ownerQuery(tenantB, query, params);
    const ownerId = (await qB(`select id from users where role = 'owner' limit 1`))[0].id as string;
    const categoryId = (await qB(`select id from fin_categories where code = '3.99' limit 1`))[0].id as string;
    const writerFirstPeriod = "1901-01";
    const writerFirst = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
    await writerFirst.connect();
    try {
      await writerFirst.query("begin");
      await writerFirst.query("select set_config('app.tenant_id', $1, true)", [tenantB]);
      await writerFirst.query("select finance_lock_period($1::uuid, $2)", [tenantB, writerFirstPeriod]);
      const closing = api(ctx.url, ownerB, `/finance/periods/${writerFirstPeriod}/close`, json({}));
      await new Promise((resolve) => setTimeout(resolve, 80));
      await writerFirst.query(`insert into fin_entries (tenant_id, direction, description, category_id, currency, amount, fx_rate, amount_base, competence_date)
        values ($1, 'out', 'concorrencia writer first', $2, 'USD', 1, 1, 1, '1901-01-10')`, [tenantB, categoryId]);
      await writerFirst.query("commit");
      assert.equal((await closing).status, 200, "fechamento espera o escritor terminar sob o mesmo lock");
      assert.equal((await qB(`select count(*)::int as n from fin_entries where description = 'concorrencia writer first'`))[0].n, 1);
    } catch (error) {
      await writerFirst.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      await writerFirst.end();
    }

    const closeFirstPeriod = "1902-02";
    const closer = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
    await closer.connect();
    try {
      await closer.query("begin");
      await closer.query("select set_config('app.tenant_id', $1, true)", [tenantB]);
      await closer.query("select finance_lock_period($1::uuid, $2)", [tenantB, closeFirstPeriod]);
      await closer.query("insert into fin_periods (tenant_id, period, closed_by) values ($1, $2, $3)", [tenantB, closeFirstPeriod, ownerId]);
      const writing = api(ctx.url, ownerB, "/finance/entries", json({
        direction: "out", description: "concorrencia close first", categoryId, amount: 1, competenceDate: "1902-02-10",
      }));
      await new Promise((resolve) => setTimeout(resolve, 80));
      await closer.query("commit");
      const result = await writing;
      assert.equal(result.status, 409, JSON.stringify(result.body));
      assert.equal(result.body.error.code, "period_closed");
      assert.equal((await qB(`select count(*)::int as n from fin_entries where description = 'concorrencia close first'`))[0].n, 0);
    } catch (error) {
      await closer.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      await closer.end();
    }
  });

  test("duas linhas concorrentes nao podem conciliar a mesma baixa", async () => {
    const { default: pg } = await import("pg");
    const today = new Date().toISOString().slice(0, 10);
    const accountId = (await api(ctx.url, owner, "/finance/accounts", json({ name: "Conta corrida conciliacao", currency: "USD", openingDate: today }))).body.id as string;
    const entry = await api(ctx.url, owner, "/finance/entries", json({
      direction: "out", description: "baixa para concorrencia", categoryId: cat("other"), currency: "USD", amount: 42, competenceDate: today, dueDate: today,
    }));
    assert.equal(entry.status, 201, JSON.stringify(entry.body));
    const settlement = await api(ctx.url, owner, `/finance/entries/${entry.body.ids[0]}/settle`, json({ amount: 42, paidOn: today, accountId }));
    assert.equal(settlement.status, 200, JSON.stringify(settlement.body));
    const descriptions = ["conciliacao concorrente A", "conciliacao concorrente B"];
    const imported = await api(ctx.url, owner, "/finance/recon/import", json({ accountId, lines: descriptions.map((description) => ({ date: today, description, amount: -42 })) }));
    assert.equal(imported.status, 200, JSON.stringify(imported.body));
    const lines = await q(`select id, description from fin_bank_lines where account_id = $1 and description = any($2::text[]) order by description`, [accountId, descriptions]);
    assert.equal(lines.length, 2);

    const blocker = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
    await blocker.connect();
    let firstDone = false, secondDone = false;
    try {
      await blocker.query("begin");
      await blocker.query("select set_config('app.tenant_id', $1, true)", [T()]);
      await blocker.query("select id from fin_settlements where id = $1 for update", [settlement.body.settlementId]);
      const first = api(ctx.url, owner, `/finance/recon/lines/${lines[0]!.id}/match`, json({ settlementId: settlement.body.settlementId }))
        .finally(() => { firstDone = true; });
      const second = api(ctx.url, owner, `/finance/recon/lines/${lines[1]!.id}/match`, json({ settlementId: settlement.body.settlementId }))
        .finally(() => { secondDone = true; });
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(firstDone, false, "a primeira requisicao aguarda o lock da baixa");
      assert.equal(secondDone, false, "a segunda requisicao aguarda o lock da baixa");
      await blocker.query("commit");
      const results = await Promise.all([first, second]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
    } catch (error) {
      await blocker.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      await blocker.end();
    }
    assert.equal((await q(`select count(*)::int as n from fin_bank_lines where settlement_id = $1 and status = 'matched'`, [settlement.body.settlementId]))[0].n, 1);
    await assert.rejects(() => q(`insert into fin_bank_lines (tenant_id, account_id, line_date, description, amount, hash, status, settlement_id)
      values ($1, $2, $3::date, 'terceira linha duplicada', -42, 'duplicate-settlement-test', 'matched', $4)`, [T(), accountId, today, settlement.body.settlementId]), /fin_bank_lines_one_matched_per_settlement_uq/);
  });

  test("fechar mes: bloqueia novo lancamento, edicao, cancelamento, sincronizacao e SQL direto; reabrir exige motivo e e auditado", async () => {
    const brand = ctx.a.brands[0]!.id;
    assert.equal((await api(ctx.url, owner, "/finance/periods/2099-01/close", json({}))).status, 400, "mes futuro nao fecha");
    assert.equal((await api(ctx.url, owner, "/finance/periods/2026-08/close", json({}))).status, 200);
    assert.equal((await api(ctx.url, owner, "/finance/periods/2026-08/close", json({}))).status, 409);
    const n = await api(ctx.url, owner, "/finance/entries", json({ direction: "out", description: "tardio", categoryId: cats.other, amount: 10, competenceDate: "2026-08-20" }));
    assert.equal(n.status, 409);
    assert.equal(n.body.error.code, "period_closed");
    const host = (await api(ctx.url, owner, "/finance/entries?q=Hospedagem&dateField=competence&from=2026-08-01&to=2026-08-31")).body.items[0];
    assert.equal((await api(ctx.url, owner, `/finance/entries/${host.id}`, put({ amount: 999 }))).status, 409);
    assert.equal((await api(ctx.url, owner, `/finance/entries/${host.id}/cancel`, json({}))).status, 409);
    await q(`update player_profit_daily set ggr = 5000 where date = '2026-08-05'`);
    const r = await sync();
    assert.ok(r.game.closed > 0);
    assert.equal((await q(`select amount::text as a from fin_entries where source_key like '%2026-08-05:ggr'`))[0].a, "1200.00", "valor congelado");
    await assert.rejects(() => q(`update fin_entries set amount_base = 1 where id = $1`, [host.id]), /fechado/);
    await assert.rejects(() => q(`delete from fin_entries where id = $1`, [host.id]), /fechado/);
    // baixa de lancamento de periodo fechado e permitida (nao altera a competencia) numa data aberta
    assert.equal((await api(ctx.url, owner, `/finance/entries/${host.id}/settle`, json({ paidOn: "2026-10-20", accountId: accUsd }))).status, 200);
    assert.equal((await api(ctx.url, owner, "/finance/periods/2026-08/reopen", json({ reason: "x" }))).status, 400);
    assert.equal((await api(ctx.url, agent, "/finance/periods/2026-08/reopen", json({ reason: "tentativa do agente" }))).status, 403);
    assert.equal((await api(ctx.url, owner, "/finance/periods/2026-08/reopen", json({ reason: "ajuste do GGR de agosto" }))).status, 200);
    const per = (await api(ctx.url, owner, "/finance/periods")).body;
    assert.equal(per.closed.length, 0);
    assert.deepEqual(per.events.map((e: any) => e.action), ["reopen", "close"]);
    assert.equal(per.events[0].reason, "ajuste do GGR de agosto");
    assert.equal((await q(`select count(*)::int as n from audit_log where action in ('finance.period.close','finance.period.reopen')`))[0].n, 2);
    assert.equal((await sync()).game.updated, 1, "aberto de novo, a origem volta a valer");
    assert.equal((await api(ctx.url, owner, `/finance/entries/${host.id}`, put({ notes: "ok" }))).status, 200);
    void brand;
  });

  test("fluxo de caixa: realizado (baixas) e previsto (em aberto), com saldo corrente e atrasados no dia de hoje", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const fut = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    await api(ctx.url, owner, "/finance/entries", json({ direction: "in", description: "Cliente B2B", categoryId: cats.revOther, amount: 400, dueDate: fut, competenceDate: fut }));
    const cf = (await api(ctx.url, owner, `/finance/cashflow?from=2026-10-01&to=${fut}&group=month`)).body;
    assert.ok(cf.totals.forecastIn >= 400);
    assert.ok(cf.totals.forecastOut > 0, "parcelas e folha em aberto");
    assert.ok(cf.totals.realizedOut > 0);
    assert.equal(cf.closingBalance, Math.round((cf.openingBalance + cf.totals.realizedIn - cf.totals.realizedOut + cf.totals.forecastIn - cf.totals.forecastOut) * 100) / 100);
    const sm = (await api(ctx.url, owner, "/finance/summary")).body;
    assert.ok(sm.payables.count >= 1);
    assert.ok(sm.alerts.overdue >= 1);
    void today;
  });

  test("conciliacao: importa CSV (sem duplicar), sugere e concilia por valor/data/descricao; automatico so quando inequivoco", async () => {
    const e1 = (await api(ctx.url, owner, "/finance/entries", json({ direction: "out", description: "Fornecedor Alfa servidor", categoryId: cats.servers, currency: "USD", amount: 80, dueDate: "2026-11-05", competenceDate: "2026-11-05", accountId: accUsd }))).body.ids[0];
    await api(ctx.url, owner, "/finance/entries", json({ direction: "in", description: "Cliente Beta", categoryId: cats.revOther, currency: "USD", amount: 250, dueDate: "2026-11-07", competenceDate: "2026-11-07", accountId: accUsd }));
    const paid = (await api(ctx.url, owner, "/finance/entries", json({ direction: "out", description: "Taxa bancaria", categoryId: cats.other, currency: "USD", amount: 12.5, paidOn: "2026-11-03", accountId: accUsd, competenceDate: "2026-11-03" }))).body.ids[0];
    void paid;
    const csv = "Data;Descricao;Valor\n05/11/2026;PIX FORNECEDOR ALFA;-80,00\n08/11/2026;TED Cliente Beta;250,00\n03/11/2026;TARIFA;-12,50\n09/11/2026;Sem par;-33,33\n";
    const im = await api(ctx.url, owner, "/finance/recon/import", json({ accountId: accUsd, csv }));
    assert.deepEqual([im.body.imported, im.body.duplicates], [4, 0]);
    const again = await api(ctx.url, owner, "/finance/recon/import", json({ accountId: accUsd, csv }));
    assert.deepEqual([again.body.imported, again.body.duplicates], [0, 4], "reimportar nao duplica");
    const ls = (await api(ctx.url, owner, `/finance/recon/lines?accountId=${accUsd}`)).body;
    const alfa = ls.items.find((l: any) => l.description.includes("ALFA"));
    assert.equal(alfa.suggestions[0].id, e1);
    assert.equal(alfa.suggestions[0].kind, "entry");
    assert.ok(alfa.suggestions[0].score >= 85);
    assert.equal(ls.items.find((l: any) => l.description === "Sem par").suggestions.length, 0);
    const auto = (await api(ctx.url, owner, "/finance/recon/auto", json({ accountId: accUsd }))).body;
    assert.equal(auto.matched, 3);
    assert.equal(auto.pending, 1);
    const e = (await api(ctx.url, owner, "/finance/entries?q=Fornecedor Alfa")).body.items[0];
    assert.equal(e.status, "paid", "casar uma conta em aberto dá a baixa na data do extrato");
    assert.equal((await q(`select count(*)::int as n from fin_settlements where entry_id = $1 and paid_on = '2026-11-05'`, [e.id]))[0].n, 1);
    const sem = ls.items.find((l: any) => l.description === "Sem par");
    assert.equal((await api(ctx.url, owner, `/finance/recon/lines/${sem.id}/ignore`, json({}))).status, 200);
    assert.equal((await api(ctx.url, owner, `/finance/recon/lines?accountId=${accUsd}&status=matched`)).body.items.length, 3);
    assert.equal((await api(ctx.url, agent, "/finance/recon/auto", json({ accountId: accUsd }))).status, 403);
  });

  test("exportacoes CSV e auditoria das alteracoes", async () => {
    for (const t of ["entries", "payables", "receivables", "cashflow", "budget"]) {
      const r = await fetch(`${ctx.url}/finance/export?type=${t}&period=2026-08`, { headers: { cookie: owner } });
      assert.equal(r.status, 200, t);
      assert.match(r.headers.get("content-disposition") ?? "", /financeiro-/);
    }
    const acts = (await q(`select distinct action from audit_log where action like 'finance.%'`)).map((x: any) => x.action);
    for (const a of ["finance.entry.create", "finance.settle", "finance.unsettle", "finance.sync", "finance.config", "finance.budget.put", "finance.recon.match", "finance.period.close"]) assert.ok(acts.includes(a), a);
  });
});
