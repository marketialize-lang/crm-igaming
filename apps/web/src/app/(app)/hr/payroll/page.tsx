"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Fragment, useState } from "react";
import { Download, FileText, Lock, Unlock, Calculator, Trash2 } from "lucide-react";
import { hr, hrLinks, num2, thisMonth } from "@/lib/hr";
import { useApp } from "@/components/providers";
import { Empty, Modal, Skeleton } from "@/components/ui";
import { Field, Pill, QueryError, Stat } from "@/components/p2";
import { useErrText } from "@/components/money-common";

export default function PayrollPage() {
  const { user } = useApp();
  return (user.permissions as string[]).includes("hr.manage") ? <Manager /> : <MyPayslips />;
}

function MyPayslips() {
  const t = useTranslations("hr");
  const { locale } = useApp();
  const me = useQuery({ queryKey: ["hr-me"], queryFn: hr.me });
  const [period, setPeriod] = useState(thisMonth());
  if (!me.data) return <Empty>{t("clock.noEmployee")}</Empty>;
  return (
    <div className="card space-y-3 p-5" data-tour="hr-my-payslips">
      <h3 className="font-display text-xl">{t("pay.mine")}</h3>
      <p className="text-sm text-muted">{t("pay.mineNote")}</p>
      <div className="flex items-center gap-2">
        <input type="month" className="input w-auto" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} />
        <a className="btn-primary" target="_blank" rel="noreferrer" href={hrLinks.payslip(me.data.id, period, locale)}><FileText size={14} /> {t("pay.payslip")}</a>
      </div>
    </div>
  );
}

const LINE = (t: ReturnType<typeof useTranslations>, l: { key: string; label: string }) => (["salary", "overtime", "night", "commission", "absence", "late"].includes(l.key) ? t(`pay.line.${l.key}`) : l.label);

