"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Download, Plus } from "lucide-react";
import { fin, finExport, catName, n2, type Dir, type FinEntry } from "@/lib/finance";
import { Empty, Modal, Skeleton } from "@/components/ui";
import { Field, Pill, QueryError, Stat, type Tone } from "@/components/p2";
import { useErrText, useHas } from "@/components/money-common";
import { useApp } from "@/components/providers";

export const today = () => new Date().toISOString().slice(0, 10);
export const month = () => today().slice(0, 7);
export const STATUS_TONE: Record<string, Tone> = { open: "gray", partial: "yellow", overdue: "red", paid: "green", canceled: "gray" };
export { Stat, QueryError, Field, Skeleton, Empty, Pill };

export function useLists() { return useQuery({ queryKey: ["fin-lists"], queryFn: fin.lists, staleTime: 30_000 }); }
export function useRefresh() { const qc = useQueryClient(); return () => qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("fin-") }); }

export function NewEntry({ dir, open, onClose }: { dir: Dir | null; open: boolean; onClose: () => void }) {
  const t = useTranslations("finance");
  const err = useErrText();
  const refresh = useRefresh();
  const { locale, baseCurrency } = useApp();
  const lists = useLists();
  const [msg, setMsg] = useState("");
  const [f, setF] = useState({ direction: (dir ?? "out") as Dir, description: "", categoryId: "", amount: "", currency: "", dueDate: today(), installments: "1", partyId: "", costCenterId: "", accountId: "", paid: false, recurring: false, frequency: "monthly", endDate: "" });
  const kinds = f.direction === "in" ? ["revenue", "cost", "expense"] : ["cost", "expense", "revenue"];
  const cats = (lists.data?.categories ?? []).filter((c) => c.active).sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || a.sort - b.sort);
  const submit = () => {
    setMsg("");
    const base = { direction: dir ?? f.direction, description: f.description, categoryId: f.categoryId || cats[0]?.id, amount: Number(f.amount), currency: f.currency || undefined, partyId: f.partyId || null, costCenterId: f.costCenterId || null, accountId: f.accountId || null };
    const p = f.recurring
      ? fin.addRecurrence({ ...base, frequency: f.frequency, intervalN: 1, startDate: f.dueDate, endDate: f.endDate || null })
      : fin.addEntry({ ...base, dueDate: f.paid ? null : f.dueDate, competenceDate: f.dueDate, installments: Number(f.installments), paidOn: f.paid ? f.dueDate : null });
    p.then(() => { refresh(); onClose(); }).catch((e) => setMsg(err(e)));
  };
  return (
    <Modal open={open} onClose={onClose} title={t(dir === "in" ? "new.in" : dir === "out" ? "new.out" : "new.any")} wide>
      <form className="grid grid-cols-2 gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); submit(); }} data-tour="fin-new-form">
        {!dir && <Field label={t("f.direction")}><select className="input" value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value as Dir })}><option value="out">{t("dir.out")}</option><option value="in">{t("dir.in")}</option></select></Field>}
        <Field label={t("f.description")} className="col-span-2"><input className="input" required value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label={t("f.category")}><select className="input" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>{cats.map((c) => <option key={c.id} value={c.id}>{c.code} {catName(c, locale)}</option>)}</select></Field>
        <Field label={t("f.amount")}><input className="input" type="number" step="0.01" min="0.01" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label={t("f.currency")} hint={baseCurrency}><input className="input" maxLength={10} placeholder={baseCurrency} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></Field>
        <Field label={f.recurring ? t("f.start") : t("f.due")}><input className="input" type="date" required value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        {!f.recurring && !f.paid && <Field label={t("f.installments")}><input className="input" type="number" min={1} max={120} value={f.installments} onChange={(e) => setF({ ...f, installments: e.target.value })} /></Field>}
        <Field label={t("f.party")}><select className="input" value={f.partyId} onChange={(e) => setF({ ...f, partyId: e.target.value })}><option value="" />{lists.data?.parties.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label={t("f.costCenter")}><select className="input" value={f.costCenterId} onChange={(e) => setF({ ...f, costCenterId: e.target.value })}><option value="" />{lists.data?.costCenters.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label={t("f.account")}><select className="input" required={f.paid} value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}><option value="" />{lists.data?.accounts.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.currency})</option>)}</select></Field>
        <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" checked={f.paid} disabled={f.recurring} onChange={(e) => setF({ ...f, paid: e.target.checked })} />{t("f.paidNow")}</label>
        <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" checked={f.recurring} disabled={f.paid} onChange={(e) => setF({ ...f, recurring: e.target.checked })} />{t("f.recurring")}</label>
        {f.recurring && <><Field label={t("f.frequency")}><select className="input" value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })}>{["weekly", "monthly", "yearly"].map((x) => <option key={x} value={x}>{t(`freq.${x}`)}</option>)}</select></Field>
          <Field label={t("f.end")}><input className="input" type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field></>}
        {msg && <p className="col-span-full text-sm text-red-300">{msg}</p>}
        <div className="col-span-full flex justify-end"><button className="btn-primary">{t("save")}</button></div>
      </form>
    </Modal>
  );
}

