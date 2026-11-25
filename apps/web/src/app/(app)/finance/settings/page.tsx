"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { catName, fin, type FinConfig } from "@/lib/finance";
import { useErrText, useHas } from "@/components/money-common";
import { useApp } from "@/components/providers";
import { Field, Pill, QueryError, Skeleton, month, useLists, useRefresh } from "../parts";

const SOURCES = ["game", "payroll", "influencers", "team", "messages"] as const;
export default function FinSettingsPage() {
  const t = useTranslations("finance");
  const err = useErrText();
  const has = useHas();
  const { locale } = useApp();
  const refresh = useRefresh();
  const cfg = useQuery({ queryKey: ["fin-config"], queryFn: fin.config });
  const lists = useLists();
  const per = useQuery({ queryKey: ["fin-periods"], queryFn: fin.periods });
  const [f, setF] = useState<FinConfig | null>(null);
  const [msg, setMsg] = useState("");
  const [cat, setCat] = useState({ code: "", name: "", kind: "expense" });
  const [cc, setCc] = useState({ name: "", kind: "sector", country: "" });
  const [acc, setAcc] = useState({ name: "", kind: "bank", currency: "", openingBalance: "0" });
  const [party, setParty] = useState({ name: "", kind: "supplier" });
  const [closeP, setCloseP] = useState(month());
  useEffect(() => { if (cfg.data) setF(cfg.data.config); }, [cfg.data]);
  const run = (p: Promise<unknown>, after?: () => void, ok?: string) => { setMsg(""); p.then(() => { if (ok) setMsg(ok); after?.(); refresh(); }).catch((e) => setMsg(err(e))); };
  if (cfg.error) return <QueryError error={cfg.error} />;
  if (!f || !lists.data) return <Skeleton className="h-60" />;
  const m = has("finance.manage");
  const base = cfg.data!.baseCurrency;
  return (
    <div className="space-y-5" data-tour="fin-settings">
      {msg && <p className="text-sm text-muted">{msg}</p>}
      <div className="card p-5" data-tour="fin-sources">
        <h3 className="mb-1 font-display text-xl">{t("set.sources")}</h3><p className="mb-3 text-sm text-muted">{t("set.sourcesNote")}</p>
        <div className="grid gap-2 sm:grid-cols-2">{SOURCES.map((s) => <label key={s} className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={!m} checked={f.sources[s]} onChange={(e) => setF({ ...f, sources: { ...f.sources, [s]: e.target.checked } })} /><span><b>{t(`src.${s}`)}</b><span className="block text-xs text-muted">{t(`set.srcHint.${s}`)}</span></span></label>)}</div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {(["alertDays", "payrollDueDays", "influencerDueDays", "horizonDays"] as const).map((k) => <Field key={k} label={t(`set.${k}`)}><input className="input" type="number" min={0} disabled={!m} value={f[k]} onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })} /></Field>)}
          <label className="col-span-2 flex items-center gap-2 pt-6 text-sm"><input type="checkbox" disabled={!m} checked={f.includeWithdrawalForecast} onChange={(e) => setF({ ...f, includeWithdrawalForecast: e.target.checked })} />{t("set.withdrawals")}</label>
        </div>
        {m && <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={() => run(fin.sync(), undefined, t("set.synced"))}><RefreshCw size={14} /> {t("set.syncNow")}</button><button className="btn-primary" onClick={() => run(fin.setConfig(f), undefined, t("saved"))}>{t("save")}</button></div>}
        <p className="mt-2 text-xs text-muted">{t("set.baseNote", { cur: base })}</p>
      </div>

      <div className="card p-5" data-tour="fin-chart">
        <h3 className="mb-1 font-display text-xl">{t("set.chart")}</h3><p className="mb-3 text-sm text-muted">{t("set.chartNote")}</p>
        <ul className="divide-y divide-line/40 text-sm">{lists.data.categories.map((c) => (
          <li key={c.id} className="flex items-center justify-between py-1.5"><span className={c.active ? "" : "text-muted line-through"}>{c.code} · {catName(c, locale)} <Pill tone={c.kind === "revenue" ? "green" : c.kind === "cost" ? "yellow" : "gray"}>{t(`kind.${c.kind}`)}</Pill>{c.systemKey && <span className="text-xs text-muted"> · {c.systemKey}</span>}</span>
            {m && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => run(fin.save("categories", c.id, { code: c.code, name: c.name, names: c.names, kind: c.kind, active: !c.active, sort: c.sort, systemKey: c.systemKey }))}>{t(c.active ? "set.deactivate" : "set.activate")}</button>}</li>))}</ul>
        {m && <form className="mt-3 grid grid-cols-2 items-end gap-2 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); run(fin.save("categories", null, { ...cat, sort: 100 }), () => setCat({ ...cat, code: "", name: "" })); }}>
          <Field label={t("set.code")}><input className="input" required maxLength={20} value={cat.code} onChange={(e) => setCat({ ...cat, code: e.target.value })} /></Field>
          <Field label={t("f.description")}><input className="input" required value={cat.name} onChange={(e) => setCat({ ...cat, name: e.target.value })} /></Field>
          <Field label={t("set.kind")}><select className="input" value={cat.kind} onChange={(e) => setCat({ ...cat, kind: e.target.value })}>{["revenue", "cost", "expense"].map((k) => <option key={k} value={k}>{t(`kind.${k}`)}</option>)}</select></Field>
          <button className="btn-primary">{t("add")}</button></form>}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="card p-5"><h3 className="mb-2 font-display text-xl">{t("set.costCenters")}</h3>
          <ul className="text-sm">{lists.data.costCenters.map((c) => <li key={c.id} className="py-1">{c.name} <span className="text-muted">· {t(`cckind.${c.kind}`)} {c.country ?? ""} {c.brandName ?? ""}</span></li>)}</ul>
          {m && <form className="mt-3 grid grid-cols-2 items-end gap-2" onSubmit={(e) => { e.preventDefault(); run(fin.save("cost-centers", null, { name: cc.name, kind: cc.kind, country: cc.country || null }), () => setCc({ ...cc, name: "" })); }}>
            <Field label={t("f.description")}><input className="input" required value={cc.name} onChange={(e) => setCc({ ...cc, name: e.target.value })} /></Field>
            <Field label={t("set.kind")}><select className="input" value={cc.kind} onChange={(e) => setCc({ ...cc, kind: e.target.value })}>{["brand", "country", "sector"].map((k) => <option key={k} value={k}>{t(`cckind.${k}`)}</option>)}</select></Field>
            <Field label={t("set.country")}><input className="input" maxLength={2} value={cc.country} onChange={(e) => setCc({ ...cc, country: e.target.value.toUpperCase() })} /></Field><button className="btn-primary">{t("add")}</button></form>}</div>
        <div className="card p-5"><h3 className="mb-2 font-display text-xl">{t("set.accounts")}</h3>
          <ul className="text-sm">{lists.data.accounts.map((a) => <li key={a.id} className="py-1">{a.name} <span className="text-muted">· {t(`acckind.${a.kind}`)} · {a.currency}</span></li>)}</ul>
          {m && <form className="mt-3 grid grid-cols-2 items-end gap-2" onSubmit={(e) => { e.preventDefault(); run(fin.save("accounts", null, { name: acc.name, kind: acc.kind, currency: acc.currency || base, openingBalance: Number(acc.openingBalance) }), () => setAcc({ ...acc, name: "" })); }}>
            <Field label={t("f.description")}><input className="input" required value={acc.name} onChange={(e) => setAcc({ ...acc, name: e.target.value })} /></Field>
            <Field label={t("set.kind")}><select className="input" value={acc.kind} onChange={(e) => setAcc({ ...acc, kind: e.target.value })}>{["bank", "wallet", "payment_channel", "crypto", "cash"].map((k) => <option key={k} value={k}>{t(`acckind.${k}`)}</option>)}</select></Field>
            <Field label={t("f.currency")}><input className="input" placeholder={base} value={acc.currency} onChange={(e) => setAcc({ ...acc, currency: e.target.value.toUpperCase() })} /></Field>
            <Field label={t("set.opening")}><input className="input" type="number" step="0.01" value={acc.openingBalance} onChange={(e) => setAcc({ ...acc, openingBalance: e.target.value })} /></Field><button className="btn-primary col-span-2 w-fit">{t("add")}</button></form>}</div>
        <div className="card p-5"><h3 className="mb-2 font-display text-xl">{t("set.parties")}</h3>
          <ul className="text-sm">{lists.data.parties.map((p) => <li key={p.id} className="py-1">{p.name} <span className="text-muted">· {t(`partykind.${p.kind}`)}</span></li>)}</ul>
          {m && <form className="mt-3 grid grid-cols-3 items-end gap-2" onSubmit={(e) => { e.preventDefault(); run(fin.save("parties", null, party), () => setParty({ ...party, name: "" })); }}>
            <Field label={t("f.description")}><input className="input" required value={party.name} onChange={(e) => setParty({ ...party, name: e.target.value })} /></Field>
            <Field label={t("set.kind")}><select className="input" value={party.kind} onChange={(e) => setParty({ ...party, kind: e.target.value })}>{["supplier", "customer", "both"].map((k) => <option key={k} value={k}>{t(`partykind.${k}`)}</option>)}</select></Field><button className="btn-primary">{t("add")}</button></form>}</div>
        <div className="card p-5" data-tour="fin-periods"><h3 className="mb-1 font-display text-xl">{t("set.periods")}</h3><p className="mb-2 text-sm text-muted">{t("set.periodsNote")}</p>
          <ul className="text-sm">{per.data?.closed.map((p) => <li key={p.period} className="flex items-center justify-between py-1"><span>{p.period} <Pill tone="green">{t("set.closed")}</Pill></span>
            {m && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => { const r = prompt(t("set.reopenReason")); if (r) run(fin.reopenPeriod(p.period, r)); }}>{t("set.reopen")}</button>}</li>)}</ul>
          {m && <div className="mt-2 flex items-end gap-2"><input className="input w-auto" type="month" value={closeP} onChange={(e) => e.target.value && setCloseP(e.target.value)} /><button className="btn-primary" onClick={() => confirm(t("set.closeConfirm")) && run(fin.closePeriod(closeP))}>{t("set.close")}</button></div>}
          <h4 className="mt-4 text-xs uppercase text-muted">{t("set.history")}</h4>
          <ul className="text-xs text-muted">{per.data?.events.slice(0, 8).map((e, i) => <li key={i}>{e.period} · {e.action} · {e.by ?? ""} {e.reason ? `· ${e.reason}` : ""}</li>)}</ul></div>
      </div>
    </div>
  );
}
