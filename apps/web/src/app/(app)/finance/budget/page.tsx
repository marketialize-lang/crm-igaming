"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { catName, fin, finExport, n2 } from "@/lib/finance";
import { useErrText, useHas } from "@/components/money-common";
import { useApp } from "@/components/providers";
import { Field, QueryError, Skeleton, month, useLists, useRefresh } from "../parts";

export default function BudgetPage() {
  const t = useTranslations("finance");
  const err = useErrText();
  const has = useHas();
  const { locale } = useApp();
  const refresh = useRefresh();
  const lists = useLists();
  const [period, setPeriod] = useState(month());
  const [vals, setVals] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const bva = useQuery({ queryKey: ["fin-bva", period], queryFn: () => fin.bva({ period }) });
  const bud = useQuery({ queryKey: ["fin-budgets", period], queryFn: () => fin.budgets(period) });
  useEffect(() => { setVals(Object.fromEntries((bud.data ?? []).filter((b) => !b.costCenterId).map((b) => [b.categoryId, b.amountBase]))); }, [bud.data]);
  const save = () => { setMsg(""); fin.putBudgets({ period, items: (lists.data?.categories ?? []).filter((c) => c.active).map((c) => ({ categoryId: c.id, amountBase: Number(vals[c.id] || 0) })) }).then(() => { setMsg(t("saved")); refresh(); }).catch((e) => setMsg(err(e))); };
  const actual = new Map(bva.data?.lines.map((l) => [l.categoryId, l]));
  return (
    <div className="space-y-4" data-tour="fin-budget">
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t("f.month")}><input className="input" type="month" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} /></Field>
        <a className="btn-ghost ml-auto" href={finExport({ type: "budget", period })}><Download size={14} /> CSV</a>
        {has("finance.manage") && <button className="btn-primary" onClick={save}>{t("save")}</button>}
      </div>
      {msg && <p className="text-sm text-muted">{msg}</p>}
      {(bva.error || bud.error) && <QueryError error={bva.error ?? bud.error} />}
      {!bva.data || !lists.data ? <Skeleton className="h-60" /> : (
        <div className="card overflow-x-auto"><table className="w-full min-w-[640px] text-sm">
          <thead><tr className="border-b border-line/60 text-right text-[11px] uppercase text-muted"><th className="px-4 py-3 text-left">{t("f.category")}</th><th>{t("bud.budget")} ({bva.data.baseCurrency})</th><th>{t("bud.actual")}</th><th>{t("bud.diff")}</th><th className="px-4">Δ%</th></tr></thead>
          <tbody>{lists.data.categories.filter((c) => c.active).map((c) => {
            const a = actual.get(c.id);
            const bad = a ? (c.kind === "revenue" ? a.diff < 0 : a.diff > 0) : false;
            return <tr key={c.id} className="border-b border-line/40 text-right tabular-nums"><td className="px-4 py-2 text-left">{c.code} {catName(c, locale)}</td>
              <td><input className="input w-32 text-right" type="number" min={0} step="0.01" disabled={!has("finance.manage")} value={vals[c.id] ?? ""} onChange={(e) => setVals({ ...vals, [c.id]: e.target.value })} /></td>
              <td>{n2(a?.actual ?? 0)}</td><td className={bad && a?.budget ? "text-red-300" : ""}>{n2(a?.diff ?? 0)}</td><td className="px-4">{a?.diffPct === null || a?.diffPct === undefined ? "—" : `${a.diffPct}%`}</td></tr>;
          })}</tbody>
          <tfoot><tr className="font-medium tabular-nums"><td className="px-4 py-2">{t("dre.net")}</td><td className="text-right">{n2(bva.data.totals.budgetNet)}</td><td className="text-right">{n2(bva.data.totals.actualNet)}</td><td colSpan={2} /></tr></tfoot>
        </table></div>
      )}
    </div>
  );
}
