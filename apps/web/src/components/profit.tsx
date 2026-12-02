"use client";
/** Motor 1 — Lucro real: pagina (cards, cascata, cenarios, paises/casas, quem da prejuizo, jogos) e Configuracoes > Custos. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { profitApi, fractionToPercent, percentToFraction, type CostTables, type ProfitScenario, type WaterfallStage } from "@/lib/data";
import { Empty, Skeleton } from "./ui";
import { Pill, QueryError, Stat } from "./p2";
import { useErrText, useFmt, useHas } from "./money-common";
import { usePlayerDrawer } from "./shell";
import { cn } from "@/lib/cn";

const TT = { contentStyle: { background: "#17171b", border: "1px solid #2a2a31", borderRadius: 12, fontSize: 12 } };
const num = (v: string | number) => Number(v);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
/** Periodo: ultimos n dias terminando ontem (o ledger fecha o dia D-1). */
function period(n: number) {
  const to = new Date(Date.now() - 86_400_000);
  return { from: ymd(new Date(to.getTime() - (n - 1) * 86_400_000)), to: ymd(to) };
}
function Th({ children, right }: { children?: ReactNode; right?: boolean }) {
  return <th className={cn("px-3 py-3 font-medium", right ? "text-right" : "text-left")}>{children}</th>;
}
function Table({ head, children, min = 640, tour }: { head: ReactNode; children: ReactNode; min?: number; tour?: string }) {
  return (
    <div className="card overflow-x-auto" data-tour={tour}>
      <table className="w-full text-sm" style={{ minWidth: min }}>
        <thead><tr className="border-b border-line/60 text-[11px] uppercase tracking-wide text-muted">{head}</tr></thead>
        <tbody className="[&>tr]:border-b [&>tr]:border-line/40">{children}</tbody>
      </table>
    </div>
  );
}
const Td = ({ children, right, className }: { children?: ReactNode; right?: boolean; className?: string }) => <td className={cn("px-3 py-2.5", right && "text-right", className)}>{children}</td>;
const tone = (v: string) => (num(v) < 0 ? "text-red-300" : "text-emerald-300");

