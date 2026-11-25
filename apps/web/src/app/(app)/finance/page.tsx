"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { fin, n2 } from "@/lib/finance";
import { QueryError, Skeleton, Stat, Pill } from "./parts";

export default function SummaryPage() {
  const t = useTranslations("finance");
  const q = useQuery({ queryKey: ["fin-summary"], queryFn: fin.summary });
  if (q.error) return <QueryError error={q.error} />;
  const d = q.data;
  if (!d) return <Skeleton className="h-60" />;
  const b = d.baseCurrency;
  return (
    <div className="space-y-5" data-tour="fin-summary">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("sum.revenue")} value={n2(d.month.revenue, b)} sub={d.period} />
        <Stat label={t("sum.net")} value={n2(d.month.netProfit, b)} sub={d.month.marginPct !== null ? `${d.month.marginPct}%` : undefined} accent />
        <Stat label={t("sum.cash")} value={n2(d.cash.totalBase, b)} />
        <Stat label={t("sum.closed")} value={d.lastClosedPeriod ?? "—"} />
        <Stat label={t("tab.payables")} value={n2(d.payables.totalBase, b)} sub={`${d.payables.count}`} />
        <Stat label={t("tab.receivables")} value={n2(d.receivables.totalBase, b)} sub={`${d.receivables.count}`} />
        <Stat label={t("sum.overdue")} value={<Pill tone={d.alerts.overdue ? "red" : "green"}>{d.alerts.overdue}</Pill>} />
        <Stat label={t("sum.dueSoon", { days: d.alerts.alertDays })} value={<Pill tone={d.alerts.dueSoon ? "yellow" : "green"}>{d.alerts.dueSoon}</Pill>} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="card p-5"><h3 className="mb-2 font-display text-xl">{t("sum.trend")}</h3>
          <table className="w-full text-sm"><thead><tr className="text-left text-[11px] uppercase text-muted"><th>{t("f.month")}</th><th className="text-right">{t("dre.revenue")}</th><th className="text-right">{t("dre.net")}</th></tr></thead>
            <tbody>{d.trend.map((m) => <tr key={m.month} className="border-t border-line/40"><td className="py-1.5">{m.month}</td><td className="text-right tabular-nums">{n2(m.revenue)}</td><td className={`text-right tabular-nums ${m.netProfit < 0 ? "text-red-300" : ""}`}>{n2(m.netProfit)}</td></tr>)}</tbody></table>
          <Link className="mt-3 inline-block text-sm text-accent" href="/finance/dre">{t("tab.dre")} →</Link></div>
        <div className="card p-5"><h3 className="mb-2 font-display text-xl">{t("sum.accounts")}</h3>
          {d.cash.accounts.length === 0 ? <p className="text-sm text-muted">{t("sum.noAccounts")}</p> :
            <table className="w-full text-sm"><tbody>{d.cash.accounts.map((a) => <tr key={a.id} className="border-t border-line/40"><td className="py-1.5">{a.name}</td><td className="text-right tabular-nums">{n2(a.balance, a.currency)}</td><td className="text-right tabular-nums text-muted">{a.balanceBase === null ? t("noFx") : n2(a.balanceBase, b)}</td></tr>)}</tbody></table>}
          <Link className="mt-3 inline-block text-sm text-accent" href="/finance/cashflow">{t("tab.cashflow")} →</Link></div>
      </div>
    </div>
  );
}
