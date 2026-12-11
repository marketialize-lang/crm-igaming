"use client";
import { useMemo, useState, type DragEvent } from "react";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, FileBarChart, FileCheck2, FileText, LockKeyhole, Printer, RefreshCw, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { PageTitle } from "@/components/ui";
import { useApp } from "@/components/providers";
import { analyzePeriod, DiagnosticImportError, readDiagnosticFiles, templateCsv, type BrowserDataset, type Grain, type TableKey } from "@/lib/diagnostico-browser";

const TABLES: TableKey[] = ["players", "deposits", "withdrawals", "bonuses", "bets", "costs"];
const ZONES = ["UTC", "America/Sao_Paulo", "America/Mexico_City", "Asia/Manila", "Asia/Kolkata"];
const isoDay = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
const dateInZone = (timezone: string) => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};
const shiftDay = (day: string, offset: number) => {
  const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + offset); return isoDay(d);
};

export default function OperationDiagnosisPage() {
  const t = useTranslations("operationDiagnosis");
  const { locale } = useApp();
  const [dataset, setDataset] = useState<BrowserDataset | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [periodPreset, setPeriodPreset] = useState("custom");
  const [grain, setGrain] = useState<Grain>("day");
  const [compare, setCompare] = useState(false);
  const [timezone, setTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [dragging, setDragging] = useState(false);
  const [template, setTemplate] = useState<TableKey>("deposits");
  const [currencyCode, setCurrencyCode] = useState("");
  const [depositsAreConfirmed, setDepositsAreConfirmed] = useState(false);
  const currency = (value: number | null | undefined) => {
    if (value == null || !Number.isFinite(value)) return "—";
    try { return new Intl.NumberFormat(locale, { style: "currency", currency: dataset?.currency ?? "USD", maximumFractionDigits: 2 }).format(value); }
    catch { return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value)} ${dataset?.currency ?? "USD"}`; }
  };
  const number = (value: number | null | undefined, digits = 1) => value == null || !Number.isFinite(value) ? "—" : new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
  const activeAnalysis = useMemo(() => {
    if (!dataset || !from || !to || !timezone) return null;
    try { return analyzePeriod(dataset, from, to, timezone, grain); } catch { return null; }
  }, [dataset, from, to, timezone, grain]);
  const previousRange = useMemo(() => {
    if (!from || !to || from > to) return null;
    const day = 86_400_000;
    const length = Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / day) + 1;
    const previousTo = new Date(Date.parse(`${from}T12:00:00Z`) - day).toISOString().slice(0, 10);
    const previousFrom = new Date(Date.parse(`${previousTo}T12:00:00Z`) - (length - 1) * day).toISOString().slice(0, 10);
    return { from: previousFrom, to: previousTo };
  }, [from, to]);
  const previousAnalysis = useMemo(() => {
    if (!compare || !dataset || !previousRange || !timezone) return null;
    try { return analyzePeriod(dataset, previousRange.from, previousRange.to, timezone, grain); } catch { return null; }
  }, [compare, dataset, previousRange, timezone, grain]);

  async function importFiles(input: FileList | File[]) {
    if (!input.length) return;
    setBusy(true); setError("");
    try {
      const selected = Array.from(input);
      const result = await readDiagnosticFiles(selected, currencyCode, depositsAreConfirmed);
      setDataset(result); setFiles(selected.map((f) => f.name));
      const days = result.deposits.map((r) => r.at?.slice(0, 10)).filter((d): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
      const end = days.at(-1) ?? dateInZone(timezone);
      const endDate = new Date(`${end}T12:00:00Z`); endDate.setUTCDate(endDate.getUTCDate() - 29);
      setFrom(endDate.toISOString().slice(0, 10)); setTo(end); setPeriodPreset("last30");
    } catch (e) {
      if (e instanceof DiagnosticImportError) setError(t(`errors.import.${e.code}`, e.params as never));
      else setError(t("errors.generic"));
    }
    finally { setBusy(false); }
  }
  function onDrop(e: DragEvent<HTMLDivElement>) { e.preventDefault(); setDragging(false); void importFiles(e.dataTransfer.files); }
  function clear() { setDataset(null); setFiles([]); setError(""); setFrom(""); setTo(""); setPeriodPreset("custom"); }
  function applyPreset(preset: string) {
    const end = dateInZone(timezone); const firstOfCurrentMonth = `${end.slice(0, 7)}-01`;
    let start = end, to = end;
    if (preset === "last7") start = shiftDay(end, -6);
    else if (preset === "last30") start = shiftDay(end, -29);
    else if (preset === "thisWeek") { const d = new Date(`${end}T12:00:00Z`); start = shiftDay(end, -((d.getUTCDay() + 6) % 7)); }
    else if (preset === "thisMonth") start = firstOfCurrentMonth;
    else if (preset === "lastMonth") { to = shiftDay(firstOfCurrentMonth, -1); start = `${to.slice(0, 7)}-01`; }
    setPeriodPreset(preset); setFrom(start); setTo(to);
  }
  function downloadTemplate() {
    const blob = new Blob([templateCsv(template)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `${template}.csv`; a.click(); URL.revokeObjectURL(url);
  }
  function exportCsv() {
    if (!activeAnalysis) return;
    const a = activeAnalysis;
    const header = ["periodo", "depositos_confirmados", "quantidade_depositos", "depositantes_unicos", "cadastros", "primeiro_deposito_observado", "saques_pagos", "bonus", "valor_apostado", "premios_pagos", "GGR", "saques_pendentes"];
    const quote = (v: unknown) => `"${String(v ?? "").replaceAll('"', '""')}"`;
    const csv = [header, ...a.rows.map((r) => [r.key, r.deposits, r.depositCount, r.depositors, r.registrations, r.ftd, r.withdrawalsPaid, r.bonus, r.stake, r.payout, dataset?.coverage.bets ? r.ggr : "", r.pendingWithdrawal])].map((row) => row.map(quote).join(",")).join("\r\n");
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = `caiyuan-diagnostico-${a.from}-${a.to}.csv`; link.click(); URL.revokeObjectURL(url);
  }

  const cards: [string, string, string, string, string][] = activeAnalysis ? [
    [t("metrics.deposits"), currency(activeAnalysis.totals.deposits), t("definitions.deposits", { n: number(activeAnalysis.totals.depositCount, 0) }), "observed", currency(previousAnalysis?.totals.deposits)],
    [t("metrics.depositors"), number(activeAnalysis.totals.depositors, 0), t("definitions.depositors"), "observed", number(previousAnalysis?.totals.depositors, 0)],
    [t("metrics.avgDeposit"), currency(activeAnalysis.metrics.avgDeposit), t("definitions.avgDeposit"), "observed", currency(previousAnalysis?.metrics.avgDeposit)],
    [t("metrics.firstDeposit"), number(activeAnalysis.totals.ftd, 0), t("definitions.firstDeposit"), "observed", number(previousAnalysis?.totals.ftd, 0)],
    [t("metrics.registrationConversion"), activeAnalysis.metrics.registrationToFtd == null ? "—" : `${number(activeAnalysis.metrics.registrationToFtd)}%`, t("definitions.registrationConversion"), "observed", previousAnalysis?.metrics.registrationToFtd == null ? "—" : `${number(previousAnalysis.metrics.registrationToFtd)}%`],
    [t("metrics.repeatRate"), activeAnalysis.metrics.repeatDepositorRate == null ? "—" : `${number(activeAnalysis.metrics.repeatDepositorRate)}%`, t("definitions.repeatRate"), "observed", previousAnalysis?.metrics.repeatDepositorRate == null ? "—" : `${number(previousAnalysis.metrics.repeatDepositorRate)}%`],
    [t("metrics.withdrawals"), activeAnalysis.coverage.withdrawals ? currency(activeAnalysis.totals.withdrawalsPaid) : "—", activeAnalysis.coverage.withdrawals ? t("definitions.withdrawals", { n: number(activeAnalysis.metrics.withdrawalPaidCount, 0) }) : t("definitions.sourceMissing"), "observed", activeAnalysis.coverage.withdrawals ? currency(previousAnalysis?.totals.withdrawalsPaid) : "—"],
    [t("metrics.pending"), activeAnalysis.coverage.withdrawals ? currency(activeAnalysis.totals.pendingWithdrawal) : "—", activeAnalysis.coverage.withdrawals ? t("definitions.pending", { n: number(activeAnalysis.metrics.withdrawalPendingCount, 0) }) : t("definitions.sourceMissing"), "observed", activeAnalysis.coverage.withdrawals ? currency(previousAnalysis?.totals.pendingWithdrawal) : "—"],
    [t("metrics.ggr"), currency(activeAnalysis.metrics.ggr), t("definitions.ggr"), "observed", currency(previousAnalysis?.metrics.ggr)],
    [t("metrics.rtp"), activeAnalysis.metrics.rtp == null ? "—" : `${number(activeAnalysis.metrics.rtp)}%`, t("definitions.rtp"), "observed", previousAnalysis?.metrics.rtp == null ? "—" : `${number(previousAnalysis.metrics.rtp)}%`],
    [t("metrics.bonusRatio"), activeAnalysis.metrics.bonusPctGgr == null ? "—" : `${number(activeAnalysis.metrics.bonusPctGgr)}%`, t("definitions.bonusRatio"), "observed", previousAnalysis?.metrics.bonusPctGgr == null ? "—" : `${number(previousAnalysis.metrics.bonusPctGgr)}%`],
    [t("metrics.ngr"), currency(activeAnalysis.metrics.ngr), t("definitions.ngr"), activeAnalysis.metrics.ngr == null ? "incomplete" : "estimate", currency(previousAnalysis?.metrics.ngr)],
    [t("metrics.daysBetween"), activeAnalysis.metrics.averageDaysBetweenDeposits == null ? "—" : number(activeAnalysis.metrics.averageDaysBetweenDeposits), t("definitions.daysBetween"), "observed", number(previousAnalysis?.metrics.averageDaysBetweenDeposits)],
    [t("metrics.dailyAverage"), currency(activeAnalysis.metrics.depositDailyAverage), t("definitions.dailyAverage"), "observed", currency(previousAnalysis?.metrics.depositDailyAverage)],
    [t("metrics.daysSinceLast"), number(activeAnalysis.metrics.averageDaysSinceLastDeposit), t("definitions.daysSinceLast"), "observed", number(previousAnalysis?.metrics.averageDaysSinceLastDeposit)],
    [t("metrics.medianDaysSinceLast"), number(activeAnalysis.metrics.medianDaysSinceLastDeposit), t("definitions.medianDaysSinceLast"), "observed", number(previousAnalysis?.metrics.medianDaysSinceLastDeposit)],
    [t("metrics.inactive30"), number(activeAnalysis.metrics.inactive30Days, 0), t("definitions.inactive30"), "observed", number(previousAnalysis?.metrics.inactive30Days, 0)],
    [t("metrics.avgPaymentTime"), activeAnalysis.metrics.averagePaymentHours == null ? "—" : `${number(activeAnalysis.metrics.averagePaymentHours)} h`, t("definitions.avgPaymentTime"), "observed", previousAnalysis?.metrics.averagePaymentHours == null ? "—" : `${number(previousAnalysis.metrics.averagePaymentHours)} h`],
    [t("metrics.p90PaymentTime"), activeAnalysis.metrics.p90PaymentHours == null ? "—" : `${number(activeAnalysis.metrics.p90PaymentHours)} h`, t("definitions.p90PaymentTime"), "observed", previousAnalysis?.metrics.p90PaymentHours == null ? "—" : `${number(previousAnalysis.metrics.p90PaymentHours)} h`],
    [t("metrics.oldestPending"), activeAnalysis.metrics.oldestPendingHours == null ? "—" : `${number(activeAnalysis.metrics.oldestPendingHours)} h`, t("definitions.oldestPending"), "observed", previousAnalysis?.metrics.oldestPendingHours == null ? "—" : `${number(previousAnalysis.metrics.oldestPendingHours)} h`],
    [t("metrics.withdrawalRefused"), number(activeAnalysis.metrics.withdrawalRefusedCount, 0), t("definitions.withdrawalRefused"), "observed", number(previousAnalysis?.metrics.withdrawalRefusedCount, 0)],
  ] : [];
  const dimensionTables = activeAnalysis ? [
    { title: t("dimensions.methods"), headers: [t("dimensions.name"), t("dimensions.transactions"), t("dimensions.people"), t("dimensions.amount"), t("dimensions.average")], rows: activeAnalysis.breakdowns.methods.map((x) => [x.key, number(x.count, 0), number(x.users, 0), currency(x.amount), currency(x.average)]) },
    { title: t("dimensions.withdrawalMethods"), headers: [t("dimensions.name"), t("dimensions.requests"), t("dimensions.paid"), t("dimensions.pending"), t("dimensions.rejected"), t("dimensions.amount"), t("dimensions.averageHours")], rows: activeAnalysis.breakdowns.withdrawalMethods.map((x) => [x.key, number(x.requests, 0), number(x.paid, 0), number(x.pending, 0), number(x.rejected, 0), currency(x.amount), x.averageHours == null ? "—" : `${number(x.averageHours)} h`]) },
    { title: t("dimensions.sources"), headers: [t("dimensions.name"), t("dimensions.registrations"), t("dimensions.people"), t("dimensions.amount")], rows: activeAnalysis.breakdowns.sources.map((x) => [x.key, number(x.registrations, 0), number(x.depositors, 0), currency(x.deposits)]) },
    { title: t("dimensions.countries"), headers: [t("dimensions.name"), t("dimensions.registrations"), t("dimensions.people"), t("dimensions.amount")], rows: activeAnalysis.breakdowns.countries.map((x) => [x.key, number(x.registrations, 0), number(x.depositors, 0), currency(x.deposits)]) },
    { title: t("dimensions.providers"), headers: [t("dimensions.name"), t("dimensions.transactions"), t("dimensions.stake"), t("dimensions.payout"), t("dimensions.ggr"), t("dimensions.rtp")], rows: activeAnalysis.breakdowns.providers.map((x) => [x.key, number(x.bets, 0), currency(x.stake), currency(x.payout), currency(x.ggr), x.rtp == null ? "—" : `${number(x.rtp)}%`]) },
    { title: t("dimensions.games"), headers: [t("dimensions.name"), t("dimensions.transactions"), t("dimensions.stake"), t("dimensions.payout"), t("dimensions.ggr"), t("dimensions.rtp")], rows: activeAnalysis.breakdowns.games.map((x) => [x.key, number(x.bets, 0), currency(x.stake), currency(x.payout), currency(x.ggr), x.rtp == null ? "—" : `${number(x.rtp)}%`]) },
    { title: t("dimensions.campaigns"), headers: [t("dimensions.name"), t("dimensions.grants"), t("dimensions.people"), t("dimensions.amount")], rows: activeAnalysis.breakdowns.campaigns.map((x) => [x.key, number(x.grants, 0), number(x.players, 0), currency(x.amount)]) },
  ].filter((table) => table.rows.length > 0) : [];

  return <div className="space-y-5">
    <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle")} help={false} actions={dataset ? <button className="btn-ghost" onClick={clear}><RefreshCw size={15} />{t("newReport")}</button> : undefined} />
    {!dataset && <div className="grid gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(300px,.85fr)]">
      <section className="card p-5 md:p-6">
        <div className="mb-5 flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-full bg-accent font-bold text-black">1</span><div><h2 className="font-display text-2xl">{t("upload.title")}</h2><p className="text-sm text-muted">{t("upload.subtitle")}</p></div></div>
        <div onDragEnter={(e) => { e.preventDefault(); setDragging(true); }} onDragOver={(e) => e.preventDefault()} onDragLeave={() => setDragging(false)} onDrop={onDrop} className={`rounded-2xl border border-dashed p-8 text-center transition ${dragging ? "border-accent bg-accent/10" : "border-line bg-panel2/50"}`}>
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-xl border border-accent/30 bg-accent/10 text-accent"><Upload size={22} /></div>
          <h3 className="font-semibold">{busy ? t("upload.processing") : t("upload.drop")}</h3><p className="mt-1 text-sm text-muted">{t("upload.accepted")}</p>
          <label className="btn-primary mt-4 inline-flex cursor-pointer">{t("upload.choose")}<input className="sr-only" type="file" accept=".zip,.csv,.json,text/csv,application/json,application/zip" multiple onChange={(e) => { void importFiles(e.currentTarget.files ?? []); e.currentTarget.value = ""; }} /></label>
          <p className="mt-3 text-xs text-muted">{t("upload.maxSize")}</p>
        </div>
        <div className="mt-4 flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-950/30 p-3 text-sm"><LockKeyhole size={17} className="mt-0.5 shrink-0 text-emerald-300" /><span><b className="text-emerald-200">{t("privacy.title")}</b><br />{t("privacy.body")}</span></div>
        {error && <p role="alert" className="mt-4 rounded-xl border border-red-500/30 bg-red-950/30 p-3 text-sm text-red-200">{error}</p>}
        <label className="mt-4 flex items-start gap-2 text-xs text-muted"><input type="checkbox" checked={depositsAreConfirmed} onChange={(e) => setDepositsAreConfirmed(e.target.checked)} className="mt-0.5 accent-[var(--accent)]" /><span>{t("upload.confirmedOnly")}</span></label>
        <div className="mt-5 flex flex-wrap items-end justify-between gap-3"><div><p className="mb-2 text-xs text-muted">{t("upload.required")}</p><label className="grid gap-1 text-xs text-muted">{t("filters.currencyCode")}<input className="input w-36 uppercase" maxLength={3} placeholder="BRL" value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value.toUpperCase())} /></label></div><div className="flex flex-wrap gap-2"><select className="input" value={template} onChange={(e) => setTemplate(e.target.value as TableKey)} aria-label={t("templates.choose")}>
          {TABLES.map((x) => <option key={x} value={x}>{t(`tables.${x}`)}</option>)}
        </select><button className="btn-ghost" onClick={downloadTemplate}><Download size={15} />{t("templates.download")}</button></div></div>
      </section>
      <aside className="card p-5 md:p-6"><div className="mb-3 flex items-center gap-2"><FileBarChart className="text-accent" size={19} /><h2 className="font-display text-2xl">{t("sources.title")}</h2></div><p className="mb-4 text-sm text-muted">{t("sources.subtitle")}</p>
        <ul className="divide-y divide-line/50">{TABLES.map((x) => <li key={x} className="flex items-start gap-3 py-3"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-panel2 text-xs font-semibold text-accent">{x.slice(0, 1).toUpperCase()}</span><span className="min-w-0 flex-1"><b className="text-sm">{t(`tables.${x}`)}</b><small className="mt-0.5 block text-xs text-muted">{t(`sources.${x}`)}</small></span><span className={`text-[10px] uppercase ${x === "deposits" ? "text-accent" : "text-muted"}`}>{x === "deposits" ? t("sources.required") : t("sources.optional")}</span></li>)}</ul>
        <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 text-xs"><b className="text-amber-200">{t("sources.noGuess")}</b><p className="mt-1 text-muted">{t("sources.noGuessBody")}</p></div>
      </aside>
    </div>}
    {dataset && <>
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <label className="grid gap-1 text-xs text-muted">{t("filters.from")}<input type="date" className="input" value={from} onChange={(e) => { setPeriodPreset("custom"); setFrom(e.target.value); }} /></label>
        <label className="grid gap-1 text-xs text-muted">{t("filters.to")}<input type="date" className="input" value={to} min={from} onChange={(e) => { setPeriodPreset("custom"); setTo(e.target.value); }} /></label>
        <label className="grid gap-1 text-xs text-muted">{t("filters.grain")}<select className="input" value={grain} onChange={(e) => setGrain(e.target.value as Grain)}><option value="day">{t("filters.day")}</option><option value="week">{t("filters.week")}</option><option value="month">{t("filters.month")}</option></select></label>
        <label className="grid gap-1 text-xs text-muted">{t("filters.timezone")}<input className="input w-56" list="diagnosis-zones" value={timezone} onChange={(e) => { setTimezone(e.target.value); try { new Intl.DateTimeFormat("en", { timeZone: e.target.value }); setError(""); } catch { setError(t("errors.timezone")); } }} /><datalist id="diagnosis-zones">{[...new Set([...ZONES, Intl.DateTimeFormat().resolvedOptions().timeZone])].map((z) => <option key={z} value={z} />)}</datalist></label>
        <span className="mb-2 text-xs text-muted">{t("filters.currency")}: {dataset.currency}</span><div className="ml-auto flex gap-2"><button className="btn-ghost" onClick={exportCsv}><Download size={15} />{t("actions.csv")}</button><button className="btn-primary" onClick={() => window.print()}><Printer size={15} />{t("actions.pdf")}</button></div>
      </div>
      <div className="flex flex-wrap gap-2">{["today", "last7", "last30", "thisWeek", "thisMonth", "lastMonth"].map((preset) => <button key={preset} type="button" className={`btn-ghost px-3 py-1.5 text-xs ${periodPreset === preset ? "border-accent text-accent" : ""}`} onClick={() => applyPreset(preset)}>{t(`presets.${preset}`)}</button>)}</div>
      <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-muted"><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} className="accent-[var(--accent)]" />{t("filters.compare")}{compare && previousRange && <span className="pill bg-white/5">{previousRange.from} — {previousRange.to}</span>}</label>
      {error && <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 text-sm text-amber-200">{error}</p>}
      {activeAnalysis && <>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted"><span className="pill bg-white/5">{activeAnalysis.from} — {activeAnalysis.to}</span><span className="pill bg-white/5">{activeAnalysis.timezone}</span><span className="pill bg-white/5">{activeAnalysis.currency}</span><span>{t("filesLoaded", { names: files.join(", ") })}</span></div>
        <section><div className="mb-2 flex items-center justify-between"><h2 className="font-display text-2xl">{t("sections.metrics")}</h2><span className="text-xs text-muted">{t("sections.observedHelp")}</span></div><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{cards.map(([label, value, definition, kind, previous]) => <article className="card min-w-0 p-4" key={label}><div className="mb-2 flex items-start justify-between gap-2"><span className="text-xs text-muted">{label}</span><span className={`pill text-[9px] ${kind === "observed" ? "bg-emerald-500/10 text-emerald-200" : kind === "estimate" ? "bg-amber-500/10 text-amber-200" : "bg-white/5 text-muted"}`}>{t(`status.${kind}`)}</span></div><strong className="block break-words font-display text-2xl tabular-nums">{value}</strong>{compare && <p className="mt-1 text-[10px] text-muted">{t("sections.previousValue", { value: previous })}</p>}<p className="mt-2 text-[11px] leading-relaxed text-muted">{definition}</p></article>)}</div></section>
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(300px,.8fr)]">
          <section className="card p-4"><div className="mb-2 flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-display text-xl">{t("sections.trend")}</h2><p className="text-xs text-muted">{t("sections.trendHelp", { grain: t(`filters.${grain}`) })}</p></div><span className="text-xs text-muted">{t("sections.period", { from, to })}</span></div><div className="h-72 min-w-0">
            <ResponsiveContainer width="100%" height="100%"><ComposedChart data={activeAnalysis.rows} margin={{ top: 10, right: 8, bottom: 8, left: 4 }}><CartesianGrid stroke="#2b2b31" strokeDasharray="3 3" /><XAxis dataKey="key" tick={{ fill: "#92929d", fontSize: 10 }} minTickGap={20} /><YAxis yAxisId="money" tick={{ fill: "#92929d", fontSize: 10 }} width={56} tickFormatter={(v: number) => new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(v)} /><Tooltip formatter={(v) => currency(Number(v))} contentStyle={{ background: "#17171b", border: "1px solid #34343b", borderRadius: 12 }} /><Bar yAxisId="money" dataKey="deposits" name={t("metrics.deposits")} fill="#ff6a00" radius={[4, 4, 0, 0]} />{dataset.coverage.bets > 0 && <Line yAxisId="money" type="monotone" dataKey="ggr" name={t("metrics.ggr")} stroke="#6ea8ff" strokeWidth={2} dot={false} />}</ComposedChart></ResponsiveContainer>
          </div><p className="mt-2 text-[11px] text-muted">{t(dataset.coverage.bets ? "sections.trendFoot" : "sections.trendDepositsOnly", dataset.coverage.bets ? { series: t("metrics.ggr") } : undefined)}</p></section>
          <section className="card p-4"><div className="mb-3 flex items-start justify-between gap-2"><div><h2 className="font-display text-xl">{t("sections.recency")}</h2><p className="text-xs text-muted">{t("sections.recencyHelp")}</p></div><FileText size={17} className="text-accent" /></div><div className="space-y-3">{activeAnalysis.recency.map((r) => <div key={r.label}><div className="mb-1 flex justify-between text-xs"><span>{r.label} {t("sections.days")}</span><b>{number(r.count, 0)}</b></div><div className="h-2 overflow-hidden rounded-full bg-panel2"><div className="h-full rounded-full bg-accent" style={{ width: `${activeAnalysis.recency.reduce((n, x) => n + x.count, 0) ? Math.min(100, r.count / activeAnalysis.recency.reduce((n, x) => n + x.count, 0) * 100) : 0}%` }} /></div></div>)}</div><p className="mt-3 text-[11px] text-muted">{t("sections.recencyFoot")}</p></section>
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          <section className="card p-4"><h2 className="mb-3 font-display text-xl">{t("sections.retention")}</h2><p className="mb-3 text-xs text-muted">{t("sections.retentionHelp")}</p><div className="grid grid-cols-3 gap-2">{activeAnalysis.retention.map((x) => <div key={x.day} className="rounded-xl border border-line bg-panel2 p-3"><span className="text-xs text-muted">D{x.day}</span><b className="mt-1 block font-display text-2xl">{x.rate == null ? "—" : `${number(x.rate)}%`}</b><small className="mt-1 block text-[10px] text-muted">{t("sections.retained", { returned: x.returned, eligible: x.eligible })}</small></div>)}</div><p className="mt-3 text-[11px] text-muted">{t("sections.retentionFoot")}</p></section>
          <section className="card p-4"><h2 className="mb-3 font-display text-xl">{t("sections.coverage")}</h2><div className="grid grid-cols-2 gap-2">{TABLES.map((table) => <div key={table} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-panel2 p-2.5 text-xs"><span>{t(`tables.${table}`)}</span><span className={dataset.coverage[table] ? "text-emerald-300" : "text-muted"}>{dataset.coverage[table] ? t("coverage.rows", { n: number(dataset.coverage[table], 0) }) : t("coverage.missing")}</span></div>)}</div><p className="mt-3 text-[11px] text-muted">{t("sections.coverageFoot")}</p></section>
        </div>
        <section className="card overflow-hidden"><div className="flex flex-wrap items-start justify-between gap-3 p-4"><div><h2 className="font-display text-xl">{t("sections.breakdown")}</h2><p className="text-xs text-muted">{t("sections.breakdownHelp", { grain: t(`filters.${grain}`) })}</p></div><span className="pill bg-white/5">{t("sections.period", { from, to })}</span></div><div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-xs"><thead className="bg-panel2 text-muted"><tr>{["key", "deposits", "depositCount", "depositors", "registrations", "ftd", "withdrawalsPaid", "bonus", "ggr", "pendingWithdrawal"].map((k) => <th key={k} className="px-3 py-2 font-medium">{t(`columns.${k}`)}</th>)}</tr></thead><tbody>{activeAnalysis.rows.map((r) => <tr key={r.key} className="border-t border-line/50"><td className="px-3 py-2 font-medium">{r.key}</td><td className="px-3 py-2 tabular-nums">{currency(r.deposits)}</td><td className="px-3 py-2 tabular-nums">{number(r.depositCount, 0)}</td><td className="px-3 py-2 tabular-nums">{number(r.depositors, 0)}</td><td className="px-3 py-2 tabular-nums">{dataset.coverage.players ? number(r.registrations, 0) : "—"}</td><td className="px-3 py-2 tabular-nums">{number(r.ftd, 0)}</td><td className="px-3 py-2 tabular-nums">{dataset.coverage.withdrawals ? currency(r.withdrawalsPaid) : "—"}</td><td className="px-3 py-2 tabular-nums">{dataset.coverage.bonuses ? currency(r.bonus) : "—"}</td><td className="px-3 py-2 tabular-nums">{dataset.coverage.bets ? currency(r.ggr) : "—"}</td><td className="px-3 py-2 tabular-nums">{dataset.coverage.withdrawals ? currency(r.pendingWithdrawal) : "—"}</td></tr>)}</tbody></table></div></section>
        {dimensionTables.length > 0 && <section><h2 className="mb-3 font-display text-2xl">{t("sections.dimensions")}</h2><div className="grid gap-4 xl:grid-cols-2">{dimensionTables.map((table) => <article className="card overflow-hidden" key={table.title}><h3 className="p-4 pb-2 font-semibold">{table.title}</h3><div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-xs"><thead className="bg-panel2 text-muted"><tr>{table.headers.map((header) => <th key={header} className="px-3 py-2 font-medium">{header}</th>)}</tr></thead><tbody>{table.rows.map((row, i) => <tr key={`${table.title}-${i}`} className="border-t border-line/50">{row.map((cell, j) => <td key={j} className="px-3 py-2 tabular-nums">{cell}</td>)}</tr>)}</tbody></table></div></article>)}</div></section>}
        {activeAnalysis.notes.length > 0 && <section className="rounded-2xl border border-amber-500/30 bg-amber-950/20 p-4"><h2 className="mb-2 flex items-center gap-2 font-semibold text-amber-100"><FileCheck2 size={17} />{t("sections.limitations")}</h2><ul className="list-disc space-y-1 pl-5 text-xs text-amber-100/80">{activeAnalysis.notes.map((note) => <li key={note}>{t(`notes.${note}`)}</li>)}</ul></section>}
        <p className="flex items-start gap-2 text-xs text-emerald-200"><LockKeyhole size={14} className="mt-0.5 shrink-0" />{t("privacy.localFoot")}</p>
      </>}
    </>}
  </div>;
}