// ------------------------------------------------------------------ pagina
export function ProfitView({ brandId }: { brandId?: string }) {
  const t = useTranslations("profit");
  const fmt = useFmt();
  const has = useHas();
  const err = useErrText();
  const qc = useQueryClient();
  const { openPlayer } = usePlayerDrawer();
  const [days, setDays] = useState(30);
  const [country, setCountry] = useState("");
  const [countries, setCountries] = useState<string[]>([]);
  const [royalty, setRoyalty] = useState(true); // "com royalty" / "sem royalty"
  const [pct, setPct] = useState(0);
  const [pctQ, setPctQ] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [detailStage, setDetailStage] = useState<WaterfallStage | null>(null);
  useEffect(() => {
    const id = setTimeout(() => setPctQ(pct), 250);
    return () => clearTimeout(id);
  }, [pct]);

  const { from, to } = useMemo(() => period(days), [days]);
  const scenario: ProfitScenario = !royalty ? "sem_royalty" : pctQ > 0 ? "migracao_originais" : "atual";
  const f = { brandId, country: country || undefined, from, to };
  const sum = useQuery({ queryKey: ["profit-sum", f, scenario, pctQ], queryFn: () => profitApi.summary({ ...f, scenario, pct: pctQ }), placeholderData: (p) => p });
  // o ganho do controle deslizante sempre vem do cenario de migracao, mesmo com o painel em "sem royalty"
  const mig = useQuery({ queryKey: ["profit-sum", f, "migracao_originais", pctQ, "slider"], queryFn: () => profitApi.summary({ ...f, scenario: "migracao_originais", pct: pctQ }), enabled: pctQ > 0, placeholderData: (p) => p });
  const losers = useQuery({ queryKey: ["profit-losers", f], queryFn: () => profitApi.players({ ...f, order: "worst", lossOnly: true, pageSize: 20 }) });
  const best = useQuery({ queryKey: ["profit-best", f], queryFn: () => profitApi.players({ ...f, order: "best", pageSize: 5 }) });
  const games = useQuery({ queryKey: ["profit-games", f], queryFn: () => profitApi.games(f) });
  const detail = useQuery({ queryKey: ["profit-waterfall-entries", f, detailStage], queryFn: () => profitApi.waterfallEntries({ ...f, stage: detailStage! }), enabled: !!detailStage });

  useEffect(() => {
    if (!sum.data) return;
    setCountries((cur) => [...new Set([...cur, ...sum.data.byCountry.map((c) => c.country).filter(Boolean)])].sort());
  }, [sum.data]);

  const refreshAll = () => qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("profit-") });
  const recalc = useMutation({
    mutationFn: () => profitApi.recalc({ brandId, ...period(90) }),
    onSuccess: (r) => {
      setNotice(r.mode === "queued" ? t("recalcQueued") : t("recalcDone"));
      refreshAll();
      if (r.mode === "queued") setTimeout(refreshAll, 6000);
    },
    onError: (e) => setNotice(err(e)),
  });
  const tag = useMutation({
    mutationFn: (ids: string[]) => profitApi.tag(ids),
    onSuccess: (r) => {
      setNotice(t("tagged", { n: r.tagged }));
      setPicked([]);
      refreshAll();
    },
    onError: (e) => setNotice(err(e)),
  });

  const d = sum.data;
  const empty = d && num(d.totals.stake) === 0 && num(d.totals.ggr) === 0;
  // grafico cascata: barra flutuante [de, ate] por etapa
  const wf = useMemo(() => {
    if (!d) return [];
    let run = 0;
    return d.cascade.map((c) => {
      const v = num(c.value);
      const total = c.key === "ggr" || c.key === "ngr" || c.key === "net";
      const a = total ? 0 : run, b = total ? v : run + v;
      if (!total || c.key === "ggr") run = total ? v : b;
      return { key: c.key, name: t(`step.${c.key}`), range: [Math.min(a, b), Math.max(a, b)], value: v, fill: total ? (v >= 0 ? "#34d399" : "#f87171") : "#FF6A00" };
    });
  }, [d, t]);
  const gainMonth = mig.data ? mig.data.gainPerMonth : "0.00";
  const canTag = has("profit.manage") && has("players.write");
  const exportCsv = () => {
    if (!d) return;
    const csv = [[t("export.stage"), t("export.amount")], ...d.cascade.map((x) => [t(`step.${x.key}`), x.value])]
      .map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" })); a.download = `ggr-lucro-${d.from}-${d.to}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap justify-end gap-2">
        <button className="btn-ghost" disabled={!d} onClick={exportCsv}>{t("export.csv")}</button>
        <button className="btn-ghost" disabled={!d} onClick={() => window.print()}>{t("export.pdf")}</button>
      </div>
      <div className="flex flex-wrap items-center gap-2" data-tour="profit-filters">
        <select className="input w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label={t("period")}>
          {[7, 30, 90].map((n) => <option key={n} value={n}>{t("lastDays", { n })}</option>)}
        </select>
        <select className="input w-auto" value={country} onChange={(e) => setCountry(e.target.value)} aria-label={t("country")}>
          <option value="">{t("allCountries")}</option>
          {countries.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <div className="inline-flex rounded-xl border border-line bg-panel p-0.5" role="group" data-tour="profit-toggle">
          {[true, false].map((on) => (
            <button key={String(on)} aria-pressed={royalty === on} onClick={() => setRoyalty(on)} className={cn("rounded-lg px-3 py-1.5 text-sm", royalty === on ? "bg-white text-black" : "text-muted hover:text-white")}>
              {on ? t("withRoyalty") : t("withoutRoyalty")}
            </button>
          ))}
        </div>
        {has("profit.manage") && (
          <button className="btn-ghost ml-auto" data-tour="profit-recalc" disabled={recalc.isPending} onClick={() => recalc.mutate()}>{recalc.isPending ? t("recalculating") : t("recalc")}</button>
        )}
      </div>
      {notice && <div className="rounded-xl border border-line bg-panel px-4 py-2 text-sm text-muted" role="status">{notice}</div>}

      {sum.isLoading ? <Skeleton className="h-60" /> : sum.error ? <QueryError error={sum.error} /> : d && (
        <>
          {empty && <Empty>{t("empty")}</Empty>}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-tour="profit-cards">
            <Stat label={t("card.ggr")} value={fmt.money(d.totals.ggr, true)} sub={t("card.stake", { v: fmt.money(d.totals.stake, true) })} />
            <Stat label={t("card.royalty")} value={fmt.money(d.totals.royaltyCost, true)} sub={!royalty ? t("card.royaltyOff") : pctQ > 0 ? t("card.royaltyMoved", { n: pctQ }) : t("card.royaltyHint")} />
            <Stat label={t("card.tax")} value={fmt.money(num(d.totals.tax), true)} sub={num(d.totals.taxMinimumTopup) > 0 ? t("card.taxMin", { v: fmt.money(d.totals.taxMinimumTopup, true) }) : t("card.taxHint")} />
            <Stat accent label={t("card.net")} value={<span className={tone(d.totals.netProfit)}>{fmt.money(d.totals.netProfit, true)}</span>} sub={num(d.totals.ggr) !== 0 ? t("card.margin", { p: Math.round((num(d.totals.netProfit) / num(d.totals.ggr)) * 100) }) : undefined} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Stat label={t("card.bonus")} value={fmt.money(d.totals.bonusCost, true)} />
            <Stat label={t("card.payment")} value={fmt.money(d.totals.paymentFees, true)} />
            <Stat label={t("card.commissions")} value={fmt.money(d.totals.commissions, true)} />
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="card p-4"><h3 className="mb-2 font-display text-lg">{t("comparison.title")}</h3>
              {d.comparison ? <><p className="text-sm">{t("comparison.previous")}: {d.comparison.from} – {d.comparison.to}</p><p className="text-sm">{t("comparison.net")}: {fmt.money(d.comparison.totals.netProfit)} · {t("comparison.target")}: {d.targetNetProfit === null ? "—" : fmt.money(d.targetNetProfit)}</p></> : <p className="text-xs text-muted">{t("comparison.none")}</p>}
            </div>
            <div className="card p-4"><h3 className="mb-2 font-display text-lg">{t("alerts.title")}</h3>
              {d.costAlerts.length ? <ul className="space-y-1 text-sm">{d.costAlerts.map((a) => <li key={a.key}>{t(`step.${a.key}`)}: +{a.increasePct}% {t("alerts.ratio")}</li>)}</ul> : <p className="text-xs text-muted">{t("alerts.none")}</p>}
            </div>
          </div>

          <div className="grid gap-5 xl:grid-cols-[1.5fr_1fr]">
            <div className="card p-4" data-tour="profit-waterfall">
              <h3 className="mb-1 font-display text-xl">{t("waterfall")}</h3>
              <p className="mb-2 text-xs text-muted">{t("waterfallHint")}</p>
              <div className="h-72">
                <ResponsiveContainer>
                  <BarChart data={wf}>
                    <CartesianGrid stroke="#2a2a31" strokeDasharray="3 3" />
                    <XAxis dataKey="name" stroke="#8b8b96" fontSize={11} interval={0} />
                    <YAxis stroke="#8b8b96" fontSize={11} tickFormatter={(v) => fmt.money(v, true)} width={70} />
                    <Tooltip {...TT} formatter={(_v, _n, p) => fmt.money((p.payload as { value: number }).value)} />
                    <Bar dataKey="range" radius={[4, 4, 4, 4]}>
                      {wf.map((w) => <Cell key={w.key} fill={w.fill} cursor="pointer" onClick={() => setDetailStage(w.key as WaterfallStage)} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              {detailStage && <div className="mt-3 rounded-xl border border-line p-3 text-sm" role="dialog" aria-label={t(`step.${detailStage}`)}>
                <div className="mb-2 flex items-center justify-between"><strong>{t(`step.${detailStage}`)}</strong><button className="text-accent" onClick={() => setDetailStage(null)}>{t("detail.close")}</button></div>
                {detail.isLoading ? <Skeleton className="h-12" /> : detail.error ? <QueryError error={detail.error} /> : <>
                  <p className="mb-2 text-xs text-muted">{t("detail.query")}: {detail.data?.query}</p>
                  <div className="max-h-48 overflow-auto"><table className="w-full text-xs"><thead><tr className="text-muted"><th className="text-left">{t("detail.date")}</th><th className="text-left">{t("detail.origin")}</th><th className="text-right">{t(`step.${detailStage}`)}</th></tr></thead>
                    <tbody>{detail.data?.items.map((item) => <tr key={item.id} className="border-t border-line/40"><td className="py-1">{item.date}</td><td className="py-1">{item.description || JSON.stringify(item.origin)}</td><td className="py-1 text-right">{fmt.money(item.amount)}</td></tr>)}</tbody>
                  </table></div>
                  {!detail.data?.items.length && <p className="text-xs text-muted">{t("detail.empty")}</p>}
                </>}
              </div>}
            </div>
            <div className="card space-y-3 p-4" data-tour="profit-slider">
              <h3 className="font-display text-xl">{t("migrate.title")}</h3>
              <p className="text-xs text-muted">{d.hasCreatorStudio ? t("migrate.hint") : t("migrate.noCreator")}</p>
              <label className="block text-sm">
                {t("migrate.label", { n: pct })}
                <input type="range" min={0} max={100} step={5} value={pct} onChange={(e) => setPct(Number(e.target.value))} className="mt-2 w-full accent-[#FF6A00]" disabled={!d.hasCreatorStudio} aria-label={t("migrate.title")} />
              </label>
              <div className="rounded-xl border border-accent/30 bg-accent/10 p-3">
                <div className="text-[11px] uppercase tracking-wide text-muted">{t("migrate.gain")}</div>
                <div className="font-display text-3xl text-accent">{pctQ > 0 ? `+${fmt.money(gainMonth)}` : "—"}<span className="ml-1 text-sm text-muted">{t("perMonth")}</span></div>
                <div className="mt-1 text-xs text-muted">{t("migrate.assumption")}</div>
              </div>
            </div>
          </div>

          <div className="grid gap-5 xl:grid-cols-2" data-tour="profit-countries">
            <GroupTable title={t("byCountry")} head={t("country")} rows={d.byCountry.map((r) => ({ key: r.country || "—", label: r.country || t("unknownCountry"), r }))} />
            <GroupTable title={t("byBrand")} head={t("brand")} rows={d.byBrand.map((r) => ({ key: r.brandId, label: r.brandName, r }))} />
          </div>
        </>
      )}

      <section className="space-y-2" data-tour="profit-losers">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="font-display text-xl">{t("losers.title")}</h3>
          <span className="text-xs text-muted">{t("losers.hint")}</span>
          {canTag && (
            <button className="btn-primary ml-auto" data-tour="profit-tag" disabled={!picked.length || tag.isPending} onClick={() => tag.mutate(picked)}>{t("losers.apply", { n: picked.length })}</button>
          )}
        </div>
        {losers.isLoading ? <Skeleton className="h-32" /> : losers.error ? <QueryError error={losers.error} /> : !losers.data?.items.length ? <Empty>{t("losers.none")}</Empty> : (
          <Table min={760} head={<>
            {canTag && <Th><input type="checkbox" aria-label={t("losers.all")} checked={picked.length > 0 && picked.length === losers.data.items.filter((p) => !p.semBonus).length} onChange={(e) => setPicked(e.target.checked ? losers.data!.items.filter((p) => !p.semBonus).map((p) => p.playerId) : [])} /></Th>}
            <Th>{t("player")}</Th><Th>{t("brand")}</Th><Th right>{t("card.ggr")}</Th><Th right>{t("card.royalty")}</Th><Th right>{t("card.bonus")}</Th><Th right>{t("card.net")}</Th><Th />
          </>}>
            {losers.data.items.map((p) => (
              <tr key={p.playerId}>
                {canTag && <Td><input type="checkbox" disabled={p.semBonus} aria-label={p.externalId} checked={picked.includes(p.playerId)} onChange={(e) => setPicked((cur) => (e.target.checked ? [...cur, p.playerId] : cur.filter((x) => x !== p.playerId)))} /></Td>}
                <Td><button className="text-left hover:text-accent" onClick={() => openPlayer(p.playerId)}>{p.name || p.externalId}<span className="ml-2 text-xs text-muted">{p.phoneMasked}</span></button></Td>
                <Td className="text-muted">{p.brandName}{p.country ? ` · ${p.country}` : ""}</Td>
                <Td right>{fmt.money(p.ggr)}</Td><Td right>{fmt.money(p.royaltyCost)}</Td><Td right>{fmt.money(p.bonusCost)}</Td>
                <Td right className={cn("font-medium", tone(p.netProfit))}>{fmt.money(p.netProfit)}</Td>
                <Td>{p.semBonus && <Pill tone="gray">sem_bonus</Pill>}</Td>
              </tr>
            ))}
          </Table>
        )}
        {best.data && best.data.items.length > 0 && (
          <p className="text-xs text-muted">{t("losers.best")}: {best.data.items.map((p) => `${p.name || p.externalId} (${fmt.money(p.netProfit, true)})`).join(" · ")}</p>
        )}
      </section>

      <section className="space-y-2" data-tour="profit-games">
        <h3 className="font-display text-xl">{t("games.title")}</h3>
        <p className="text-xs text-muted">{t("games.hint")}</p>
        {games.isLoading ? <Skeleton className="h-32" /> : games.error ? <QueryError error={games.error} /> : !games.data?.items.length ? <Empty>{t("games.none")}</Empty> : (
          <GamesTable items={games.data.items} canEdit={has("profit.manage")} onChanged={refreshAll} />
        )}
      </section>
      <ProfitReportSettings />
    </div>
  );
}

function ProfitReportSettings() {
  const t = useTranslations("profit.reports");
  const err = useErrText();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["profit-report-preferences"], queryFn: () => profitApi.reportPreferences() });
  const [frequencies, setFrequencies] = useState<("daily" | "weekly" | "monthly")[]>(["daily"]);
  const [channels, setChannels] = useState<("telegram" | "whatsapp" | "email")[]>(["telegram"]);
  const [locale, setLocale] = useState<"pt-BR" | "en" | "zh-CN" | "es" | "">("");
  const [hour, setHour] = useState(9);
  const [enabled, setEnabled] = useState(true);
  useEffect(() => {
    if (!q.data) return;
    setFrequencies(q.data.frequencies); setChannels(q.data.channels); setLocale(q.data.locale ?? ""); setHour(q.data.hour); setEnabled(q.data.enabled);
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => profitApi.saveReportPreferences({ frequencies, channels, locale: locale || null, hour, enabled }),
    onSuccess: (data) => { qc.setQueryData(["profit-report-preferences"], data); },
  });
  const toggle = <T extends string,>(values: T[], set: (v: T[]) => void, value: T, checked: boolean) => set(checked ? [...new Set([...values, value])] : values.filter((x) => x !== value));
  return <section className="card space-y-3 p-4" data-tour="profit-report-settings">
    <div><h3 className="font-display text-xl">{t("title")}</h3><p className="text-xs text-muted">{t("hint")}</p></div>
    {q.error && <QueryError error={q.error} />}
    <fieldset disabled={!q.data} className="grid gap-4 md:grid-cols-2">
      <fieldset className="space-y-2"><legend className="mb-1 text-sm font-medium">{t("frequency")}</legend>
        {(["daily", "weekly", "monthly"] as const).map((v) => <label key={v} className="mr-4 inline-flex items-center gap-2 text-sm"><input type="checkbox" checked={frequencies.includes(v)} onChange={(e) => toggle(frequencies, setFrequencies, v, e.target.checked)} />{t(v)}</label>)}
      </fieldset>
      <fieldset className="space-y-2"><legend className="mb-1 text-sm font-medium">{t("channels")}</legend>
        {(["telegram", "whatsapp", "email"] as const).map((v) => <label key={v} className="mr-4 inline-flex items-center gap-2 text-sm"><input type="checkbox" disabled={!q.data?.availableChannels.includes(v) && !channels.includes(v)} checked={channels.includes(v)} onChange={(e) => toggle(channels, setChannels, v, e.target.checked)} />{t(v)}</label>)}
      </fieldset>
      <label className="flex flex-col gap-1 text-sm">{t("language")}<select className="input w-auto" value={locale} onChange={(e) => setLocale(e.target.value as typeof locale)}><option value="">{t("userLanguage")}</option>{(["pt-BR", "en", "zh-CN", "es"] as const).map((v) => <option key={v}>{v}</option>)}</select></label>
      <label className="flex flex-col gap-1 text-sm">{t("hour")}<input className="input w-24" type="number" min={0} max={23} value={hour} onChange={(e) => setHour(Math.max(0, Math.min(23, Number(e.target.value))))} /></label>
    </fieldset>
    <div className="flex flex-wrap items-center gap-3"><label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} disabled={!q.data} />{t("enabled")}</label><button className="btn-primary" disabled={!q.data || save.isPending || frequencies.length === 0 || channels.length === 0} onClick={() => save.mutate()}>{t("save")}</button>{save.error && <span className="text-sm text-red-300">{err(save.error)}</span>}{save.isSuccess && <span className="text-sm text-emerald-300">{t("saved")}</span>}</div>
  </section>;
}

