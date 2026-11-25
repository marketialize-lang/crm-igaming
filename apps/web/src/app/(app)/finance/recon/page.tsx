"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Upload, Wand2 } from "lucide-react";
import { fin, n2 } from "@/lib/finance";
import { useErrText, useHas } from "@/components/money-common";
import { Empty, Field, Pill, QueryError, Skeleton, useLists, useRefresh } from "../parts";

export default function ReconPage() {
  const t = useTranslations("finance");
  const err = useErrText();
  const has = useHas();
  const refresh = useRefresh();
  const lists = useLists();
  const [accountId, setAccountId] = useState("");
  const [status, setStatus] = useState("pending");
  const [csv, setCsv] = useState("");
  const [msg, setMsg] = useState("");
  const acc = accountId || lists.data?.accounts.find((a) => a.active)?.id || "";
  const q = useQuery({ queryKey: ["fin-recon", acc, status], queryFn: () => fin.reconLines(acc, status), enabled: !!acc });
  const run = (p: Promise<unknown>, ok?: (r: never) => string) => { setMsg(""); p.then((r) => { if (ok) setMsg((ok as (x: unknown) => string)(r)); refresh(); }).catch((e) => setMsg(err(e))); };
  return (
    <div className="space-y-4" data-tour="fin-recon">
      <p className="text-sm text-muted">{t("rec.note")}</p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t("f.account")}><select className="input" value={acc} onChange={(e) => setAccountId(e.target.value)}>{lists.data?.accounts.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select></Field>
        <Field label={t("f.status")}><select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>{["pending", "matched", "ignored"].map((s) => <option key={s} value={s}>{t(`rec.st.${s}`)}</option>)}</select></Field>
        {has("finance.manage") && <button className="btn-ghost" disabled={!acc} onClick={() => run(fin.reconAuto(acc), (r) => t("rec.autoDone", { n: (r as { matched: number }).matched }))}><Wand2 size={14} /> {t("rec.auto")}</button>}
      </div>
      {has("finance.manage") && (
        <div className="card space-y-2 p-4"><h3 className="font-display text-lg">{t("rec.import")}</h3>
          <input type="file" accept=".csv,text/csv,text/plain" className="text-sm" onChange={(e) => e.target.files?.[0]?.text().then(setCsv)} />
          <textarea className="input h-24 font-mono text-xs" placeholder="date;description;amount" value={csv} onChange={(e) => setCsv(e.target.value)} />
          <button className="btn-primary" disabled={!csv || !acc} onClick={() => run(fin.reconImport({ accountId: acc, csv }).then((r) => { setCsv(""); return r; }), (r) => t("rec.imported", r as { imported: number; duplicates: number; rejected: number }))}><Upload size={14} /> {t("rec.importBtn")}</button></div>
      )}
      {msg && <p className="text-sm text-muted">{msg}</p>}
      {q.error && <QueryError error={q.error} />}
      {q.isLoading && <Skeleton className="h-40" />}
      {q.data && (q.data.items.length === 0 ? <Empty>{t("empty")}</Empty> : (
        <div className="card divide-y divide-line/40">{q.data.items.map((l) => (
          <div key={l.id} className="space-y-1 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><span><span className="text-muted">{l.date}</span> · {l.description}</span><span className={`font-display text-lg tabular-nums ${Number(l.amount) < 0 ? "text-red-300" : "text-green-300"}`}>{n2(l.amount)}</span></div>
            {status === "pending" && has("finance.manage") && (
              <div className="flex flex-wrap items-center gap-2">
                {l.suggestions.map((s) => <button key={s.id} className="btn-ghost px-2 py-1 text-xs" onClick={() => run(fin.reconMatch(l.id, s.kind === "entry" ? { entryId: s.id } : { settlementId: s.id }))}><Pill tone={s.score >= 85 ? "green" : "yellow"}>{s.score}</Pill> {s.description} · {s.date} · {n2(s.amount)}</button>)}
                {l.suggestions.length === 0 && <span className="text-xs text-muted">{t("rec.noSuggestion")}</span>}
                <button className="btn-ghost ml-auto px-2 py-1 text-xs" onClick={() => run(fin.reconSet(l.id, "ignore"))}>{t("rec.ignore")}</button>
              </div>)}
            {status !== "pending" && has("finance.manage") && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => run(fin.reconSet(l.id, "unmatch"))}>{t("rec.unmatch")}</button>}
          </div>))}</div>))}
    </div>
  );
}
