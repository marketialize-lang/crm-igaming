/** Relatorio HTML autocontido (sem CDN, sem script, sem fonte externa): imprime bem em PDF. */
import type { Diagnosis } from "./analysis.js";
import { tr, type Lang } from "./i18n.js";

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function renderReport(d: Diagnosis, lang: Lang, now: Date = new Date()): string {
  const t = (k: string, a?: Record<string, string | number>) => tr(lang, k, a);
  const cur = d.meta.currency;
  const money = (x: number) => {
    try { return new Intl.NumberFormat(lang, { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(x); }
    catch { return `${new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }).format(x)} ${cur}`; }
  };
  const num = (x: number | null, frac = 1) => (x === null ? t("na") : new Intl.NumberFormat(lang, { maximumFractionDigits: frac }).format(x));
  const table = (head: string[], body: (string | number)[][]) =>
    `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="r"' : ""}>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const nonEmpty = <T,>(a: T[]) => a.length > 0;

  const r = d.revenueAtRisk, b = d.bonus, l = d.losers, ro = d.royalty, q = d.liquidity, p = d.pilot;
  const flagText = (f: string) => {
    const [code, m = ""] = f.split(":");
    return t(`f_${code}`, { m });
  };
  const royalty10 = ro?.scenarios.find((s) => s.pct === 10)?.saving30d ?? null;
  const rows = {
    risk: r.top.map((x) => [x.id, money(x.ticket), num(x.intervalDays), num(x.daysSince), money(x.atRisk30d), x.whale ? t("yes") : t("no")]),
    bonus: [
      [t("c_igual"), b.depositariaIgual.count, money(b.depositariaIgual.amount), `${b.depositariaIgual.pct}%`],
      [t("c_sem", { days: 7 }), b.semRetorno.count, money(b.semRetorno.amount), `${b.semRetorno.pct}%`],
      [t("c_fora"), b.foraDoRitmo.count, money(b.foraDoRitmo.amount), `${b.foraDoRitmo.pct}%`],
      [t("c_semhist"), b.semHistorico.count, money(b.semHistorico.amount), `${b.semHistorico.pct}%`],
    ],
  };

  const kpis: [string, string, string][] = [
    [t("kpi_risk"), money(r.depositsAtRisk30d), r.ggrAtRisk30d === null ? "" : `GGR ≈ ${money(r.ggrAtRisk30d)}`],
    [t("kpi_bonus"), b.hasData ? money(b.amount30dIndicio) : t("na"), b.hasData ? `${b.depositariaIgual.pct}%` : ""],
    [t("kpi_losers"), l ? money(l.totalLoss) : t("na"), l ? `${l.count} / ${l.playersAnalyzed}` : ""],
    [t("kpi_royalty"), royalty10 === null ? t("na") : money(royalty10), ro ? money(ro.total30d) : ""],
    [t("kpi_liq"), String(q.flags.length), ""],
  ];

  const notes = d.meta.notes.map((n) => t(`note_${n}`)).join("; ");
  const css = `
  :root{color-scheme:light;--ink:#14213d;--muted:#5b6478;--line:#e3e7ef;--gold:#b8860b;--red:#b3261e;--bg:#f6f7fb}
  *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.55 system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
  main{max-width:960px;margin:0 auto;padding:32px 20px 48px}h1{font-size:28px;margin:0 0 4px}h2{font-size:18px;margin:32px 0 8px;border-bottom:2px solid var(--gold);padding-bottom:4px}
  .sub{color:var(--muted);margin:0 0 12px}.priv{background:#fff;border:1px solid var(--line);border-left:4px solid var(--gold);padding:10px 12px;border-radius:6px;margin:12px 0}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:16px 0}.kpi{background:#fff;border:1px solid var(--line);border-radius:8px;padding:12px}
  .kpi b{display:block;font-size:20px}.kpi span{color:var(--muted);font-size:12px}.kpi small{display:block;color:var(--muted)}
  table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);margin:8px 0;font-size:13px}th,td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:left}
  th{background:#eef1f8;font-weight:600}td.r{text-align:right;font-variant-numeric:tabular-nums}.warn{background:#fff4f3;border:1px solid #f1c9c5;border-left:4px solid var(--red);padding:10px 12px;border-radius:6px;margin:8px 0}
  ul{padding-left:20px}footer{margin-top:32px;color:var(--muted);font-size:12px}
  @media print{body{background:#fff}main{padding:0}h2{break-after:avoid}table,.kpi,.warn{break-inside:avoid}}`;

  const html = `<!doctype html>
<html lang="${esc(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(t("title"))}</title><style>${css}</style></head><body><main>
<h1>${esc(t("title"))}</h1><p class="sub">${esc(t("subtitle"))}</p>
<p class="sub">${esc(t("period", { from: d.meta.from, to: d.meta.to, days: d.meta.days, currency: cur, source: t(d.meta.source === "banco" ? "src_banco" : "src_arquivos") }))}</p>
<div class="priv">${esc(t("privacy"))}</div>
<div class="kpis">${kpis.map(([k, v, s]) => `<div class="kpi"><span>${esc(k)}</span><b>${esc(v)}</b>${s ? `<small>${esc(s)}</small>` : ""}</div>`).join("")}</div>

<h2>${esc(t("h_risk"))}</h2><p>${esc(t("risk_intro"))}</p>
<p>${esc(t("risk_sum", { players: r.players, amount: money(r.depositsAtRisk30d), ggr: r.ggrAtRisk30d === null ? "" : t("risk_ggr", { x: money(r.ggrAtRisk30d) }), wcount: r.whales.count, wamount: money(r.whales.atRisk30d), lost: r.alreadyLost, lostamount: money(r.lostDeposits30d) }))}</p>
${nonEmpty(r.top) ? table([t("th_player"), t("th_ticket"), t("th_interval"), t("th_since"), t("th_risk"), t("th_whale")], rows.risk) : ""}

<h2>${esc(t("h_bonus"))}</h2><div class="warn">${esc(t("bonus_warn"))}</div>
${b.hasData ? `<p>${esc(t("bonus_sum", { total: money(b.total), count: b.count, pct: b.depositariaIgual.pct, amount: money(b.depositariaIgual.amount) }))}</p>
${table([t("th_class"), t("th_count"), t("th_amount"), t("th_pct")], rows.bonus)}
${nonEmpty(b.byCampaign) ? table([t("th_campaign"), t("th_total"), t("th_same"), t("th_pct")], b.byCampaign.map((c) => [c.key, money(c.amount), money(c.depositariaIgualAmount), `${c.pct}%`])) : ""}` : `<p>${esc(t("bonus_none"))}</p>`}

<h2>${esc(t("h_losers"))}</h2>
${l ? `<p>${esc(t("losers_sum", { count: l.count, n: l.playersAnalyzed, pct: l.pctOfPlayers, loss: money(l.totalLoss), bonus: money(l.bonusToLosers), exceeded: l.bonusExceededGgr }))}</p>
${nonEmpty(l.top) ? table([t("th_player"), t("th_net"), t("th_ggr"), t("th_bonusc"), t("th_royaltyc")], l.top.map((x) => [x.id, money(x.net), money(x.ggr), money(x.bonus), money(x.royalty)])) : ""}` : `<p>${esc(t("losers_none"))}</p>`}

<h2>${esc(t("h_royalty"))}</h2>
${ro ? `<p>${esc(t("royalty_sum", { total: money(ro.total), total30: money(ro.total30d), nc: money(ro.nonCreator) }))}</p>${ro.hasCreator ? "" : `<p>${esc(t("royalty_nocreator"))}</p>`}
${table([t("th_provider"), t("th_royalty_pct"), "GGR", t("th_royalty")], ro.byProvider.map((x) => [x.creator ? `${x.provider} (${t("creator_tag")})` : x.provider, `${x.pct}%`, money(x.ggr), money(x.royalty)]))}
${table([t("th_scenario"), t("th_saving"), t("th_saving30")], ro.scenarios.map((s) => [`${s.pct}%`, money(s.saving), money(s.saving30d)]))}` : `<p>${esc(t("royalty_none"))}</p>`}

<h2>${esc(t("h_liq"))}</h2>
<p>${esc(t("liq_sum", { avg: money(q.avgDaily), p90: money(q.p90Daily), ratio: num(q.peakRatio), pcount: q.pending.count, pamount: money(q.pending.amount), oldest: num(q.pending.oldestHours), median: num(q.payTime.medianHours), p90h: num(q.payTime.p90Hours), late: num(q.payTime.lateShare), sla: q.payTime.slaHours }))}</p>
${nonEmpty(q.byMethod) ? table([t("th_method"), t("th_share"), t("th_avg"), t("th_p90"), t("th_balance"), t("th_cover"), t("th_riskc")], q.byMethod.map((m) => [m.method, `${m.share}%`, money(m.avgDaily), money(m.p90Daily), m.balance === null ? t("na") : money(m.balance), m.coverDaysAvg === null ? t("na") : `${m.coverDaysAvg} / ${m.coverDaysP90 ?? "-"}`, t(`r_${m.risk}`)])) : ""}
${q.flags.length ? `<ul>${q.flags.map((f) => `<li>${esc(flagText(f))}</li>`).join("")}</ul>` : `<p>${esc(t("liq_ok"))}</p>`}

<h2>${esc(t("h_pilot"))}</h2><p>${esc(t("pilot_intro"))}</p>
<ul>
<li>${esc(t("pilot_1", { days: p.days, window: p.windowDays }))}</li>
<li>${esc(t("pilot_2", { holdout: p.holdoutPct }))}</li>
<li>${esc(t("pilot_3", { risk: p.targets.atRiskPlayers, bonus: money(p.targets.bonusIndicioAmount30d), roy: p.targets.royaltySaving30d ? t("pilot_roy", { x: money(p.targets.royaltySaving30d) }) : "" }))}</li>
<li>${esc(t("pilot_4", { low: money(p.expected.low), high: money(p.expected.high), mid: money(p.expected.mid) }))}</li>
<li>${esc(t("pilot_5", { criterion: t("criterion") }))}</li>
<li>${esc(t("pilot_6", { fee: p.feePct, feeamount: money(p.feeAtMid), license: p.licenseCostMonth ? t("pilot_license", { x: money(p.licenseCostMonth) }) : "" }))}</li>
<li>${esc(t("pilot_7"))}</li>
</ul>

<h2>${esc(t("h_method"))}</h2><ul><li>${esc(t("m_1"))}</li><li>${esc(t("m_2"))}</li>${notes ? `<li>${esc(t("m_3", { notes }))}</li>` : ""}</ul>
<footer>${esc(t("footer", { date: now.toISOString().slice(0, 10) }))}</footer>
</main></body></html>`;
  return html;
}