function GroupTable({ title, head, rows }: { title: string; head: string; rows: { key: string; label: string; r: { ggr: string; royaltyCost: string; tax: string; netProfit: string; baselineNetProfit: string } }[] }) {
  const t = useTranslations("profit");
  const fmt = useFmt();
  return (
    <div className="space-y-2">
      <h3 className="font-display text-xl">{title}</h3>
      {!rows.length ? <Empty>{t("empty")}</Empty> : (
        <Table min={520} head={<><Th>{head}</Th><Th right>{t("card.ggr")}</Th><Th right>{t("card.royalty")}</Th><Th right>{t("card.tax")}</Th><Th right>{t("card.net")}</Th></>}>
          {rows.map(({ key, label, r }) => (
            <tr key={key}>
              <Td>{label}</Td><Td right>{fmt.money(r.ggr)}</Td><Td right>{fmt.money(r.royaltyCost)}</Td><Td right>{fmt.money(r.tax)}</Td>
              <Td right className={cn("font-medium", tone(r.netProfit))}>{fmt.money(r.netProfit)}</Td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

function GamesTable({ items, canEdit, onChanged }: { items: import("@/lib/data").ProfitGame[]; canEdit: boolean; onChanged: () => void }) {
  const t = useTranslations("profit.games");
  const fmt = useFmt();
  const err = useErrText();
  const [msg, setMsg] = useState<string | null>(null);
  const toggle = useMutation({
    mutationFn: (g: { id: string; on: boolean }) => profitApi.patchProvider(g.id, { prioritized: g.on }),
    onSuccess: onChanged,
    onError: (e) => setMsg(err(e)),
  });
  return (
    <>
      {msg && <div className="text-sm text-red-300">{msg}</div>}
      <Table min={820} head={<><Th>{t("game")}</Th><Th>{t("provider")}</Th><Th right>{t("royaltyPct")}</Th><Th right>GGR</Th><Th right>{t("royaltyCost")}</Th><Th right>{t("net")}</Th><Th /></>}>
        {items.map((g) => (
          <tr key={`${g.provider}|${g.gameId}`}>
            <Td>{g.gameName || g.gameId}{g.rtp && <span className="ml-2 text-xs text-muted">RTP {g.rtp}%</span>}</Td>
            <Td>
              {g.providerName}
              {g.creatorStudio && <span className="ml-2"><Pill tone="orange">{t("creatorBadge")}</Pill></span>}
              {!g.knownProvider && <span className="ml-2"><Pill tone="gray">{t("defaultRate")}</Pill></span>}
            </Td>
            <Td right>{g.royaltyPct}%</Td><Td right>{fmt.money(g.ggr)}</Td><Td right>{fmt.money(g.royaltyCost)}</Td>
            <Td right className={cn("font-medium", tone(g.net))}>{fmt.money(g.net)}</Td>
            <Td right>
              {g.providerId && canEdit && (
                <button className={cn("chip", g.prioritized && "border-accent text-accent")} aria-pressed={g.prioritized} data-tour="profit-priority" disabled={toggle.isPending} onClick={() => toggle.mutate({ id: g.providerId!, on: !g.prioritized })}>
                  {g.prioritized ? t("prioritized") : t("prioritize")}
                </button>
              )}
              {g.providerId && !canEdit && g.prioritized && <Pill tone="orange">{t("prioritized")}</Pill>}
            </Td>
          </tr>
        ))}
      </Table>
      <p className="text-xs text-muted">{t("transparency")}</p>
    </>
  );
}

// ------------------------------------------------------------------ Configuracoes > Custos
type Res = "providers" | "games" | "payment-fees" | "taxes";
export function CostsPanel() {
  const t = useTranslations("costs");
  const has = useHas();
  const err = useErrText();
  const qc = useQueryClient();
  const editable = has("profit.manage");
  const q = useQuery({ queryKey: ["profit-costs"], queryFn: () => profitApi.costs() });
  const [msg, setMsg] = useState<string | null>(null);
  const done = (text?: string) => {
    qc.invalidateQueries({ queryKey: ["profit-costs"] });
    setMsg(text ?? t("saved"));
  };
  const fail = (e: unknown) => setMsg(err(e));
  const save = useMutation({ mutationFn: (a: { res: Res; body: Record<string, unknown> }) => profitApi.upsert(a.res, a.body), onSuccess: () => done(), onError: fail });
  const del = useMutation({ mutationFn: (a: { res: Res; id: string }) => profitApi.remove(a.res, a.id), onSuccess: () => done(), onError: fail });
  const recalc = useMutation({ mutationFn: () => profitApi.recalc({ from: period(90).from, to: period(90).to }), onSuccess: (r) => setMsg(r.mode === "queued" ? t("recalcQueued") : t("recalcDone")), onError: fail });
  if (q.isLoading) return <Skeleton className="h-60" />;
  if (q.error) return <QueryError error={q.error} />;
  const c = q.data!;
  return (
    <div className="space-y-6" data-tour="costs-panel">
      <p className="text-sm text-muted">{t("intro")}</p>
      {msg && <div className="rounded-xl border border-line bg-panel px-4 py-2 text-sm text-muted" role="status">{msg}</div>}
      {editable && <div><button className="btn-ghost" onClick={() => recalc.mutate()} disabled={recalc.isPending}>{t("applyHistory")}</button></div>}
      <DefaultsForm c={c} editable={editable} onSaved={() => done()} onError={fail} />
      <ProvidersForm c={c} editable={editable} save={(b) => save.mutate({ res: "providers", body: b })} del={(id) => del.mutate({ res: "providers", id })} />
      <GamesForm c={c} editable={editable} save={(b) => save.mutate({ res: "games", body: b })} del={(id) => del.mutate({ res: "games", id })} />
      <FeesForm c={c} editable={editable} save={(b) => save.mutate({ res: "payment-fees", body: b })} del={(id) => del.mutate({ res: "payment-fees", id })} />
      <TaxesForm c={c} editable={editable} save={(b) => save.mutate({ res: "taxes", body: b })} del={(id) => del.mutate({ res: "taxes", id })} />
    </div>
  );
}

interface FormProps { c: CostTables; editable: boolean; save: (b: Record<string, unknown>) => void; del: (id: string) => void }
const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block text-xs text-muted">{label}<div className="mt-1 text-sm text-white">{children}</div></label>
);
const Section = ({ title, hint, tour, children }: { title: string; hint?: string; tour: string; children: ReactNode }) => (
  <section className="space-y-2" data-tour={tour}>
    <h3 className="font-display text-xl">{title}</h3>
    {hint && <p className="text-xs text-muted">{hint}</p>}
    {children}
  </section>
);
const DelBtn = ({ onClick, label }: { onClick: () => void; label: string }) => <button className="text-xs text-red-300 hover:underline" onClick={onClick}>{label}</button>;

function DefaultsForm({ c, editable, onSaved, onError }: { c: CostTables; editable: boolean; onSaved: () => void; onError: (e: unknown) => void }) {
  const t = useTranslations("costs");
  const [r, setR] = useState(c.settings.defaultRoyaltyPct.replace(/\.?0+$/, ""));
  const [p, setP] = useState(c.settings.defaultPaymentPct.replace(/\.?0+$/, "") || "0");
  const [f, setF] = useState(c.settings.defaultPaymentFixed.replace(/\.?0+$/, "") || "0");
  const m = useMutation({ mutationFn: () => profitApi.putSettings({ defaultRoyaltyPct: r, defaultPaymentPct: p, defaultPaymentFixed: f }), onSuccess: onSaved, onError });
  return (
    <Section title={t("defaults.title")} hint={t("defaults.hint")} tour="costs-defaults">
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label={t("defaults.royalty")}><input className="input" inputMode="decimal" value={r} onChange={(e) => setR(e.target.value)} disabled={!editable} /></Field>
        <Field label={t("defaults.paymentPct")}><input className="input" inputMode="decimal" value={p} onChange={(e) => setP(e.target.value)} disabled={!editable} /></Field>
        <Field label={t("defaults.paymentFixed")}><input className="input" inputMode="decimal" value={f} onChange={(e) => setF(e.target.value)} disabled={!editable} /></Field>
        {editable && <div className="flex items-end"><button className="btn-primary" onClick={() => m.mutate()} disabled={m.isPending}>{t("save")}</button></div>}
      </div>
    </Section>
  );
}

function ProvidersForm({ c, editable, save, del }: FormProps) {
  const t = useTranslations("costs");
  const empty = { provider: "", name: "", royaltyPct: "12", isCreatorStudio: false, prioritized: false };
  const [f, setF] = useState(empty);
  return (
    <Section title={t("providers.title")} hint={t("providers.hint")} tour="costs-providers">
      <Table min={560} head={<><Th>{t("providers.provider")}</Th><Th>{t("providers.name")}</Th><Th right>{t("providers.royalty")}</Th><Th /><Th /></>}>
        {c.providers.map((p) => (
          <tr key={p.id}>
            <Td className="font-mono text-xs">{p.provider}</Td><Td>{p.name}</Td><Td right>{p.royaltyPct.replace(/\.?0+$/, "")}%</Td>
            <Td>{p.isCreatorStudio && <Pill tone="orange">{t("providers.creator")}</Pill>} {p.prioritized && <Pill tone="green">{t("providers.prioritized")}</Pill>}</Td>
            <Td right>{editable && <><button className="mr-3 text-xs text-accent hover:underline" onClick={() => setF({ provider: p.provider, name: p.name, royaltyPct: p.royaltyPct.replace(/\.?0+$/, ""), isCreatorStudio: p.isCreatorStudio, prioritized: p.prioritized })}>{t("edit")}</button><DelBtn label={t("remove")} onClick={() => del(p.id)} /></>}</Td>
          </tr>
        ))}
      </Table>
      {editable && (
        <div className="grid items-end gap-3 sm:grid-cols-6">
          <Field label={t("providers.provider")}><input className="input" value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value.toLowerCase() })} placeholder="pgsoft" /></Field>
          <Field label={t("providers.name")}><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label={t("providers.royalty")}><input className="input" inputMode="decimal" value={f.royaltyPct} onChange={(e) => setF({ ...f, royaltyPct: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isCreatorStudio} onChange={(e) => setF({ ...f, isCreatorStudio: e.target.checked })} />{t("providers.creator")}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.prioritized} onChange={(e) => setF({ ...f, prioritized: e.target.checked })} />{t("providers.prioritized")}</label>
          <button className="btn-primary" disabled={!f.provider || !f.name} onClick={() => { save(f); setF(empty); }}>{t("save")}</button>
        </div>
      )}
    </Section>
  );
}

function GamesForm({ c, editable, save, del }: FormProps) {
  const t = useTranslations("costs");
  const empty = { gameId: "", provider: "", name: "", rtp: "", fee: "" };
  const [f, setF] = useState(empty);
  return (
    <Section title={t("games.title")} hint={t("games.hint")} tour="costs-games">
      {c.games.length > 0 && (
        <Table min={520} head={<><Th>{t("games.gameId")}</Th><Th>{t("providers.provider")}</Th><Th>{t("providers.name")}</Th><Th right>RTP</Th><Th right>Fee FR</Th><Th /></>}>
          {c.games.map((g) => (
            <tr key={g.id}>
              <Td className="font-mono text-xs">{g.gameId}</Td><Td>{g.provider}</Td><Td>{g.name}</Td><Td right>{g.rtp ? `${g.rtp}%` : "—"}</Td><Td right>{g.fsProviderFeePct ? `${g.fsProviderFeePct}%` : "0%"}</Td>
              <Td right>{editable && <><button className="mr-3 text-xs text-accent hover:underline" onClick={() => setF({ gameId: g.gameId, provider: g.provider, name: g.name ?? "", rtp: g.rtp ?? "", fee: g.fsProviderFeePct ?? "" })}>{t("edit")}</button><DelBtn label={t("remove")} onClick={() => del(g.id)} /></>}</Td>
            </tr>
          ))}
        </Table>
      )}
      {editable && (
        <div className="grid items-end gap-3 sm:grid-cols-5">
          <Field label={t("games.gameId")}><input className="input" value={f.gameId} onChange={(e) => setF({ ...f, gameId: e.target.value })} /></Field>
          <Field label={t("providers.provider")}><input className="input" value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value.toLowerCase() })} /></Field>
          <Field label={t("providers.name")}><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="RTP % (50-99,9)"><input className="input" inputMode="decimal" value={f.rtp} onChange={(e) => setF({ ...f, rtp: e.target.value })} /></Field>
          <Field label="Fee free rounds %"><input className="input" inputMode="decimal" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} /></Field>
          <button className="btn-primary" disabled={!f.gameId || !f.provider} onClick={() => { save({ gameId: f.gameId, provider: f.provider, name: f.name || null, rtp: f.rtp || null, fsProviderFeePct: f.fee || undefined }); setF(empty); }}>{t("save")}</button>
        </div>
      )}
    </Section>
  );
}

