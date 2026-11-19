/**
 * Roda os casos de aceite do A2 (scripts/qa/aceite/casos.mjs) contra o motor. Cada caso e uma linha do tempo de eventos
 * do contrato v1 + acoes de CRM NA ORDEM em que chegam; este adaptador transforma isso nos fatos que o motor recebe
 * (o mesmo papel que a API tera, lendo do banco). Os valores esperados sao os da spec, copiados a mao pelo A2.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Dec } from "../decimal.js";
import { fxTable, type FxRate } from "../fx.js";
import { computeTreePeriod, type PeriodResult, type TreeNode } from "../statement.js";
import { attributeDeposit, computeTeamCommission, type AttributedDeposit, type Contact, type Eligibility, type PortfolioAssignment } from "../team.js";
import { addDays, lastDayOfPeriod, ms } from "../time.js";
import { EMPTY_STATE, type CarryState, type CpaPlayer, type DealVersion, type MoneyFact } from "../types.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const casosUrl = new URL("../../../../scripts/qa/aceite/casos.mjs", import.meta.url);
const haveCasos = existsSync(fileURLToPath(casosUrl));
const toIso = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s);

function itemTime(it: Any): string | undefined {
  if (it.evento) return it.evento.occurred_at;
  const a = it.acao;
  return a.em ?? a.at ?? a.pagoEm ?? a.data;
}

function dealFromCase(a: Any): DealVersion {
  const d: DealVersion = { desde: a.desde, moeda: a.moeda };
  if (a.revshare) d.revshare = { pct: a.revshare.pct ?? undefined, faixas: a.revshare.faixas, carry: a.revshare.carry, taxaAdminPct: a.revshare.taxaAdminPct ?? 0, impostoPct: a.revshare.impostoPct ?? 0 };
  if (a.cpa)
    d.cpa = { valor: a.cpa.valor, minDepositosValor: a.cpa.minDepositos, minDepositosQtd: a.cpa.minQtd, minApostaValida: a.cpa.minApostaValida, janelaQualificacaoDias: a.cpa.janelaQualificacaoDias, carenciaDias: a.cpa.carenciaDias, janelaEstornoDias: a.cpa.janelaEstornoDias };
  if (a.minimo !== undefined) d.minimo = a.minimo;
  if (a.overridePct !== undefined) d.overridePct = a.overridePct;
  return d;
}

function runComissao(caso: Any): Map<string, Map<string, PeriodResult>> {
  const tz = caso.casa.fuso;
  const refOf = new Map<string, string>(); // player -> ref
  const money = new Map<string, MoneyFact[]>(); // ref -> fatos
  const players = new Map<string, CpaPlayer>();
  const devices = new Map<string, { player: string; at: string }[]>();
  const txPlayer = new Map<string, string>();
  const rates: FxRate[] = [];
  const pagamentos: { ref: string; playerId: string; pagoEm: string }[] = [];
  const fechamentos = new Map<string, string>();
  let clock = -Infinity;
  const pl = (id: string) => {
    let p = players.get(id);
    if (!p) players.set(id, (p = { playerId: id, deposits: [], stakes: [], chargebacks: [] }));
    return p;
  };
  const pushMoney = (player: string, f: MoneyFact) => {
    const ref = refOf.get(player);
    if (!ref) return;
    const arr = money.get(ref) ?? [];
    arr.push(f);
    money.set(ref, arr);
  };
  const seeDevice = (player: string, device: string | undefined, at: string) => {
    if (!device) return;
    const list = devices.get(device) ?? [];
    if (!list.some((x) => x.player === player)) list.push({ player, at });
    devices.set(device, list);
  };

  for (const it of caso.linhaDoTempo) {
    const t = itemTime(it);
    if (t) clock = Math.max(clock, ms(toIso(t)));
    const arrivedAt = new Date(clock).toISOString();
    if (it.evento) {
      const e = it.evento;
      switch (e.type) {
        case "cadastro":
          if (e.ref_id) refOf.set(e.player_id, e.ref_id);
          pl(e.player_id);
          seeDevice(e.player_id, e.device_id, e.occurred_at);
          break;
        case "login":
          seeDevice(e.player_id, e.device_id, e.occurred_at);
          break;
        case "deposito":
          txPlayer.set(e.transaction_id, e.player_id);
          pl(e.player_id).deposits.push({ at: e.occurred_at, amount: e.amount, currency: e.currency, arrivedAt });
          break;
        case "resumo_apostas":
          pushMoney(e.player_id, { kind: "ggr", playerId: e.player_id, day: e.date, amount: Dec.of(e.stake).sub(e.payout), currency: e.currency, arrivedAt });
          pl(e.player_id).stakes.push({ day: e.date, amount: e.valid_stake ?? e.stake, currency: e.currency, arrivedAt });
          break;
        case "bonus_concedido":
          pushMoney(e.player_id, { kind: "bonus_concedido", playerId: e.player_id, day: e.occurred_at, amount: e.amount, currency: e.currency, arrivedAt });
          break;
        case "chargeback":
          pushMoney(e.player_id, { kind: "chargeback", playerId: e.player_id, day: e.occurred_at, amount: e.amount, currency: e.currency, arrivedAt });
          pl(e.player_id).chargebacks.push({ at: e.occurred_at, arrivedAt });
          break;
      }
    } else {
      const a = it.acao;
      switch (a.tipo) {
        case "decisao_fraude": {
          const p = pl(a.player);
          if (p.fraude) Object.assign(p.fraude, { decisao: a.decisao, decididoEm: toIso(a.em) });
          break;
        }
        case "fechar_periodo":
          fechamentos.set(a.periodo, a.em);
          break;
        case "pagar_linha_cpa":
          pagamentos.push({ ref: a.ref, playerId: a.player, pagoEm: toIso(a.pagoEm) });
          break;
        case "cambio":
          rates.push({ day: a.data, base: "USD", quote: a.moeda, rate: a.porUSD });
          break;
        default:
          throw new Error(`acao desconhecida no caso ${caso.id}: ${a.tipo}`);
      }
    }
    // sinal de fraude 5.3: mesmo device_id em outro jogador (abre "em revisao")
    for (const list of devices.values()) {
      if (list.length < 2) continue;
      const abertoEm = list.map((x) => x.at).sort().at(-1)!;
      for (const x of list) {
        const p = pl(x.player);
        if (!p.fraude) p.fraude = { abertoEm };
      }
    }
  }

  const fx = fxTable(rates);
  const periods: string[] = caso.periodos;
  const closeOf = (p: string) => fechamentos.get(p) ?? `${addDays(lastDayOfPeriod(p), 5)}T00:00:00Z`;
  const state = new Map<string, CarryState>(caso.influenciadores.map((i: Any) => [i.ref, EMPTY_STATE]));
  const out = new Map<string, Map<string, PeriodResult>>(caso.influenciadores.map((i: Any) => [i.ref, new Map()]));
  const closings: { periodo: string; fechadoEm: string }[] = [];
  for (const p of periods) {
    const asOf = closeOf(p);
    const nodes: TreeNode[] = caso.influenciadores.map((inf: Any) => ({
      paiId: inf.pai,
      nome: inf.nome,
      input: {
        influencerId: inf.ref,
        periodo: p,
        tz,
        asOf,
        deals: inf.acordos.map(dealFromCase),
        fx,
        prev: state.get(inf.ref)!,
        closings: [...closings],
        money: money.get(inf.ref) ?? [],
        players: [...players.values()].filter((x) => refOf.get(x.playerId) === inf.ref),
        pagamentosCpa: pagamentos.filter((x) => x.ref === inf.ref),
      },
    }));
    for (const [ref, r] of computeTreePeriod(nodes)) {
      out.get(ref)!.set(p, r);
      state.set(ref, r.next);
    }
    closings.push({ periodo: p, fechadoEm: asOf });
  }
  return out;
}

const SUMMARY_KEYS: Record<string, string> = {
  ggr: "ggr", bonus: "bonus", chargebacks: "chargebacks", taxaAdmin: "taxaAdmin", imposto: "imposto", ngr: "ngr",
  carryAnterior: "carryAnterior", base: "base", carryNovo: "carryNovo", revshare: "revshare", cpa: "cpa", estornos: "estornos",
  complemento: "complemento", override: "override", ajustes: "ajustesNgr", total: "total",
};

function checkComissao(caso: Any) {
  const res = runComissao(caso);
  for (const [ref, porPeriodo] of Object.entries<Any>(caso.esperado)) {
    for (const [periodo, exp] of Object.entries<Any>(porPeriodo)) {
      const r = res.get(ref)?.get(periodo);
      assert.ok(r, `${caso.id}: sem extrato para ${ref} ${periodo}`);
      const s = r.statement;
      for (const [k, v] of Object.entries<Any>(exp)) {
        const where = `${caso.id} ${ref} ${periodo} ${k}`;
        if (k === "fechado") assert.equal(v, true, where);
        else if (k === "ajustesRef") assert.deepEqual(s.ajustesRef, v, where);
        else if (k === "linhasCpa") {
          for (const [player, e] of Object.entries<Any>(v)) {
            const line = s.cpa.find((x) => x.playerId === player);
            assert.ok(line, `${where}: sem linha de CPA para ${player}`);
            for (const [kk, vv] of Object.entries<Any>(e)) assert.equal((line as Any)[kk], vv, `${where} ${player}.${kk}`);
          }
        } else {
          const key = SUMMARY_KEYS[k];
          assert.ok(key, `${where}: chave esperada desconhecida`);
          const got = (s.resumo as Any)[key];
          assert.ok(Dec.of(got).round(2).eq(Dec.of(String(v)).round(2)), `${where}: esperado ${v}, veio ${got}`);
        }
      }
    }
  }
}

function checkTicheng(caso: Any) {
  const contacts: Contact[] = [];
  const portfolio: PortfolioAssignment[] = [];
  const elig = new Map<string, Eligibility>();
  const firstDep = new Set<string>();
  const results: AttributedDeposit[] = [];
  const owner = (player: string) => [...portfolio].filter((x) => x.playerId === player).sort((a, b) => ms(a.at) - ms(b.at)).at(-1)?.agentId;
  for (const it of caso.linhaDoTempo) {
    if (it.evento) {
      const e = it.evento;
      if (e.type !== "deposito") continue;
      const isFtd = !firstDep.has(e.player_id);
      firstDep.add(e.player_id);
      const dep = { transactionId: e.transaction_id, playerId: e.player_id, at: e.occurred_at, isFtd, amount: e.amount, currency: e.currency };
      results.push({ ...dep, attribution: attributeDeposit(dep, { contacts, portfolio, eligibility: elig.get(e.player_id), config: { janelaHoras: caso.config.janelaHoras, ultimoContatoVence: caso.config.ultimoContatoVence } }) });
    } else {
      const a = it.acao;
      switch (a.tipo) {
        case "contato":
          contacts.push({ agentId: a.atendente, playerId: a.player, at: a.at, valido: a.valido, canal: a.canal });
          break;
        case "dono_carteira":
          portfolio.push({ playerId: a.player, agentId: a.atendente, at: a.at });
          break;
        case "transferir_carteira":
          for (const p of new Set(portfolio.map((x) => x.playerId))) if (owner(p) === a.de) portfolio.push({ playerId: p, agentId: a.para, at: a.at });
          break;
        case "risco_dano": {
          const el = elig.get(a.player) ?? {};
          (el.riscoDano ??= []).push({ at: a.at, value: a.nivel });
          elig.set(a.player, el);
          break;
        }
        default:
          throw new Error(`acao desconhecida no caso ${caso.id}: ${a.tipo}`);
      }
    }
  }
  for (const [tx, exp] of Object.entries<Any>(caso.esperado.atribuicoes ?? {})) {
    const r = results.find((x) => x.transactionId === tx);
    assert.ok(r, `${caso.id}: deposito ${tx} nao encontrado`);
    const got = r.attribution.resultado === "atendente" ? r.attribution.agentId : r.attribution.resultado;
    assert.equal(got, exp, `${caso.id} ${tx}`);
  }
  for (const [periodo, porAgente] of Object.entries<Any>(caso.esperado.ticheng ?? {})) {
    assert.equal(caso.config.base, "depositos_atribuidos");
    const out = computeTeamCommission({ periodo, tz: "UTC", moeda: "USD", fx: fxTable([]), regra: { tipo: "pct_depositos", pct: String(caso.config.pct) }, deposits: results });
    for (const [agent, e] of Object.entries<Any>(porAgente)) {
      const a = out.find((x) => x.agentId === agent);
      assert.ok(a, `${caso.id}: sem 提成 para ${agent}`);
      assert.ok(Dec.of(a.base).eq(String(e.base)), `${caso.id} ${agent} base`);
      assert.ok(Dec.of(a.valor).eq(String(e.valor)), `${caso.id} ${agent} valor`);
    }
  }
}

test("casos de aceite do A2 (scripts/qa/aceite/casos.mjs)", async (t) => {
  if (!haveCasos) return t.skip("scripts/qa/aceite/casos.mjs nao encontrado");
  const mod: Any = await import(casosUrl.href);
  const casos: Any[] = mod.todosOsCasos;
  assert.ok(casos.length >= 15, `poucos casos: ${casos.length}`);
  for (const caso of casos) {
    await t.test(`${caso.id} — ${caso.titulo}`, () => (caso.tipo === "comissao" ? checkComissao(caso) : checkTicheng(caso)));
  }
});