export function EntryList({ dir, dateField = "due", showSource = false }: { dir?: Dir; dateField?: "due" | "competence"; showSource?: boolean }) {
  const t = useTranslations("finance");
  const err = useErrText();
  const has = useHas();
  const { locale } = useApp();
  const refresh = useRefresh();
  const lists = useLists();
  const [status, setStatus] = useState(dir ? "open" : "");
  const [from, setFrom] = useState(""), [to, setTo] = useState(""), [search, setSearch] = useState("");
  const [add, setAdd] = useState(false);
  const [settle, setSettle] = useState<FinEntry | null>(null);
  const [sf, setSf] = useState({ amount: "", paidOn: today(), accountId: "" });
  const [msg, setMsg] = useState("");
  const params = { direction: dir, status, from, to, q: search, dateField, limit: 500 };
  const q = useQuery({ queryKey: ["fin-entries", params], queryFn: () => fin.entries(params) });
  const doSettle = () => { setMsg(""); fin.settle(settle!.id, { amount: sf.amount ? Number(sf.amount) : undefined, paidOn: sf.paidOn, accountId: sf.accountId || null }).then(() => { setSettle(null); refresh(); }).catch((e) => setMsg(err(e))); };
  return (
    <div className="space-y-4" data-tour={`fin-list-${dir ?? "all"}`}>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t("f.status")}><select className="input" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("st.all")}</option>{["open", "partial", "overdue", "paid", "canceled"].map((s) => <option key={s} value={s}>{t(`st.${s}`)}</option>)}</select></Field>
        <Field label={t("f.from")}><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label={t("f.to")}><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label={t("f.search")}><input className="input" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
        <div className="ml-auto flex gap-2">
          <a className="btn-ghost" href={finExport({ type: dir === "out" ? "payables" : dir === "in" ? "receivables" : "entries", status, from, to, q: search, dateField })}><Download size={14} /> CSV</a>
          {has("finance.manage") && <button className="btn-primary" onClick={() => setAdd(true)} data-tour="fin-new"><Plus size={14} /> {t("new.btn")}</button>}
        </div>
      </div>
      {q.isLoading && <Skeleton className="h-60" />}
      {q.error && <QueryError error={q.error} />}
      {q.data && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Stat label={t("total")} value={n2(q.data.totalBase, q.data.baseCurrency)} sub={`${q.data.total}`} accent /><Stat label={t("remaining")} value={n2(q.data.remainingBase, q.data.baseCurrency)} /></div>
          <div className="card overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead><tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
                <th className="px-4 py-3 font-medium">{t("f.description")}</th><th className="font-medium">{t("f.category")}</th><th className="font-medium">{t("f.due")}</th><th className="text-right font-medium">{t("f.amount")}</th>
                <th className="text-right font-medium">{t("remaining")}</th><th className="font-medium">{t("f.status")}</th>{showSource && <th className="font-medium">{t("f.source")}</th>}<th className="px-4" />
              </tr></thead>
              <tbody>{q.data.items.map((e) => (
                <tr key={e.id} className="border-b border-line/40">
                  <td className="px-4 py-2.5"><span className="font-medium">{e.description}</span>{e.partyName && <span className="text-muted"> · {e.partyName}</span>}</td>
                  <td>{catName({ name: e.categoryName, names: e.categoryNames }, locale)}</td><td>{(dateField === "competence" ? e.competenceDate : e.dueDate) ?? "—"}</td>
                  <td className="text-right tabular-nums">{n2(e.amount, e.currency)}{e.direction === "in" ? " +" : ""}</td><td className="text-right tabular-nums">{n2(e.remaining)}</td>
                  <td><Pill tone={STATUS_TONE[e.status]}>{t(`st.${e.status}`)}</Pill></td>
                  {showSource && <td className="text-muted">{e.source ? t(`src.${e.source}`) : t("src.manual")}</td>}
                  <td className="whitespace-nowrap px-4 text-right">{has("finance.manage") && e.status !== "paid" && e.status !== "canceled" && e.source !== "game" && e.source !== "messages" && (
                    <><button className="btn-ghost px-2 py-1 text-xs" onClick={() => { setSettle(e); setSf({ amount: "", paidOn: today(), accountId: e.accountId ?? "" }); setMsg(""); }}>{t(e.direction === "in" ? "receive" : "pay")}</button>
                      {" "}<button className="btn-ghost px-2 py-1 text-xs" onClick={() => confirm(t("cancelConfirm")) && fin.cancel(e.id).then(refresh).catch((x) => alert(err(x)))}>{t("cancel")}</button></>)}</td>
                </tr>
              ))}</tbody>
            </table>
            {q.data.items.length === 0 && <div className="p-4"><Empty>{t("empty")}</Empty></div>}
          </div>
        </>
      )}
      <NewEntry dir={dir ?? null} open={add} onClose={() => setAdd(false)} />
      <Modal open={!!settle} onClose={() => setSettle(null)} title={settle ? t(settle.direction === "in" ? "receive" : "pay") + " · " + settle.description : ""}>
        {settle && <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); doSettle(); }}>
          <Field label={t("f.amount")} hint={`${t("remaining")}: ${n2(settle.remaining, settle.currency)}`}><input className="input" type="number" step="0.01" placeholder={settle.remaining} value={sf.amount} onChange={(e) => setSf({ ...sf, amount: e.target.value })} /></Field>
          <Field label={t("f.paidOn")}><input className="input" type="date" required value={sf.paidOn} onChange={(e) => setSf({ ...sf, paidOn: e.target.value })} /></Field>
          <Field label={t("f.account")} className="col-span-2"><select className="input" value={sf.accountId} onChange={(e) => setSf({ ...sf, accountId: e.target.value })}><option value="" />{lists.data?.accounts.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select></Field>
          {msg && <p className="col-span-2 text-sm text-red-300">{msg}</p>}
          <div className="col-span-2 flex justify-end"><button className="btn-primary">{t("confirm")}</button></div>
        </form>}
      </Modal>
    </div>
  );
}
