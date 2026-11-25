/**
 * Modulo FUNCIONARIOS (RH): horas com intervalo e turno noturno, tolerancia, extras e banco de horas, ajuste auditado sem apagar o original,
 * folha com proventos/descontos (% e fixo) e 提成, fechamento imutavel, permissoes (funcionario so ve o proprio) e RLS.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, ownerQuery, type TestCtx } from "./helpers.js";
import { analyzeDays, computePayroll, DEFAULT_HR_CONFIG, effectivePunches, type HrConfig, type Occurrence, type Punch, type PunchKind, type SchedDay } from "../src/hr/hr-math.js";

// ------------------------------------------------------------------ matematica pura (fuso -03:00, sem horario de verao)
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00-03:00`);
let pid = 0;
const P = (day: string, hhmm: string, kind: PunchKind): Punch => ({ id: ++pid, kind, at: at(day, hhmm) });
const DAYSHIFT: SchedDay[] = [1, 2, 3, 4, 5].map((dow) => ({ dow, start: "09:00", end: "18:00", breakMin: 60 }));
const run = (punches: Punch[], o: { cfg?: Partial<HrConfig>; sched?: SchedDay[] | null; occ?: Occurrence[]; from?: string; to?: string } = {}) =>
  analyzeDays({
    punches, tz: "America/Sao_Paulo", schedule: o.sched === undefined ? DAYSHIFT : o.sched, occurrences: o.occ ?? [], cfg: { ...DEFAULT_HR_CONFIG, ...(o.cfg ?? {}) },
    from: o.from ?? "2026-11-02", to: o.to ?? "2026-11-02", hire: "2026-01-01", termination: null, today: "2026-11-20",
  }).days;
const MON = "2026-11-02"; // segunda-feira
const std = (inn: string, out: string, brk: [string, string] | null = ["12:00", "13:00"]) => [P(MON, inn, "in"), ...(brk ? [P(MON, brk[0], "break_start"), P(MON, brk[1], "break_end")] : []), P(MON, out, "out")];

describe("horas, intervalo e turno noturno", () => {
  test("turno noturno que vira o dia: pertence ao dia da entrada, desconta intervalo e conta o adicional noturno so no trabalhado", () => {
    const sched: SchedDay[] = [{ dow: 1, start: "22:00", end: "06:00", breakMin: 60 }];
    const d = run([P(MON, "22:00", "in"), P("2026-11-03", "02:00", "break_start"), P("2026-11-03", "03:00", "break_end"), P("2026-11-03", "06:05", "out")], { sched, to: "2026-11-03" });
    assert.equal(d[0]!.day, MON);
    assert.equal(d[0]!.expectedMin, 420);
    assert.equal(d[0]!.workedMin, 425, "8h05 de relogio - 1h de intervalo");
    assert.equal(d[0]!.nightMin, 360, "22h-05h = 7h, menos 1h de intervalo (02h-03h) dentro da janela");
    assert.equal(d[0]!.overtimeMin, 0, "5 min de diferenca esta dentro da tolerancia");
    assert.equal(d[1]!.day, "2026-11-03");
    assert.equal(d[1]!.workedMin, 0);
    assert.equal(d[1]!.absent, false, "o dia seguinte nao tem escala: sem falta");
  });

  test("tolerancia de atraso: 8 min nao conta; 15 min contam inteiros", () => {
    assert.equal(run(std("09:08", "18:00"))[0]!.lateMin, 0);
    assert.equal(run(std("09:15", "18:00"))[0]!.lateMin, 15);
    assert.equal(run(std("09:15", "18:00"), { cfg: { lateToleranceMin: 20 } })[0]!.lateMin, 0);
    assert.equal(run(std("09:00", "17:30"))[0]!.earlyMin, 30, "saida antecipada tambem");
  });

  test("horas extras so alem da tolerancia; banco de horas credita extras e debita atrasos", () => {
    assert.equal(run(std("09:00", "19:30"))[0]!.overtimeMin, 90);
    assert.equal(run(std("09:00", "18:08"))[0]!.overtimeMin, 0);
    assert.equal(run(std("09:00", "19:30"))[0]!.bankDeltaMin, 0, "modo pagar: nada vai ao banco");
    const bank = { overtimeMode: "bank" as const };
    assert.equal(run(std("09:00", "19:30"), { cfg: bank })[0]!.bankDeltaMin, 90);
    assert.equal(run(std("09:15", "18:00"), { cfg: bank })[0]!.bankDeltaMin, -15);
  });

  test("intervalo minimo configuravel desconta o que faltou; sem a opcao nada muda", () => {
    const p = std("09:00", "18:00", ["12:00", "12:30"]);
    assert.equal(run(p)[0]!.workedMin, 510);
    assert.equal(run(p, { cfg: { autoDeductMinBreak: true, minBreakMin: 60 } })[0]!.workedMin, 480);
  });

  test("falta automatica, ocorrencia paga (atestado) e nao paga, e sem escala nao ha falta nem extra", () => {
    const TUE = "2026-11-03";
    assert.equal(run([], { from: TUE, to: TUE })[0]!.absent, true);
    const atest = run([], { from: TUE, to: TUE, occ: [{ kind: "atestado", from: TUE, to: TUE, paid: true }] })[0]!;
    assert.equal(atest.absent, false);
    assert.equal(atest.leavePaid, true);
    assert.equal(run([], { from: TUE, to: TUE, occ: [{ kind: "falta", from: TUE, to: TUE, paid: false }] })[0]!.absent, true);
    const sem = run(std("08:00", "20:00"), { sched: null })[0]!;
    assert.equal(sem.absent, false);
    assert.equal(sem.overtimeMin, 0);
    assert.equal(sem.workedMin, 660);
  });

  test("turno esquecido aberto fica incompleto (nao conta horas nem falta)", () => {
    const d = run([P(MON, "09:00", "in")])[0]!;
    assert.equal(d.incomplete, true);
    assert.equal(d.workedMin, 0);
    assert.equal(d.absent, false);
  });

  test("ajustes: o ponto efetivo muda, os originais ficam intactos", () => {
    const o1 = P(MON, "09:00", "in"), o2 = P(MON, "18:00", "out");
    const orig = [o1, o2];
    const eff = effectivePunches(orig, [
      { id: 1, punchId: o2.id as number, action: "edit", newAt: at(MON, "17:00"), newKind: null },
      { id: 2, punchId: null, action: "add", newAt: at(MON, "12:00"), newKind: "break_start" },
    ]);
    assert.equal(eff.find((p) => p.id === o2.id)!.at.getTime(), at(MON, "17:00").getTime());
    assert.equal(o2.at.getTime(), at(MON, "18:00").getTime(), "original nao foi alterado");
    assert.equal(eff.length, 3);
    assert.equal(effectivePunches(orig, [{ id: 3, punchId: o1.id as number, action: "void", newAt: null, newKind: null }]).length, 1);
  });
});

describe("folha: proventos e descontos", () => {
  const summary = { workedMin: 0, expectedMin: 0, overtimeMin: 90, lateMin: 20, earlyMin: 0, nightMin: 0, absentDays: 1, leaveDays: 0, leaveMin: 0, workedDays: 0, incompleteDays: 0, bankDeltaMin: 0 };
  const cfg = { ...DEFAULT_HR_CONFIG, overtimeMultiplier: 1.5 };
  const base = { basis: "month" as const, salary: 3000, activeDays: 31, daysInMonth: 31, summary, cfg, commission: 250 };

  test("mensalista com extras x multiplicador, comissao, bonus, faltas, atrasos, adiantamento, % da base, % do bruto e fixo", () => {
    const r = computePayroll({
      ...base,
      manual: [{ kind: "bonus", label: "Meta", amount: 100 }, { kind: "advance", label: "Vale", amount: 200 }],
      items: [{ id: "a", name: "Encargo A", type: "deduction", calc: "pct_base", value: 8 }, { id: "b", name: "Imposto B", type: "deduction", calc: "pct_gross", value: 10 }, { id: "c", name: "Taxa C", type: "deduction", calc: "fixed", value: 50 }],
    });
    const get = (l: { key: string; amount: number }[], k: string) => l.find((x) => x.key === k)?.amount;
    assert.equal(get(r.earnings, "salary"), 3000);
    assert.equal(get(r.earnings, "overtime"), 30.68, "1,5h x (3000/220) x 1,5");
    assert.equal(get(r.earnings, "commission"), 250);
    assert.equal(r.gross, 3380.68);
    assert.equal(get(r.deductions, "absence"), 100, "1 dia = 3000/30");
    assert.equal(get(r.deductions, "late"), 4.55);
    assert.equal(get(r.deductions, "item:a"), 240);
    assert.equal(get(r.deductions, "item:b"), 338.07);
    assert.equal(r.totalDeductions, 932.62);
    assert.equal(r.net, 2448.06);
  });

  test("modo banco de horas: extras e atrasos nao entram na folha; adicional noturno e proporcional ao mes parcial", () => {
    const r = computePayroll({ ...base, commission: 0, manual: [], items: [], cfg: { ...cfg, overtimeMode: "bank", nightPct: 20 }, summary: { ...summary, nightMin: 600 }, activeDays: 16 });
    assert.equal(r.earnings.find((e) => e.key === "overtime"), undefined);
    assert.equal(r.deductions.find((e) => e.key === "late"), undefined);
    assert.equal(r.earnings.find((e) => e.key === "salary")!.amount, 1548.39, "16/31 do salario");
    assert.equal(r.earnings.find((e) => e.key === "night")!.amount, 27.27, "10h x 13,64 x 20%");
  });

  test("horista paga so as horas trabalhadas", () => {
    const r = computePayroll({ ...base, basis: "hour", salary: 20, commission: 0, manual: [], items: [], summary: { ...summary, workedMin: 600, overtimeMin: 60, absentDays: 0, lateMin: 0 } });
    assert.equal(r.earnings.find((e) => e.key === "salary")!.amount, 180, "9h x 20 (a hora extra entra a parte)");
    assert.equal(r.earnings.find((e) => e.key === "overtime")!.amount, 30);
    assert.equal(r.deductions.length, 0);
  });
});

// ------------------------------------------------------------------ API
let ctx: TestCtx;
let owner: string, agent: string, ownerB: string;
let agentUserId: string;
const T = () => ctx.a.tenantId;
const json = (b: unknown) => ({ method: "POST", body: JSON.stringify(b) });
const put = (b: unknown) => ({ method: "PUT", body: JSON.stringify(b) });
let empA: string, empB: string, scheduleId: string;

before(async () => {
  ctx = await setup();
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const a = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, a.email, a.password);
  const ob = ctx.b.users.find((u) => u.role === "owner")!;
  ownerB = await login(ctx.url, ob.email, ob.password);
  agentUserId = (await ownerQuery(T(), `select id from users where email = $1`, [a.email]))[0].id;
  await ownerQuery(T(), `delete from fx_rates where currency = 'BRL'`);
  await ownerQuery(T(), `insert into fx_rates (tenant_id, currency, date, rate_to_base) values ($1, 'BRL', '2026-01-01', 0.2)`, [T()]);
});
after(async () => { await ctx.close(); });

const emp = (o: Record<string, unknown>) => ({ code: "E1", name: "Ana", currency: "BRL", hireDate: "2026-01-01", salaryAmount: 3000, salaryBasis: "month", timezone: "America/Sao_Paulo", country: "BR", ...o });

describe("cadastro, permissoes e RLS", () => {
  test("dono cadastra (documento cifrado); agente nao lista nem ve outros; ve so o proprio", async () => {
    const s = await api(ctx.url, owner, "/hr/schedules", json({ name: "Comercial", days: [1, 2, 3, 4, 5].map((dow) => ({ dow, start: "09:00", end: "18:00", breakMin: 60 })) }));
    assert.equal(s.status, 201, JSON.stringify(s.body));
    scheduleId = s.body.id;
    const a = await api(ctx.url, owner, "/hr/employees", json(emp({ userId: agentUserId, document: "123.456.789-00", scheduleId, jobTitle: "Atendente", brandIds: [ctx.a.brands[0]!.id] })));
    assert.equal(a.status, 201, JSON.stringify(a.body));
    empA = a.body.id;
    const b = await api(ctx.url, owner, "/hr/employees", json(emp({ code: "E2", name: "Beto", hireDate: "2026-11-01", salaryAmount: 5000 })));
    assert.equal(b.status, 201);
    empB = b.body.id;
    assert.equal((await api(ctx.url, owner, "/hr/employees", json(emp({ code: "e1", name: "Dup" })))).status, 409, "matricula unica");

    const raw = (await ownerQuery(T(), `select doc_enc, doc_last4 from hr_employees where id = $1`, [empA]))[0];
    assert.ok(raw.doc_enc && !raw.doc_enc.includes("123.456"), "documento cifrado no banco");
    assert.equal(raw.doc_last4, "9-00");
    const full = await api(ctx.url, owner, `/hr/employees/${empA}`);
    assert.equal(full.body.document, "123.456.789-00");
    const list = await api(ctx.url, owner, "/hr/employees");
    assert.equal(list.body.items.length, 2);
    assert.equal(list.body.items[0].document, undefined, "lista nunca traz o documento");

    assert.equal((await api(ctx.url, agent, "/hr/employees")).status, 403);
    assert.equal((await api(ctx.url, agent, `/hr/employees/${empB}`)).status, 403);
    const mine = await api(ctx.url, agent, `/hr/employees/${empA}`);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.document, undefined, "nem o proprio ve o documento inteiro");
    assert.equal(mine.body.salaryAmount, 3000);
    assert.equal((await api(ctx.url, agent, `/hr/employees/${empA}`, put(emp({ salaryAmount: 99999, userId: agentUserId })))).status, 403);
    assert.equal((await api(ctx.url, agent, "/hr/config")).status, 403);
    assert.equal((await api(ctx.url, agent, "/hr/payroll?period=2026-10")).status, 403);
    assert.equal((await api(ctx.url, agent, `/hr/mirror?employeeId=${empB}&period=2026-11`)).status, 403);
  });

  test("gestor (hr.team) ve ponto da equipe mas nao salario nem documento", async () => {
    const hr = ctx.app.get((await import("../src/hr/hr.service.js")).HrService);
    const row = (await ownerQuery(T(), `select * from hr_employees where id = $1`, [empA]))[0];
    const v = hr.view(row, "team") as Record<string, unknown>;
    assert.equal(v.salaryAmount, undefined);
    assert.equal(v.documentLast4, undefined);
    assert.equal(v.name, "Ana");
  });

  test("RLS: outro tenant nao ve nem acessa; sem tenant nada aparece", async () => {
    assert.equal((await api(ctx.url, ownerB, "/hr/employees")).body.items.length, 0);
    assert.equal((await api(ctx.url, ownerB, `/hr/employees/${empA}`)).status, 404);
    assert.equal((await api(ctx.url, ownerB, `/hr/payroll?period=2026-10`)).body.lines.length, 0);
    const db = ctx.app.get((await import("../src/db/db.service.js")).DbService);
    const { sql } = await import("drizzle-orm");
    const none = await db.db.execute(sql`select count(*)::int as n from hr_employees`);
    assert.equal(none.rows[0]!.n, 0, "sem app.tenant_id a RLS FORCE esconde tudo");
    const other = await db.withTenant(ctx.b.tenantId, (tx) => tx.execute(sql`select count(*)::int as n from hr_employees`));
    assert.equal(other.rows[0]!.n, 0);
  });
});

describe("ponto, ajuste auditado e PIN", () => {
  test("batida propria: sequencia valida, horario do servidor, IP e dispositivo; funcionario nao ajusta", async () => {
    const h = { headers: { "user-agent": "TestDevice/1.0" } };
    assert.equal((await api(ctx.url, agent, "/hr/punch", { ...json({ kind: "out" }), ...h })).status, 409, "saida sem entrada");
    const r = await api(ctx.url, agent, "/hr/punch", { ...json({ kind: "in" }), ...h });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.allowed.sort(), ["break_start", "out"]);
    assert.equal((await api(ctx.url, agent, "/hr/punch", json({ kind: "in" }))).status, 409, "entrada duplicada");
    assert.equal((await api(ctx.url, agent, "/hr/punch", json({ kind: "break_start" }))).status, 200);
    assert.equal((await api(ctx.url, agent, "/hr/punch", json({ kind: "break_end" }))).status, 200);
    assert.equal((await api(ctx.url, agent, "/hr/punch", json({ kind: "out" }))).status, 200);
    const rows = await ownerQuery(T(), `select * from hr_punches where employee_id = $1 order by id`, [empA]);
    assert.equal(rows.length, 4);
    assert.ok(rows[0].ip && rows[0].device === "TestDevice/1.0" && rows[0].tz === "America/Sao_Paulo" && rows[0].source === "self");
    const first = Number(rows[0].id);
    assert.equal((await api(ctx.url, agent, `/hr/employees/${empA}/adjust`, json({ action: "void", punchId: first, reason: "tentando" }))).status, 403);
  });

  test("ajuste manual exige justificativa, preserva o original e fica na auditoria", async () => {
    const before = (await ownerQuery(T(), `select id, at, kind from hr_punches where employee_id = $1 order by id`, [empA]));
    const target = before[0];
    const newAt = new Date(new Date(target.at).getTime() - 3_600_000).toISOString();
    assert.equal((await api(ctx.url, owner, `/hr/employees/${empA}/adjust`, json({ action: "edit", punchId: Number(target.id), newAt }))).status, 400, "sem justificativa");
    const ok = await api(ctx.url, owner, `/hr/employees/${empA}/adjust`, json({ action: "edit", punchId: Number(target.id), newAt, reason: "Esqueceu de bater a entrada" }));
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const del = await api(ctx.url, owner, `/hr/employees/${empA}/adjust`, json({ action: "void", punchId: Number(before[3].id), reason: "Batida duplicada por engano" }));
    assert.equal(del.status, 201);
    const after = await ownerQuery(T(), `select id, at, kind from hr_punches where employee_id = $1 order by id`, [empA]);
    assert.deepEqual(after, before, "registros originais intactos (nada apagado nem alterado)");
    assert.equal((await ownerQuery(T(), `select count(*)::int as n from hr_punch_adjustments`))[0].n, 2);
    const view = await api(ctx.url, owner, `/hr/employees/${empA}/punches`);
    const p0 = view.body.punches.find((p: any) => p.id === Number(target.id));
    assert.equal(p0.adjusted.reason, "Esqueceu de bater a entrada");
    assert.equal(new Date(p0.at).getTime(), new Date(target.at).getTime(), "o original continua sendo mostrado");
    const aud = await ownerQuery(T(), `select details from audit_log where action = 'hr.punch_adjust' order by at`);
    assert.equal(aud.length, 2);
    assert.equal(aud[0].details.reason, "Esqueceu de bater a entrada");
    // a aplicacao nao consegue apagar nem alterar ponto (so SELECT/INSERT)
    const { Client } = (await import("pg")).default;
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query("begin");
      await c.query(`select set_config('app.tenant_id', $1, true)`, [T()]);
      await assert.rejects(c.query(`delete from hr_punches`), /permission denied/);
      await c.query("rollback");
      await c.query("begin");
      await c.query(`select set_config('app.tenant_id', $1, true)`, [T()]);
      await assert.rejects(c.query(`update hr_punch_adjustments set reason = 'x'`), /permission denied/);
    } finally { await c.end(); }
  });

  test("ponto com PIN sem login: chave publica, bloqueio apos erros", async () => {
    const cfg = await api(ctx.url, owner, "/hr/config");
    const key = cfg.body.punchKey as string;
    assert.ok(key && cfg.body.disclaimer["pt-BR"].includes("contador"));
    assert.equal((await api(ctx.url, owner, `/hr/employees/${empB}/pin`, json({ pin: "4821" }))).status, 400, "V15-12: PIN novo tem no minimo 6 digitos");
    const pin = await api(ctx.url, owner, `/hr/employees/${empB}/pin`, json({ pin: "482193" }));
    assert.equal(pin.body.pin, "482193");
    const pub = (b: Record<string, unknown>) => api(ctx.url, "", "/hr/public/clock", json({ key, code: "E2", ...b }));
    const ok = await pub({ pin: "482193", kind: "in" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.punch.id > 0, true);
    const row = (await ownerQuery(T(), `select source, ip from hr_punches where employee_id = $1`, [empB]))[0];
    assert.equal(row.source, "pin");
    assert.ok(row.ip);
    assert.equal((await api(ctx.url, "", "/hr/public/clock", json({ key: "chave-errada-123", code: "E2", pin: "482193" }))).status, 401);
    for (let i = 0; i < 5; i++) assert.equal((await pub({ pin: "0000" })).status, 401);
    const locked = await pub({ pin: "482193", kind: "out" });
    assert.equal(locked.status, 401, "bloqueado mesmo com o PIN certo, com a MESMA resposta de PIN errado (V15-12: sem oraculo de existencia)");
    assert.equal(locked.body.error.code, "invalid_credentials");
  });
});

describe("folha: calculo pela API, fechamento imutavel e reabertura auditada", () => {
  const PERIOD = "2026-10";
  const punch = (employee: string, day: string, hhmm: string, kind: string) =>
    ownerQuery(T(), `insert into hr_punches (tenant_id, employee_id, kind, at, tz, source) values ($1, $2, $3, $4, 'America/Sao_Paulo', 'self')`, [T(), employee, kind, `${day}T${hhmm}:00-03:00`]);

  before(async () => {
    // 06/10 pontual; 07/10 atraso de 20 min; 08/10 extras de 90 min; 09/10 sem batidas = falta; 01,02,05 atestado pago; demais dias do mes em folga paga
    for (const [d, i, o] of [["2026-10-06", "09:00", "18:00"], ["2026-10-07", "09:20", "18:00"], ["2026-10-08", "09:00", "19:30"]] as const) {
      await punch(empA, d, i, "in"); await punch(empA, d, "12:00", "break_start"); await punch(empA, d, "13:00", "break_end"); await punch(empA, d, o, "out");
    }
    await api(ctx.url, owner, "/hr/occurrences", json({ employeeId: empA, kind: "atestado", from: "2026-10-01", to: "2026-10-05", paid: true }));
    await api(ctx.url, owner, "/hr/occurrences", json({ employeeId: empA, kind: "folga", from: "2026-10-12", to: "2026-10-31", paid: true }));
    assert.equal((await api(ctx.url, owner, "/hr/config", put({ overtimeMultiplier: 1.5 }))).status, 200);
    const item = (b: Record<string, unknown>) => api(ctx.url, owner, "/hr/pay-items", json(b));
    await item({ name: "Encargo A", type: "deduction", calc: "pct_base", value: 8 });
    await item({ name: "Imposto B", type: "deduction", calc: "pct_gross", value: 10 });
    await item({ name: "Taxa C", type: "deduction", calc: "fixed", value: 50 });
    await item({ name: "Imposto de outro pais", type: "deduction", calc: "pct_gross", value: 5, country: "US" });
    await api(ctx.url, owner, "/hr/payroll/manual", json({ employeeId: empA, period: PERIOD, kind: "bonus", label: "Meta", amount: 100 }));
    await api(ctx.url, owner, "/hr/payroll/manual", json({ employeeId: empA, period: PERIOD, kind: "advance", label: "Vale", amount: 200 }));
    // 提成 do modulo existente: 50 USD (base) para o usuario ligado = 250 BRL (1 BRL = 0,2 USD)
    const team = ctx.app.get((await import("../src/money/team-commission.service.js")).TeamCommissionService);
    (team as any).period = async () => ({ items: [{ agent: { id: agentUserId, name: "x" }, valor: "50.00" }] });
  });

  test("espelho mensal: horas, extras, atrasos, faltas e exportacoes", async () => {
    const m = await api(ctx.url, owner, `/hr/mirror?employeeId=${empA}&period=${PERIOD}`);
    assert.equal(m.status, 200, JSON.stringify(m.body));
    assert.equal(m.body.summary.overtimeMin, 90);
    assert.equal(m.body.summary.lateMin, 20);
    assert.equal(m.body.summary.absentDays, 1);
    assert.equal(m.body.summary.workedMin, 480 + 460 + 570);
    const csv = await api(ctx.url, owner, `/hr/mirror/export?employeeId=${empA}&period=${PERIOD}&format=csv&lang=en`);
    assert.match(csv.body, /Timesheet/);
    assert.match(csv.body, /2026-10-08,09:00,19:30/);
    const html = await api(ctx.url, owner, `/hr/mirror/export?employeeId=${empA}&period=${PERIOD}&format=html&lang=zh-CN`);
    assert.match(html.body, /考勤表/);
    assert.equal((await api(ctx.url, agent, `/hr/mirror?employeeId=${empA}&period=${PERIOD}`)).status, 200, "o proprio ve o seu espelho");
  });

  test("calcula com proventos, descontos (% e fixo), 提成 e moeda base; so quem esta ativo na competencia entra", async () => {
    const c = await api(ctx.url, owner, "/hr/payroll/calculate", json({ period: PERIOD }));
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal(c.body.employees, 1, "Beto foi admitido depois");
    const g = await api(ctx.url, owner, `/hr/payroll?period=${PERIOD}`);
    const l = g.body.lines[0];
    assert.equal(g.body.payroll.status, "open");
    assert.equal(l.currency, "BRL");
    const e = (k: string) => l.earnings.find((x: any) => x.key === k)?.amount;
    const d = (k: string) => l.deductionLines.find((x: any) => x.key === k)?.amount;
    assert.equal(e("salary"), 3000);
    assert.equal(e("overtime"), 30.68);
    assert.equal(e("commission"), 250);
    assert.equal(e("bonus"), 100);
    assert.equal(l.gross, 3380.68);
    assert.equal(d("absence"), 100);
    assert.equal(d("late"), 4.55);
    assert.equal(d("advance"), 200);
    assert.equal(l.deductionLines.length, 6, "o item do outro pais nao se aplica");
    assert.equal(l.deductions, 932.62);
    assert.equal(l.net, 2448.06);
    assert.equal(l.netBase, 489.61, "x 0,2 USD");
    assert.equal(g.body.payroll.totalBase, 489.61);
  });

  test("fechar: imutavel (API e banco), gera despesa e evento payroll_closed; holerite nos 3 idiomas", async () => {
    const cl = await api(ctx.url, owner, "/hr/payroll/close", json({ period: PERIOD }));
    assert.equal(cl.status, 200, JSON.stringify(cl.body));
    assert.equal(cl.body.status, "closed");
    assert.equal((await api(ctx.url, owner, "/hr/payroll/calculate", json({ period: PERIOD }))).body.error.code, "payroll_closed");
    assert.equal((await api(ctx.url, owner, "/hr/payroll/manual", json({ employeeId: empA, period: PERIOD, kind: "bonus", label: "x", amount: 5 }))).status, 409);
    const adj = await api(ctx.url, owner, `/hr/employees/${empA}/adjust`, json({ action: "add", newAt: "2026-10-09T09:00:00-03:00", newKind: "in", reason: "Esquecimento" }));
    assert.equal(adj.body.error.code, "period_closed", "ponto de competencia fechada so apos reabrir");
    await assert.rejects(ownerQuery(T(), `update hr_payroll_lines set net = 1`), /imutavel/);
    await assert.rejects(ownerQuery(T(), `delete from hr_payroll_lines`), /imutavel/);

    const ex = await ownerQuery(T(), `select * from hr_payroll_expenses`);
    assert.equal(ex.length, 1);
    assert.equal(Number(ex[0].amount_base), 676.14, "custo = proventos 3380,68 x 0,2");
    assert.equal(ex[0].period, PERIOD);
    const ev = await api(ctx.url, owner, "/hr/events?pending=1");
    assert.equal(ev.body.items.length, 1);
    const pl = ev.body.items[0].payload;
    assert.equal(pl.event, "payroll_closed");
    assert.equal(pl.totalBase, "489.61");
    assert.equal(pl.expenses[0].amountBase, "676.14");

    for (const [lang, word] of [["pt-BR", "Holerite"], ["en", "Payslip"], ["zh-CN", "工资条"]] as const) {
      const h = await api(ctx.url, owner, `/hr/payroll/payslip/${empA}?period=${PERIOD}&lang=${lang}`);
      assert.equal(h.status, 200);
      assert.ok(String(h.body).includes(word), lang);
    }
    assert.equal((await api(ctx.url, agent, `/hr/payroll/payslip/${empA}?period=${PERIOD}`)).status, 200, "o funcionario ve o proprio holerite fechado");
    assert.equal((await api(ctx.url, agent, `/hr/payroll/payslip/${empB}?period=${PERIOD}`)).status, 403);
    const csv = await api(ctx.url, owner, `/hr/payroll/export?period=${PERIOD}`);
    assert.match(csv.body, /Ana,BRL,3380.68,932.62,2448.06,489.61/);
  });

  test("reabrir exige motivo, estorna a despesa, audita e libera o recalculo", async () => {
    assert.equal((await api(ctx.url, owner, "/hr/payroll/reopen", json({ period: PERIOD }))).status, 400);
    const r = await api(ctx.url, owner, "/hr/payroll/reopen", json({ period: PERIOD, reason: "Correcao de bonus" }));
    assert.equal(r.status, 200);
    assert.equal(r.body.revision, 2);
    assert.ok((await ownerQuery(T(), `select voided_at from hr_payroll_expenses`))[0].voided_at);
    const types = (await ownerQuery(T(), `select type from hr_events order by id`)).map((x) => x.type);
    assert.deepEqual(types, ["payroll_closed", "payroll_reopened"]);
    assert.equal((await ownerQuery(T(), `select details->>'reason' as r from audit_log where action = 'hr.payroll_reopen'`))[0].r, "Correcao de bonus");
    assert.equal((await api(ctx.url, agent, `/hr/payroll/payslip/${empA}?period=${PERIOD}`)).status, 404, "aberta: o funcionario nao ve");
    assert.equal((await api(ctx.url, owner, "/hr/payroll/calculate", json({ period: PERIOD }))).status, 200);
    const again = await api(ctx.url, owner, "/hr/payroll/close", json({ period: PERIOD }));
    assert.equal(again.body.revision, 2);
    assert.equal((await ownerQuery(T(), `select count(*)::int as n from hr_payroll_expenses where voided_at is null`))[0].n, 1);
    assert.equal((await api(ctx.url, ownerB, `/hr/payroll?period=${PERIOD}`)).body.payroll, null);
  });
});
