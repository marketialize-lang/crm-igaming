"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { KeyRound, Pencil, Plus, CalendarOff } from "lucide-react";
import { hr, type HrEmployee } from "@/lib/hr";
import { ds } from "@/lib/data";
import { useApp } from "@/components/providers";
import { Empty, Modal, Skeleton } from "@/components/ui";
import { Field, Pill, QueryError } from "@/components/p2";
import { useErrText } from "@/components/money-common";

const EMPTY = { code: "", name: "", document: "", jobTitle: "", sector: "", country: "", currency: "BRL", contractType: "", hireDate: new Date().toISOString().slice(0, 10), terminationDate: "", salaryAmount: "0", salaryBasis: "month", timezone: "America/Sao_Paulo", scheduleId: "", userId: "", bankOpeningMin: "0", status: "active", brandIds: [] as string[] };

export default function EmployeesPage() {
  const t = useTranslations("hr");
  const err = useErrText();
  const qc = useQueryClient();
  const { user, brands } = useApp();
  const manage = (user.permissions as string[]).includes("hr.manage");
  const list = useQuery({ queryKey: ["hr-employees"], queryFn: hr.employees });
  const sch = useQuery({ queryKey: ["hr-schedules"], queryFn: hr.schedules });
  const users = useQuery({ queryKey: ["users"], queryFn: () => ds.listUsers(), enabled: manage });
  const [edit, setEdit] = useState<{ id: string | null; f: typeof EMPTY } | null>(null);
  const [pin, setPin] = useState<{ name: string; pin: string } | null>(null);
  const [occ, setOcc] = useState<HrEmployee | null>(null);
  const [occF, setOccF] = useState({ kind: "falta", from: "", to: "", paid: false, note: "" });
  const [msg, setMsg] = useState("");

  const open = async (e: HrEmployee | null) => {
    if (!e) return setEdit({ id: null, f: { ...EMPTY } });
    const full = manage ? await hr.employee(e.id) : e;
    setEdit({ id: e.id, f: { ...EMPTY, code: full.code, name: full.name, document: full.document ?? "", jobTitle: full.jobTitle ?? "", sector: full.sector ?? "", country: full.country ?? "", currency: full.currency, contractType: full.contractType ?? "", hireDate: full.hireDate, terminationDate: full.terminationDate ?? "", salaryAmount: String(full.salaryAmount ?? 0), salaryBasis: full.salaryBasis ?? "month", timezone: full.timezone, scheduleId: full.scheduleId ?? "", userId: full.userId ?? "", bankOpeningMin: String(full.bankOpeningMin ?? 0), status: full.status, brandIds: full.brandIds } });
  };
  const save = useMutation({
    mutationFn: () => {
      const f = edit!.f;
      return hr.saveEmployee(edit!.id, {
        code: f.code, name: f.name, document: f.document || null, jobTitle: f.jobTitle || null, sector: f.sector || null, country: f.country || null, currency: f.currency.toUpperCase(),
        contractType: f.contractType || null, hireDate: f.hireDate, terminationDate: f.terminationDate || null, salaryAmount: Number(f.salaryAmount), salaryBasis: f.salaryBasis,
        timezone: f.timezone, scheduleId: f.scheduleId || null, userId: f.userId || null, bankOpeningMin: Number(f.bankOpeningMin) || 0, status: f.status, brandIds: f.brandIds,
      });
    },
    onSuccess: () => { setEdit(null); setMsg(""); qc.invalidateQueries({ queryKey: ["hr-employees"] }); },
    onError: (e) => setMsg(err(e)),
  });
  const genPin = useMutation({ mutationFn: (e: HrEmployee) => hr.setPin(e.id).then((r) => ({ name: e.name, pin: r.pin })), onSuccess: (r) => { setPin(r); qc.invalidateQueries({ queryKey: ["hr-employees"] }); }, onError: (e) => setMsg(err(e)) });
  const addOcc = useMutation({
    mutationFn: () => hr.addOccurrence({ employeeId: occ!.id, kind: occF.kind, from: occF.from, to: occF.to || occF.from, paid: occF.paid, note: occF.note || null }),
    onSuccess: () => { setOcc(null); setMsg(""); qc.invalidateQueries({ queryKey: ["hr-occ"] }); }, onError: (e) => setMsg(err(e)),
  });
  const set = (k: keyof typeof EMPTY, v: string) => setEdit((s) => (s ? { ...s, f: { ...s.f, [k]: v } } : s));
  const f = edit?.f;

  return (
    <div className="space-y-4" data-tour="hr-employees">
      {manage && <div className="flex justify-end"><button className="btn-primary" data-tour="hr-add-employee" onClick={() => open(null)}><Plus size={15} /> {t("emp.add")}</button></div>}
      {msg && <p className="text-sm text-red-300">{msg}</p>}
      {list.isLoading && <Skeleton className="h-60" />}
      {list.error && <QueryError error={list.error} />}
      {list.data && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead><tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="px-5 py-3 font-medium">{t("emp.name")}</th><th className="px-2 py-3 font-medium">{t("emp.code")}</th><th className="px-2 py-3 font-medium">{t("emp.jobTitle")}</th>
              <th className="px-2 py-3 font-medium">{t("emp.sector")}</th><th className="px-2 py-3 font-medium">{t("emp.country")}</th>
              {manage && <th className="px-2 py-3 text-right font-medium">{t("emp.salary")}</th>}<th className="px-2 py-3 font-medium">{t("emp.status")}</th><th className="px-5 py-3" />
            </tr></thead>
            <tbody>
              {list.data.items.map((e) => (
                <tr key={e.id} className="border-b border-line/40">
                  <td className="px-5 py-3 font-medium">{e.name}</td><td className="px-2 py-3">{e.code}</td><td className="px-2 py-3">{e.jobTitle ?? "—"}</td><td className="px-2 py-3">{e.sector ?? "—"}</td><td className="px-2 py-3">{e.country ?? "—"}</td>
                  {manage && <td className="px-2 py-3 text-right">{(e.salaryAmount ?? 0).toFixed(2)} {e.currency} <span className="text-muted">/ {t(`basis.${e.salaryBasis ?? "month"}`)}</span></td>}
                  <td className="px-2 py-3"><Pill tone={e.status === "active" ? "green" : "gray"}>{t(`status.${e.status}`)}</Pill></td>
                  <td className="whitespace-nowrap px-5 py-3 text-right">
                    <button className="btn-ghost px-2 py-1 text-xs" onClick={() => { setOcc(e); setOccF({ kind: "falta", from: "", to: "", paid: false, note: "" }); }}><CalendarOff size={13} /> {t("emp.occurrence")}</button>{" "}
                    {manage && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => genPin.mutate(e)}><KeyRound size={13} /> PIN</button>}{" "}
                    {manage && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => open(e)}><Pencil size={13} /> {t("edit")}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.data.items.length === 0 && <div className="p-4"><Empty>{t("emp.empty")}</Empty></div>}
        </div>
      )}

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? t("emp.edit") : t("emp.add")} wide>
        {f && (
          <form className="grid grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <Field label={t("emp.name")}><input className="input" required value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
            <Field label={t("emp.code")} hint={t("emp.codeHint")}><input className="input" required value={f.code} onChange={(e) => set("code", e.target.value)} /></Field>
            <Field label={t("emp.document")} hint={t("emp.documentHint")}><input className="input" value={f.document} onChange={(e) => set("document", e.target.value)} autoComplete="off" /></Field>
            <Field label={t("emp.contract")}><input className="input" value={f.contractType} onChange={(e) => set("contractType", e.target.value)} /></Field>
            <Field label={t("emp.jobTitle")}><input className="input" value={f.jobTitle} onChange={(e) => set("jobTitle", e.target.value)} /></Field>
            <Field label={t("emp.sector")}><input className="input" value={f.sector} onChange={(e) => set("sector", e.target.value)} /></Field>
            <Field label={t("emp.country")}><input className="input" maxLength={2} placeholder="BR" value={f.country} onChange={(e) => set("country", e.target.value.toUpperCase())} /></Field>
            <Field label={t("emp.currency")}><input className="input" required maxLength={3} value={f.currency} onChange={(e) => set("currency", e.target.value.toUpperCase())} /></Field>
            <Field label={t("emp.salary")}><input className="input" type="number" min={0} step="0.01" value={f.salaryAmount} onChange={(e) => set("salaryAmount", e.target.value)} /></Field>
            <Field label={t("emp.basis")}>
              <select className="input" value={f.salaryBasis} onChange={(e) => set("salaryBasis", e.target.value)}>{["month", "day", "hour"].map((b) => <option key={b} value={b}>{t(`basis.${b}`)}</option>)}</select>
            </Field>
            <Field label={t("emp.hire")}><input className="input" type="date" required value={f.hireDate} onChange={(e) => set("hireDate", e.target.value)} /></Field>
            <Field label={t("emp.termination")}><input className="input" type="date" value={f.terminationDate} onChange={(e) => set("terminationDate", e.target.value)} /></Field>
            <Field label={t("emp.timezone")} hint={t("emp.timezoneHint")}><input className="input" required value={f.timezone} onChange={(e) => set("timezone", e.target.value)} /></Field>
            <Field label={t("emp.schedule")}>
              <select className="input" value={f.scheduleId} onChange={(e) => set("scheduleId", e.target.value)}><option value="">{t("emp.noSchedule")}</option>{sch.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            </Field>
            <Field label={t("emp.user")} hint={t("emp.userHint")}>
              <select className="input" value={f.userId} onChange={(e) => set("userId", e.target.value)}><option value="">—</option>{users.data?.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}</select>
            </Field>
            <Field label={t("emp.bankOpening")} hint={t("emp.bankOpeningHint")}><input className="input" type="number" value={f.bankOpeningMin} onChange={(e) => set("bankOpeningMin", e.target.value)} /></Field>
            <Field label={t("emp.status")}>
              <select className="input" value={f.status} onChange={(e) => set("status", e.target.value)}>{["active", "inactive", "terminated"].map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}</select>
            </Field>
            <Field label={t("emp.brands")} className="sm:col-span-2">
              <div className="flex flex-wrap gap-3 text-sm">{brands.map((b) => (
                <label key={b.id} className="flex items-center gap-1.5"><input type="checkbox" checked={f.brandIds.includes(b.id)} onChange={(e) => setEdit({ ...edit!, f: { ...f, brandIds: e.target.checked ? [...f.brandIds, b.id] : f.brandIds.filter((x) => x !== b.id) } })} />{b.name}</label>
              ))}</div>
            </Field>
            {msg && <p className="text-sm text-red-300 sm:col-span-2">{msg}</p>}
            <div className="flex justify-end gap-2 sm:col-span-2"><button type="button" className="btn-ghost" onClick={() => setEdit(null)}>{t("cancel")}</button><button className="btn-primary" disabled={save.isPending}>{t("save")}</button></div>
          </form>
        )}
      </Modal>

      <Modal open={!!pin} onClose={() => setPin(null)} title="PIN">
        <p className="text-sm text-muted">{t("emp.pinNote", { name: pin?.name ?? "" })}</p>
        <p className="my-4 text-center font-display text-5xl tracking-widest text-accent">{pin?.pin}</p>
      </Modal>

      <Modal open={!!occ} onClose={() => setOcc(null)} title={`${t("emp.occurrence")} — ${occ?.name ?? ""}`}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); addOcc.mutate(); }}>
          <Field label={t("occ.kind")}><select className="input" value={occF.kind} onChange={(e) => setOccF({ ...occF, kind: e.target.value, paid: e.target.value !== "falta" })}>{["falta", "atestado", "ferias", "folga", "outro"].map((k) => <option key={k} value={k}>{t(`occ.${k}`)}</option>)}</select></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("occ.from")}><input className="input" type="date" required value={occF.from} onChange={(e) => setOccF({ ...occF, from: e.target.value })} /></Field>
            <Field label={t("occ.to")}><input className="input" type="date" value={occF.to} onChange={(e) => setOccF({ ...occF, to: e.target.value })} /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={occF.paid} onChange={(e) => setOccF({ ...occF, paid: e.target.checked })} />{t("occ.paid")}</label>
          <Field label={t("occ.note")}><input className="input" value={occF.note} onChange={(e) => setOccF({ ...occF, note: e.target.value })} /></Field>
          {msg && <p className="text-sm text-red-300">{msg}</p>}
          <div className="flex justify-end"><button className="btn-primary" disabled={addOcc.isPending}>{t("save")}</button></div>
        </form>
      </Modal>
    </div>
  );
}
