"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Download } from "lucide-react";
import { fin, finExport, n2 } from "@/lib/finance";
import { Field, QueryError, Skeleton, Stat, today, useLists } from "../parts";

const plus = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
export default function CashflowPage() {
  const t = useTranslations("finance");
  const lists = useLists();
  const [from, setFrom] = useState(plus(today(), -30)), [to, setTo] = useState(plus(today(), 60)), [group, setGroup] = useState("week"), [accountId, setAccountId] = useState("");
  const p = { from, to, group, accountId };
  const q = useQuery({ queryKey: ["fin-cashflow", p], queryFn: () => fin.cashflow(p) });
  const d = q.data, b = d?.baseCurrency;
  return (
    <div className="space-y-4" data-tour="fin-cashflow">
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t("f.from")}><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label={t("f.to")}><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label={t("cf.group")}><select className="input" value={group} onChange={(e) => setGroup(e.target.value)}>{["day", "week", "month"].map((g) => <option key={g} value={g}>{t(`cf.g.${g}`)}</option>)}</select></Field>
        <Field label={t("f.account")}><select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">{t("st.all")}</option>{lists.data?.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <a className="btn-ghost ml-auto" href={finExport({ type: "cashflow", ...p })}><Download size={14} /> CSV</a>
      </div>
      {q.error && <QueryError error={q.error} />}
      {!d ? <Skeleton className="h-60" /> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label={t("cf.opening")} value={n2(d.openingBalance, b)} /><Stat label={t("cf.realized")} value={n2(d.totals.realizedIn - d.totals.realizedOut, b)} />
            <Stat label={t("cf.forecast")} value={n2(d.totals.forecastIn - d.totals.forecastOut - d.totals.withdrawals, b)} /><Stat label={t("cf.closing")} value={n2(d.closingBalance, b)} accent />
          </div>
          <div className="card overflow-x-auto"><table className="w-full min-w-[760px] text-sm">
            <thead><tr className="border-b border-line/60 text-right text-[11px] uppercase tracking-wide text-muted"><th className="px-4 py-3 text-left font-medium">{t("f.month")}</th><th>{t("cf.rin")}</th><th>{t("cf.rout")}</th><th>{t("cf.fin")}</th><th>{t("cf.fout")}</th>{d.includeWithdrawalForecast && <th>{t("cf.wd")}</th>}<th>{t("cf.net")}</th><th className="px-4">{t("cf.balance")}</th></tr></thead>
            <tbody>{d.series.map((r) => <tr key={r.bucket} className="border-b border-line/40 text-right tabular-nums"><td className="px-4 py-2 text-left">{r.bucket}</td><td>{n2(r.realizedIn)}</td><td>{n2(r.realizedOut)}</td><td className="text-muted">{n2(r.forecastIn)}</td><td className="text-muted">{n2(r.forecastOut)}</td>
              {d.includeWithdrawalForecast && <td className="text-muted">{n2(r.withdrawals)}</td>}<td>{n2(r.net)}</td><td className={`px-4 ${r.balance < 0 ? "text-red-300" : ""}`}>{n2(r.balance)}</td></tr>)}</tbody>
          </table></div>
        </>
      )}
    </div>
  );
}
