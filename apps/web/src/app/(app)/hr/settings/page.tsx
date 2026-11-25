"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { RefreshCw, Trash2 } from "lucide-react";
import { hr, type HrConfig, type PayItem } from "@/lib/hr";
import { CopyButton, Skeleton } from "@/components/ui";
import { Field, QueryError } from "@/components/p2";
import { useErrText } from "@/components/money-common";

const NUMS: (keyof HrConfig)[] = ["lateToleranceMin", "overtimeToleranceMin", "minBreakMin", "breakRequiredAfterMin", "maxSessionHours", "overtimeMultiplier", "nightPct", "absenceDeductPct", "lateDeductPct", "monthDivisorDays", "monthlyHours", "dailyHours"];

export default function HrSettingsPage() {
  const t = useTranslations("hr");
  const err = useErrText();
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["hr-config"], queryFn: hr.config });
  const items = useQuery({ queryKey: ["hr-items"], queryFn: hr.items });
  const [f, setF] = useState<HrConfig | null>(null);
  const [msg, setMsg] = useState("");
  const [item, setItem] = useState({ name: "", type: "deduction", calc: "pct_gross", value: "", country: "" });
  useEffect(() => { if (cfg.data) setF(cfg.data.config); }, [cfg.data]);
  const save = () => { setMsg(""); hr.setConfig(f!).then(() => { setMsg(t("saved")); qc.invalidateQueries({ queryKey: ["hr-config"] }); }).catch((e) => setMsg(err(e))); };
  const addItem = () => { setMsg(""); hr.saveItem(null, { name: item.name, type: item.type as PayItem["type"], calc: item.calc as PayItem["calc"], value: Number(item.value), country: item.country || null, active: true }).then(() => { setItem({ ...item, name: "", value: "" }); qc.invalidateQueries({ queryKey: ["hr-items"] }); }).catch((e) => setMsg(err(e))); };
  const url = typeof window !== "undefined" && cfg.data?.punchKey ? `${window.location.origin}/punch#k=${cfg.data.punchKey}` : "";
  if (cfg.error) return <QueryError error={cfg.error} />;
  if (!f) return <Skeleton className="h-60" />;
  const set = (k: keyof HrConfig, v: string | boolean) => setF({ ...f, [k]: typeof v === "string" && NUMS.includes(k) ? Number(v) : v } as HrConfig);
  return (
    <div className="space-y-5" data-tour="hr-settings">
      <div className="card p-5">
        <h3 className="mb-1 font-display text-xl">{t("set.rules")}</h3>
        <p className="mb-3 text-sm text-muted">{t("set.rulesNote")}</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {NUMS.map((k) => <Field key={k} label={t(`set.f.${k}`)} hint={t(`set.h.${k}`)}><input className="input" type="number" step="any" min={0} value={f[k] as number} onChange={(e) => set(k, e.target.value)} /></Field>)}
          <Field label={t("set.f.nightStart")}><input className="input" type="time" value={f.nightStart} onChange={(e) => set("nightStart", e.target.value)} /></Field>
          <Field label={t("set.f.nightEnd")}><input className="input" type="time" value={f.nightEnd} onChange={(e) => set("nightEnd", e.target.value)} /></Field>
          <Field label={t("set.f.overtimeMode")} hint={t("set.h.overtimeMode")}><select className="input" value={f.overtimeMode} onChange={(e) => set("overtimeMode", e.target.value)}><option value="pay">{t("set.mode.pay")}</option><option value="bank">{t("set.mode.bank")}</option></select></Field>
          <label className="flex items-center gap-2 pt-6 text-sm"><input type="checkbox" checked={f.autoDeductMinBreak} onChange={(e) => set("autoDeductMinBreak", e.target.checked)} />{t("set.f.autoDeductMinBreak")}</label>
        </div>
        <div className="mt-4 flex items-center justify-end gap-3">{msg && <span className="text-sm text-muted">{msg}</span>}<button className="btn-primary" onClick={save}>{t("save")}</button></div>
      </div>

      <div className="card p-5" data-tour="hr-items">
        <h3 className="mb-1 font-display text-xl">{t("set.items")}</h3>
        <p className="mb-3 text-sm text-muted">{t("set.itemsNote")}</p>
        <form className="grid grid-cols-2 items-end gap-2 sm:grid-cols-6" onSubmit={(e) => { e.preventDefault(); addItem(); }}>
          <Field label={t("pay.label")} className="col-span-2"><input className="input" required value={item.name} onChange={(e) => setItem({ ...item, name: e.target.value })} /></Field>
          <Field label={t("pay.kind")}><select className="input" value={item.type} onChange={(e) => setItem({ ...item, type: e.target.value })}><option value="deduction">{t("pay.deductions")}</option><option value="earning">{t("pay.earnings")}</option></select></Field>
          <Field label={t("set.calc")}><select className="input" value={item.calc} onChange={(e) => setItem({ ...item, calc: e.target.value })}>{["pct_base", "pct_gross", "fixed"].map((c) => <option key={c} value={c}>{t(`set.calcs.${c}`)}</option>)}</select></Field>
          <Field label={item.calc === "fixed" ? t("pay.amount") : "%"}><input className="input" type="number" step="any" min={0} required value={item.value} onChange={(e) => setItem({ ...item, value: e.target.value })} /></Field>
          <Field label={t("emp.country")} hint={t("set.countryHint")}><input className="input" maxLength={2} value={item.country} onChange={(e) => setItem({ ...item, country: e.target.value.toUpperCase() })} /></Field>
          <button className="btn-primary sm:col-span-6 sm:w-fit">{t("add")}</button>
        </form>
        <ul className="mt-3 divide-y divide-line/40 text-sm">{items.data?.items.map((i) => (
          <li key={i.id} className="flex items-center justify-between py-2"><span>{i.name} <span className="text-muted">· {t(i.type === "earning" ? "pay.earnings" : "pay.deductions")} · {t(`set.calcs.${i.calc}`)} {i.value}{i.calc === "fixed" ? "" : "%"} {i.country ? `· ${i.country}` : ""}</span></span>
            <button className="text-muted hover:text-red-300" aria-label="remove" onClick={() => hr.delItem(i.id).then(() => qc.invalidateQueries({ queryKey: ["hr-items"] }))}><Trash2 size={14} /></button></li>
        ))}</ul>
      </div>

      <div className="card p-5" data-tour="hr-punch-link">
        <h3 className="mb-1 font-display text-xl">{t("set.pinPage")}</h3>
        <p className="mb-3 text-sm text-muted">{t("set.pinPageNote")}</p>
        <div className="flex flex-wrap items-center gap-2"><code className="max-w-full overflow-x-auto rounded bg-black/30 px-2 py-1 text-xs">{url}</code>{url && <CopyButton text={url} />}
          <button className="btn-ghost" onClick={() => confirm(t("set.rotateConfirm")) && hr.rotateKey().then(() => qc.invalidateQueries({ queryKey: ["hr-config"] }))}><RefreshCw size={14} /> {t("set.rotate")}</button></div>
      </div>
    </div>
  );
}
