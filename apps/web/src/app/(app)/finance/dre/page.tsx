"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Download } from "lucide-react";
import { fin, finExport, n2, type Dre } from "@/lib/finance";
import { Field, QueryError, Skeleton, month } from "../parts";

const back = (p: string, n: number) => { const [y, m] = p.split("-").map(Number); const d = new Date(Date.UTC(y!, m! - 1 - n, 1)); return d.toISOString().slice(0, 7); };
export default function DrePage() {
  const t = useTranslations("finance");
  const [to, setTo] = useState(month()), [from, setFrom] = useState(back(month(), 2)), [by, setBy] = useState("");
  const p = { from, to, by };
  const q = useQuery({ queryKey: ["fin-dre", p], queryFn: () => fin.dre(p) });
  const d = q.data;
  const val = (x: Dre, id: string) => [...x.revenue, ...x.costs, ...x.expenses].find((l) => l.categoryId === id)?.amount ?? 0;
  const Sec = ({ title, lines, total }: { title: string; lines: Dre["revenue"]; total: (x: Dre) => number }) => d ? (
    <>
      <tr className="bg-white/[0.03] text-xs uppercase text-muted"><td className="px-4 py-2" colSpan={d.months.length + 2}>{title}</td></tr>
      {lines.map((l) => <tr key={l.categoryId} className="border-b border-line/30 tabular-nums"><td className="px-4 py-1.5">{l.code} {l.name}</td>{d.months.map((m) => <td key={m.month} className="text-right">{n2(val(m.dre, l.categoryId))}</td>)}<td className="px-4 text-right">{n2(l.amount)}</td></tr>)}
      <tr className="border-b border-line/60 font-medium tabular-nums"><td className="px-4 py-1.5">{t("dre.total")} {title}</td>{d.months.map((m) => <td key={m.month} className="text-right">{n2(total(m.dre))}</td>)}<td className="px-4 text-right">{n2(total(d.total))}</td></tr>
    </>) : null;
  const Row = ({ label, f, accent }: { label: string; f: (x: Dre) => number; accent?: boolean }) => d ? <tr className={`border-b border-line/60 font-display tabular-nums ${accent ? "text-accent" : ""}`}><td className="px-4 py-2">{label}</td>{d.months.map((m) => <td key={m.month} className="text-right">{n2(f(m.dre))}</td>)}<td className="px-4 text-right">{n2(f(d.total))}</td></tr> : null;
  return (
    <div className="space-y-4" data-tour="fin-dre">
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t("f.from")}><input className="input" type="month" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></Field>
        <Field label={t("f.to")}><input className="input" type="month" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field>
        <Field label={t("dre.by")}><select className="input" value={by} onChange={(e) => setBy(e.target.value)}><option value="">{t("dre.consolidated")}</option><option value="brand">{t("dre.brand")}</option><option value="country">{t("dre.country")}</option></select></Field>
        <a className="btn-ghost ml-auto" href={finExport({ type: "dre", from, to })}><Download size={14} /> CSV</a>
      </div>
      {q.error && <QueryError error={q.error} />}
      {!d ? <Skeleton className="h-60" /> : (
        <>
          <div className="card overflow-x-auto"><table className="w-full min-w-[640px] text-sm">
            <thead><tr className="border-b border-line/60 text-right text-[11px] uppercase text-muted"><th className="px-4 py-3 text-left font-medium">{d.baseCurrency}</th>{d.months.map((m) => <th key={m.month}>{m.month}</th>)}<th className="px-4">{t("dre.total")}</th></tr></thead>
            <tbody>
              <Sec title={t("dre.revenue")} lines={d.total.revenue} total={(x) => x.totals.revenue} />
              <Sec title={t("dre.costs")} lines={d.total.costs} total={(x) => x.totals.costs} />
              <Row label={t("dre.gross")} f={(x) => x.totals.grossProfit} />
              <Sec title={t("dre.expenses")} lines={d.total.expenses} total={(x) => x.totals.expenses} />
              <Row label={t("dre.net")} f={(x) => x.totals.netProfit} accent />
            </tbody></table></div>
          {d.split && <div className="card overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b border-line/60 text-right text-[11px] uppercase text-muted"><th className="px-4 py-3 text-left">{t(by === "brand" ? "dre.brand" : "dre.country")}</th><th>{t("dre.revenue")}</th><th>{t("dre.costs")}</th><th>{t("dre.expenses")}</th><th className="px-4">{t("dre.net")}</th></tr></thead>
            <tbody>{d.split.map((s) => <tr key={s.key} className="border-b border-line/40 text-right tabular-nums"><td className="px-4 py-2 text-left">{s.label || "—"}</td><td>{n2(s.dre.totals.revenue)}</td><td>{n2(s.dre.totals.costs)}</td><td>{n2(s.dre.totals.expenses)}</td><td className="px-4">{n2(s.dre.totals.netProfit)}</td></tr>)}</tbody></table></div>}
          <div className="card overflow-x-auto p-5"><h3 className="mb-2 font-display text-xl">{t("dre.compare")} · {d.compare.period} × {d.compare.previousPeriod}</h3>
            <table className="w-full min-w-[560px] text-sm"><thead><tr className="text-right text-[11px] uppercase text-muted"><th className="text-left">{t("f.category")}</th><th>{d.compare.period}</th><th>{d.compare.previousPeriod}</th><th>Δ</th><th>Δ%</th></tr></thead>
              <tbody>{[...d.compare.lines.map((l) => ({ k: l.code, label: `${l.code} ${l.name}`, ...l })), ...Object.entries(d.compare.totals).map(([k, v]) => ({ k, label: t(`dre.t.${k}`), kind: "t", code: k, name: k, ...v }))].map((l) => (
                <tr key={l.k} className={`border-t border-line/40 text-right tabular-nums ${l.kind === "t" ? "font-medium" : ""}`}><td className="py-1.5 text-left">{l.label}</td><td>{n2(l.current)}</td><td>{n2(l.previous)}</td><td>{n2(l.delta)}</td><td>{l.deltaPct === null ? "—" : `${l.deltaPct}%`}</td></tr>))}</tbody></table></div>
        </>
      )}
    </div>
  );
}