function FeesForm({ c, editable, save, del }: FormProps) {
  const t = useTranslations("costs");
  const empty = { method: "*", direction: "deposit", pct: "0", fixed: "0", currency: "USD" };
  const [f, setF] = useState(empty);
  return (
    <Section title={t("fees.title")} hint={t("fees.hint")} tour="costs-fees">
      {c.paymentFees.length > 0 && (
        <Table min={520} head={<><Th>{t("fees.method")}</Th><Th>{t("fees.direction")}</Th><Th right>%</Th><Th right>{t("fees.fixed")}</Th><Th /></>}>
          {c.paymentFees.map((x) => (
            <tr key={x.id}>
              <Td className="font-mono text-xs">{x.method}</Td><Td>{t(`fees.${x.direction}`)}</Td><Td right>{x.pct.replace(/\.?0+$/, "")}%</Td><Td right>{x.fixed.replace(/\.?0+$/, "")} {x.currency}</Td>
              <Td right>{editable && <><button className="mr-3 text-xs text-accent hover:underline" onClick={() => setF({ method: x.method, direction: x.direction, pct: x.pct.replace(/\.?0+$/, "") || "0", fixed: x.fixed.replace(/\.?0+$/, "") || "0", currency: x.currency })}>{t("edit")}</button><DelBtn label={t("remove")} onClick={() => del(x.id)} /></>}</Td>
            </tr>
          ))}
        </Table>
      )}
      {editable && (
        <div className="grid items-end gap-3 sm:grid-cols-6">
          <Field label={t("fees.method")}><input className="input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value.toLowerCase() })} placeholder="pix" /></Field>
          <Field label={t("fees.direction")}>
            <select className="input" value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}>
              <option value="deposit">{t("fees.deposit")}</option><option value="withdraw">{t("fees.withdraw")}</option>
            </select>
          </Field>
          <Field label="%"><input className="input" inputMode="decimal" value={f.pct} onChange={(e) => setF({ ...f, pct: e.target.value })} /></Field>
          <Field label={t("fees.fixed")}><input className="input" inputMode="decimal" value={f.fixed} onChange={(e) => setF({ ...f, fixed: e.target.value })} /></Field>
          <Field label={t("currency")}><input className="input uppercase" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></Field>
          <button className="btn-primary" disabled={!f.method || !f.currency} onClick={() => { save(f); setF(empty); }}>{t("save")}</button>
        </div>
      )}
    </Section>
  );
}