function Manager() {
  const t = useTranslations("hr");
  const err = useErrText();
  const qc = useQueryClient();
  const { locale } = useApp();
  const [period, setPeriod] = useState(thisMonth());
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [reopen, setReopen] = useState<string | null>(null);
  const [man, setMan] = useState({ employeeId: "", kind: "bonus", label: "", amount: "" });
  const q = useQuery({ queryKey: ["hr-payroll", period], queryFn: () => hr.payroll(period) });
  const manual = useQuery({ queryKey: ["hr-manual", period], queryFn: () => hr.manual(period) });
  const emps = useQuery({ queryKey: ["hr-employees"], queryFn: hr.employees });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["hr-payroll"] }); qc.invalidateQueries({ queryKey: ["hr-manual"] }); };
  const calc = act(() => hr.calculate(period), refresh, setMsg, err);
  const close = act(() => hr.close(period), refresh, setMsg, err);
  const reop = act(() => hr.reopen(period, reopen ?? ""), () => { setReopen(null); refresh(); }, setMsg, err);
  const addMan = act(() => hr.addManual({ ...man, period, amount: Number(man.amount) }), () => { setMan({ ...man, label: "", amount: "" }); refresh(); }, setMsg, err);
  const d = q.data;
  const closed = d?.payroll?.status === "closed";
  return (
    <div className="space-y-4" data-tour="hr-payroll">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <input type="month" className="input w-auto" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} />
        <div className="flex flex-wrap gap-2" data-tour="hr-payroll-actions">
          {!closed && <button className="btn-ghost" onClick={() => calc()} data-tour="hr-calc"><Calculator size={14} /> {t("pay.calc")}</button>}
          {!closed && <button className="btn-primary" onClick={() => confirm(t("pay.closeConfirm")) && close()}><Lock size={14} /> {t("pay.close")}</button>}
          {closed && <button className="btn-ghost" onClick={() => { setReopen(""); setMsg(""); }}><Unlock size={14} /> {t("pay.reopen")}</button>}
          {d?.payroll && <a className="btn-ghost" href={hrLinks.payroll(period, locale)}><Download size={14} /> CSV</a>}
        </div>
      </div>
      {msg && <p className="text-sm text-red-300">{msg}</p>}
      {q.isLoading && <Skeleton className="h-60" />}
      {q.error && <QueryError error={q.error} />}
      {d && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label={t("pay.status")} value={<Pill tone={closed ? "green" : "yellow"}>{d.payroll ? t(`pay.st.${d.payroll.status}`) : t("pay.notCalculated")}</Pill>} sub={d.payroll ? `${t("pay.revision")} ${d.payroll.revision}` : undefined} />
            <Stat label={t("pay.totalBase")} value={num2(d.payroll?.totalBase ?? 0, d.baseCurrency)} accent />
            <Stat label={t("pay.employees")} value={d.lines.length} />
          </div>
          <div className="card overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead><tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">{t("emp.name")}</th><th className="font-medium">{t("emp.currency")}</th><th className="text-right font-medium">{t("pay.gross")}</th><th className="text-right font-medium">{t("pay.deductions")}</th>
                <th className="text-right font-medium">{t("pay.net")}</th><th className="text-right font-medium">{t("pay.netBase")}</th><th className="px-5" />
              </tr></thead>
              <tbody>{d.lines.map((l) => (
                <Fragment key={l.employeeId}>
                  <tr className="cursor-pointer border-b border-line/40" onClick={() => setOpen(open === l.employeeId ? null : l.employeeId)}>
                    <td className="px-5 py-3 font-medium">{l.name} {l.warnings.map((w) => <Pill key={w} tone="red">{t(`pay.warn.${w}`)}</Pill>)}</td><td>{l.currency}</td>
                    <td className="text-right tabular-nums">{num2(l.gross)}</td><td className="text-right tabular-nums">{num2(l.deductions)}</td>
                    <td className="text-right font-display text-xl text-accent">{num2(l.net)}</td><td className="text-right tabular-nums">{num2(l.netBase, d.baseCurrency)}</td>
                    <td className="whitespace-nowrap px-5 text-right"><a className="btn-ghost px-2 py-1 text-xs" target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} href={hrLinks.payslip(l.employeeId, period, locale)}><FileText size={13} /> {t("pay.payslip")}</a></td>
                  </tr>
                  {open === l.employeeId && (
                    <tr className="border-b border-line/40 bg-white/[0.02]"><td colSpan={7} className="px-5 py-3">
                      <div className="grid gap-6 sm:grid-cols-2">
                        <div><h4 className="mb-1 text-xs uppercase text-muted">{t("pay.earnings")}</h4>{l.earnings.map((x) => <div key={x.key} className="flex justify-between"><span>{LINE(t, x)}</span><span className="tabular-nums">{num2(x.amount)}</span></div>)}</div>
                        <div><h4 className="mb-1 text-xs uppercase text-muted">{t("pay.deductions")}</h4>{l.deductionLines.map((x) => <div key={x.key} className="flex justify-between"><span>{LINE(t, x)}</span><span className="tabular-nums">{num2(x.amount)}</span></div>)}</div>
                      </div>
                    </td></tr>
                  )}
                </Fragment>
              ))}</tbody>
            </table>
            {d.lines.length === 0 && <div className="p-4"><Empty>{t("pay.empty")}</Empty></div>}
          </div>
          {!closed && (
            <div className="card p-4" data-tour="hr-manual">
              <h3 className="mb-2 font-display text-xl">{t("pay.manual")}</h3>
              <form className="grid grid-cols-2 items-end gap-2 sm:grid-cols-5" onSubmit={(e) => { e.preventDefault(); addMan(); }}>
                <Field label={t("emp.name")}><select className="input" required value={man.employeeId} onChange={(e) => setMan({ ...man, employeeId: e.target.value })}><option value="" />{emps.data?.items.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
                <Field label={t("pay.kind")}><select className="input" value={man.kind} onChange={(e) => setMan({ ...man, kind: e.target.value })}>{["bonus", "other_earning", "advance", "other_deduction"].map((k) => <option key={k} value={k}>{t(`pay.manualKind.${k}`)}</option>)}</select></Field>
                <Field label={t("pay.label")}><input className="input" required value={man.label} onChange={(e) => setMan({ ...man, label: e.target.value })} /></Field>
                <Field label={t("pay.amount")}><input className="input" type="number" step="0.01" min="0.01" required value={man.amount} onChange={(e) => setMan({ ...man, amount: e.target.value })} /></Field>
                <button className="btn-primary">{t("add")}</button>
              </form>
              <ul className="mt-3 divide-y divide-line/40 text-sm">{manual.data?.items.map((m) => (
                <li key={m.id} className="flex items-center justify-between py-1.5"><span>{m.employeeName} · {t(`pay.manualKind.${m.kind}`)} · {m.label}</span>
                  <span className="flex items-center gap-2 tabular-nums">{num2(m.amount)}<button className="text-muted hover:text-red-300" onClick={() => hr.delManual(m.id).then(refresh)} aria-label="remove"><Trash2 size={14} /></button></span></li>
              ))}</ul>
            </div>
          )}
        </>
      )}
      <Modal open={reopen !== null} onClose={() => setReopen(null)} title={t("pay.reopen")}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); reop(); }}>
          <p className="text-sm text-muted">{t("pay.reopenNote")}</p>
          <Field label={t("clock.reason")}><textarea className="input" required minLength={3} rows={3} value={reopen ?? ""} onChange={(e) => setReopen(e.target.value)} /></Field>
          {msg && <p className="text-sm text-red-300">{msg}</p>}
          <div className="flex justify-end"><button className="btn-primary">{t("pay.reopen")}</button></div>
        </form>
      </Modal>
    </div>
  );
}

/** Mutacao simples sem estado proprio: executa, trata o erro e atualiza. */
function act(fn: () => Promise<unknown>, onOk: () => void, setMsg: (s: string) => void, err: (e: unknown) => string) {
  return () => { setMsg(""); fn().then(onOk).catch((e) => setMsg(err(e))); };
}
