/**
 * Fase 4 §10 — atribuicao de 提成 por janela de contato e calculo do periodo (casos de aceite da spec).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { noFx, fxTable } from "../fx.js";
import { attributeDeposit, computeTeamCommission, type AttributedDeposit, type Contact, type DepositToAttribute, type PortfolioAssignment } from "../team.js";
import { eqMoney, TZ } from "./helpers.js";

const c = (agentId: string, at: string, over: Partial<Contact> = {}): Contact => ({ agentId, playerId: "X", at, valido: true, ...over });
const d = (transactionId: string, at: string, isFtd = false, amount = "100"): DepositToAttribute => ({ transactionId, playerId: "X", at, isFtd, amount, currency: "USD" });
const cfg = { janelaHoras: 72, ultimoContatoVence: true };

test("Jogador X: contato 10/03 10:00; deposito 12/03 09:00 (47h) => A; 13/03 11:00 (73h) e 14/03 11:00 => organico", () => {
  const ctx = { contacts: [c("A", "2026-03-10T10:00:00Z")], portfolio: [], config: cfg };
  assert.deepEqual(attributeDeposit(d("t1", "2026-03-12T09:00:00Z"), ctx), { transactionId: "t1", resultado: "atendente", agentId: "A", papel: "ultimo_contato", contatoEm: "2026-03-10T10:00:00Z" });
  assert.equal(attributeDeposit(d("t72", "2026-03-13T10:00:00Z"), ctx).resultado, "atendente", "exatamente 72h ainda conta");
  assert.equal(attributeDeposit(d("t2", "2026-03-13T11:00:00Z"), ctx).resultado, "organico");
  assert.equal(attributeDeposit(d("t3", "2026-03-14T11:00:00Z"), ctx).resultado, "organico");
});

test("Jogador Y: contato de A em 10/03 e de B em 11/03, deposito em 12/03 => B (ultimo contato vence)", () => {
  const r = attributeDeposit(d("t", "2026-03-12T10:00:00Z"), { contacts: [c("A", "2026-03-10T10:00:00Z"), c("B", "2026-03-11T10:00:00Z")], portfolio: [{ playerId: "X", agentId: "A", at: "2026-03-01T00:00:00Z" }], config: cfg });
  assert.equal(r.resultado === "atendente" && r.agentId, "B");
  // com "ultimo contato vence" DESLIGADO, deposito seguinte fica com o dono da carteira (manutencao)
  const r2 = attributeDeposit(d("t", "2026-03-12T10:00:00Z"), { contacts: [c("A", "2026-03-10T10:00:00Z"), c("B", "2026-03-11T10:00:00Z")], portfolio: [{ playerId: "X", agentId: "A", at: "2026-03-01T00:00:00Z" }], config: { ultimoContatoVence: false } });
  assert.deepEqual(r2.resultado === "atendente" && [r2.agentId, r2.papel], ["A", "manutencao"]);
  // FTD vai sempre para quem converteu (ultimo contato), mesmo com carteira
  const r3 = attributeDeposit(d("ftd", "2026-03-12T10:00:00Z", true), { contacts: [c("B", "2026-03-11T10:00:00Z")], portfolio: [{ playerId: "X", agentId: "A", at: "2026-03-01T00:00:00Z" }], config: { ultimoContatoVence: false } });
  assert.deepEqual(r3.resultado === "atendente" && [r3.agentId, r3.papel], ["B", "conversao"]);
});

test("Jogador Z com risco de dano nivel 3 no deposito => nao elegivel; autoexclusao, cacador de bonus e fraude tambem", () => {
  const base = { contacts: [c("A", "2026-03-10T10:00:00Z")], portfolio: [], config: cfg };
  const dep = d("t", "2026-03-11T10:00:00Z");
  assert.deepEqual(attributeDeposit(dep, { ...base, eligibility: { riscoDano: [{ at: "2026-03-10T12:00:00Z", value: 3 }] } }), { transactionId: "t", resultado: "nao_elegivel", motivo: "risco_dano" });
  assert.equal(attributeDeposit(dep, { ...base, eligibility: { riscoDano: [{ at: "2026-03-10T12:00:00Z", value: 2 }] } }).resultado, "nao_elegivel");
  assert.equal(attributeDeposit(dep, { ...base, eligibility: { riscoDano: [{ at: "2026-03-12T12:00:00Z", value: 3 }] } }).resultado, "atendente", "risco DEPOIS do deposito nao afeta");
  assert.equal(attributeDeposit(dep, { ...base, eligibility: { autoexclusao: [{ at: "2026-03-01T00:00:00Z", value: true }] } }).resultado, "nao_elegivel");
  assert.equal(attributeDeposit(dep, { ...base, eligibility: { cacadorBonus: [{ at: "2026-03-01T00:00:00Z", value: true }] } }).resultado, "nao_elegivel");
  assert.equal(attributeDeposit(dep, { ...base, eligibility: { fraude: [{ at: "2026-03-01T00:00:00Z", value: true }] } }).resultado, "nao_elegivel");
});

test("Mensagem automatica da regua e contato invalido nao geram atribuicao", () => {
  const r = attributeDeposit(d("t", "2026-03-11T10:00:00Z"), { contacts: [c("A", "2026-03-10T10:00:00Z", { automatico: true }), c("B", "2026-03-10T11:00:00Z", { valido: false })], portfolio: [], config: cfg });
  assert.equal(r.resultado, "organico");
});

test("Transferir carteira A -> C: depositos novos vao para C; os antigos continuam de A", () => {
  const portfolio: PortfolioAssignment[] = [{ playerId: "X", agentId: "A", at: "2026-03-01T00:00:00Z" }, { playerId: "X", agentId: "C", at: "2026-03-05T10:00:00Z" }];
  const contacts = [c("A", "2026-03-02T10:00:00Z"), c("A", "2026-03-04T10:00:00Z")];
  const ctx = { contacts, portfolio, config: { ultimoContatoVence: false } };
  const antes = attributeDeposit(d("antes", "2026-03-03T10:00:00Z"), ctx);
  const depois = attributeDeposit(d("depois", "2026-03-06T10:00:00Z"), ctx);
  assert.equal(antes.resultado === "atendente" && antes.agentId, "A");
  assert.equal(depois.resultado === "atendente" && depois.agentId, "C");
});

test("提成 de 2% sobre US$ 10.000 atribuidos => US$ 200,00; liquido, fixo por FTD e escalonado", () => {
  const deps: AttributedDeposit[] = [0, 1, 2, 3].map((i) => {
    const dep = d(`t${i}`, `2026-03-1${i}T10:00:00Z`, i === 0, "2500");
    return { ...dep, attribution: { transactionId: dep.transactionId, resultado: "atendente", agentId: "A", papel: "manutencao", contatoEm: dep.at } };
  });
  deps.push({ ...d("org", "2026-03-20T10:00:00Z", false, "9999"), attribution: { transactionId: "org", resultado: "organico" } });
  const base = { periodo: "2026-03", tz: TZ, moeda: "USD", fx: noFx, deposits: deps };
  const [a] = computeTeamCommission({ ...base, regra: { tipo: "pct_depositos", pct: "0.02" } });
  eqMoney(a!.base, 10000);
  eqMoney(a!.valor, "200.00");
  const [l] = computeTeamCommission({ ...base, regra: { tipo: "pct_liquido", pct: "0.02" }, withdrawals: [{ playerId: "X", at: "2026-03-25T00:00:00Z", amount: "4000", currency: "USD" }] });
  eqMoney(l!.base, 6000);
  eqMoney(l!.valor, 120);
  eqMoney(computeTeamCommission({ ...base, regra: { tipo: "fixo_ftd", valor: 15 } })[0]!.valor, 15);
  const faixas = [{ ate: 5000, pct: "0.01" }, { ate: null, pct: "0.03" }];
  eqMoney(computeTeamCommission({ ...base, regra: { tipo: "escalonado", faixas } })[0]!.valor, 300);
  eqMoney(computeTeamCommission({ ...base, regra: { tipo: "escalonado", faixas, modo: "marginal" } })[0]!.valor, 200);
});

test("提成: deposito atrasado de periodo fechado entra no periodo seguinte; cambio do dia do deposito", () => {
  const fx = fxTable([{ day: "2026-03-30", base: "USD", quote: "BRL", rate: "5" }]);
  const dep: AttributedDeposit = { transactionId: "t", playerId: "X", at: "2026-03-30T10:00:00Z", arrivedAt: "2026-04-07T00:00:00Z", isFtd: false, amount: "500", currency: "BRL", attribution: { transactionId: "t", resultado: "atendente", agentId: "A", papel: "manutencao", contatoEm: "2026-03-29T10:00:00Z" } };
  const closings = [{ periodo: "2026-03", fechadoEm: "2026-04-05T00:00:00Z" }];
  assert.equal(computeTeamCommission({ periodo: "2026-03", tz: TZ, moeda: "USD", fx, regra: { tipo: "pct_depositos", pct: "0.1" }, deposits: [dep], closings }).length, 0);
  const [a] = computeTeamCommission({ periodo: "2026-04", tz: TZ, moeda: "USD", fx, regra: { tipo: "pct_depositos", pct: "0.1" }, deposits: [dep], closings });
  eqMoney(a!.base, 100);
  eqMoney(a!.valor, 10);
  assert.deepEqual(a!.ajustesRef, ["2026-03"]);
});