function TaxesForm({ c, editable, save, del }: FormProps) {
  const t = useTranslations("costs");
  const empty = { country: "", base: "ggr", rate: "", validFrom: new Date().toISOString().slice(0, 10), validTo: "", monthlyMinimum: "0", currency: "USD" };
  const [f, setF] = useState(empty);
  const frac = percentToFraction(f.rate);
  return (
    <Section title={t("taxes.title")} hint={t("taxes.hint")} tour="costs-taxes">
      {c.taxes.length > 0 && (
        <Table min={720} head={<><Th>{t("taxes.country")}</Th><Th>{t("taxes.base")}</Th><Th right>{t("taxes.rate")}</Th><Th>{t("taxes.valid")}</Th><Th right>{t("taxes.minimum")}</Th><Th /></>}>
          {c.taxes.map((x) => (
            <tr key={x.id}>
              <Td>{x.country}</Td><Td>{x.base.toUpperCase()}</Td><Td right>{fractionToPercent(x.rate)}%</Td><Td>{x.validFrom} → {x.validTo ?? t("taxes.open")}</Td>
              <Td right>{Number(x.monthlyMinimum) > 0 ? `${x.monthlyMinimum.replace(/\.?0+$/, "")} ${x.currency}` : "—"}</Td>
              <Td right>{editable && <><button className="mr-3 text-xs text-accent hover:underline" onClick={() => setF({ country: x.country, base: x.base, rate: fractionToPercent(x.rate), validFrom: x.validFrom, validTo: x.validTo ?? "", monthlyMinimum: x.monthlyMinimum.replace(/\.?0+$/, "") || "0", currency: x.currency })}>{t("edit")}</button><DelBtn label={t("remove")} onClick={() => del(x.id)} /></>}</Td>
            </tr>
          ))}
        </Table>
      )}
      {editable && (
        <div className="grid items-end gap-3 sm:grid-cols-4 lg:grid-cols-8">
          <Field label={t("taxes.country")}><input className="input uppercase" maxLength={2} value={f.country} onChange={(e) => setF({ ...f, country: e.target.value.toUpperCase() })} placeholder="BR" /></Field>
          <Field label={t("taxes.base")}>
            <select className="input" value={f.base} onChange={(e) => setF({ ...f, base: e.target.value })}><option value="ggr">GGR</option><option value="stake">Stake</option></select>
          </Field>
          <Field label={`${t("taxes.rate")} (%)`}><input className="input" inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></Field>
          <Field label={t("taxes.from")}><input className="input" type="date" value={f.validFrom} onChange={(e) => setF({ ...f, validFrom: e.target.value })} /></Field>
          <Field label={t("taxes.to")}><input className="input" type="date" value={f.validTo} onChange={(e) => setF({ ...f, validTo: e.target.value })} /></Field>
          <Field label={t("taxes.minimum")}><input className="input" inputMode="decimal" value={f.monthlyMinimum} onChange={(e) => setF({ ...f, monthlyMinimum: e.target.value })} /></Field>
          <Field label={t("currency")}><input className="input uppercase" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></Field>
          <button className="btn-primary" disabled={f.country.length !== 2 || frac === null || !f.rate || !f.validFrom} onClick={() => { save({ country: f.country, base: f.base, rate: frac, validFrom: f.validFrom, validTo: f.validTo || null, monthlyMinimum: f.monthlyMinimum || "0", currency: f.currency }); setF(empty); }}>{t("save")}</button>
        </div>
      )}
    </Section>
  );
}
