"use client";

import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useLocale } from "next-intl";
import isoCountries from "i18n-iso-countries";
import enCountries from "i18n-iso-countries/langs/en.json";
import ptCountries from "i18n-iso-countries/langs/pt.json";
import esCountries from "i18n-iso-countries/langs/es.json";
import zhCountries from "i18n-iso-countries/langs/zh.json";
import { ArrowUpRight, BadgeCheck, CircleDollarSign, ClipboardList, Globe2, PackageCheck, Plus, RefreshCw, ShieldCheck, Users, Wallet } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Locale } from "@crm/shared/browser";
import { ds } from "@/lib/data";
import type { ProductOwnerOverview, ProductOwnerSale, ProductOwnerSaleAction } from "@/lib/data/types";
import { useOwnerSession } from "@/components/owner-console";
import { PeriodFilter, usePeriodSelection } from "@/components/period-filter";
import { Empty, Modal, PageTitle, Skeleton } from "@/components/ui";
import { QueryError, Stat } from "@/components/p2";
import { ProductOwnerGlobe } from "@/components/product-owner-globe";
import { countryLabel, moneyByCurrency } from "@/lib/product-owner-format";
import { dateTimeInZone, num } from "@/lib/format";

isoCountries.registerLocale(enCountries);
isoCountries.registerLocale(ptCountries);
isoCountries.registerLocale(esCountries);
isoCountries.registerLocale(zhCountries);

const currencies = ["BRL", "USD", "EUR", "CNY", "PHP", "INR", "MXN", "GBP", "CAD", "AUD", "JPY", "USDT"];

export default function ProductOwnerPage() {
  const t = useTranslations("productOwner");
  const locale = useLocale() as Locale;
  const user = useOwnerSession();
  const period = usePeriodSelection(user.timezone);
  const queryClient = useQueryClient();
  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [newSaleOpen, setNewSaleOpen] = useState(false);
  const [paymentSale, setPaymentSale] = useState<ProductOwnerSale | null>(null);
  const [busySale, setBusySale] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const q = useQuery({
    queryKey: ["product-owner", period.value.from, period.value.to, period.value.timezone],
    queryFn: () => ds.productOwnerOverview({ from: period.value.from, to: period.value.to, timezone: period.value.timezone }),
    refetchInterval: 30_000,
    retry: false,
  });
  const d = q.data;
  const rangeHint = `${period.value.from} — ${period.value.to} · ${period.value.timezone}`;
  const countries = d?.countries ?? [];
  const visibleCountries = selectedCountry ? countries.filter((x) => x.country === selectedCountry) : countries;
  const daily = useMemo(() => groupRows(d?.daily ?? [], period.value.grain), [d?.daily, period.value.grain]);
  const activity = d?.recentActivity ?? [];
  const sortedSales = d?.sales ?? [];

  async function reload(message?: string) {
    await queryClient.invalidateQueries({ queryKey: ["product-owner"] });
    if (message) setNotice({ ok: true, text: message });
  }
  async function transition(sale: ProductOwnerSale, action: ProductOwnerSaleAction) {
    setBusySale(sale.id);
    setNotice(null);
    try {
      await ds.productOwnerTransition(sale.id, action);
      await reload(t("form.success"));
      setPaymentSale(null);
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
    } finally { setBusySale(null); }
  }

  if (q.isLoading) return <div className="space-y-4"><Skeleton className="h-20" /><Skeleton className="h-20" /><div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-[420px]" /><Skeleton className="h-[420px]" /></div></div>;
  if (q.error || !d) return <div className="space-y-4">
    <PageTitle title={t("title")} subtitle={t("subtitle")} actions={<button className="btn-ghost" onClick={() => q.refetch()} disabled={q.isFetching}><RefreshCw size={14} className={q.isFetching ? "animate-spin" : ""} />{t("refresh")}</button>} />
    <PeriodFilter value={period.value} onPreset={period.setPreset} onFrom={period.setFrom} onTo={period.setTo} onTimezone={period.setTimezone} onGrain={period.setGrain} />
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(300px,.85fr)]"><section className="card space-y-3 p-4 sm:p-5"><h2 className="font-display text-xl">{t("loadErrorTitle")}</h2><QueryError error={q.error ?? new Error(t("trialUnavailable"))} /><p className="text-xs text-muted">{t("loadErrorHint")}</p></section><ProductOwnerGlobe countries={[]} locale={locale} selected={selectedCountry} onSelect={setSelectedCountry} unavailable /></div>
  </div>;

  return <div className="space-y-5">
    <PageTitle title={t("title")} subtitle={t("subtitle")} actions={<>
      <span className="inline-flex items-center gap-1.5 rounded-full border border-up/30 bg-up/10 px-3 py-1.5 text-xs text-up"><ShieldCheck size={14} />{t("private")}</span>
      <span className="hidden items-center gap-1.5 text-[11px] text-muted md:inline-flex"><i className="h-1.5 w-1.5 rounded-full bg-up" />{t("updatedAt", { time: dateTimeInZone(d.refreshedAt, locale, period.value.timezone) })}</span>
      <button className="btn-ghost" onClick={() => q.refetch()} disabled={q.isFetching}><RefreshCw size={14} className={q.isFetching ? "animate-spin" : ""} />{t("refresh")}</button>
      {d.trialManagementAvailable && <a href="/owner/trials" className="btn-ghost"><Users size={14} />{t("openTrials")}<ArrowUpRight size={13} /></a>}
      <button className="btn-primary" onClick={() => { setNotice(null); setNewSaleOpen(true); }}><Plus size={15} />{t("sales.add")}</button>
    </>} />

    <div className="rounded-2xl border border-accent/25 bg-accent/[.06] px-4 py-3 text-xs text-muted"><span className="font-semibold text-white">{t("sourceNote")}</span><div className="mt-1">{t("periodHint", { timezone: d.selectedPeriod.timezone })} · {rangeHint}</div></div>
    <PeriodFilter value={period.value} onPreset={period.setPreset} onFrom={period.setFrom} onTo={period.setTo} onTimezone={period.setTimezone} onGrain={period.setGrain} />

    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
      <Metric icon={<ClipboardList size={15} />} label={t("metrics.leads")} value={displayCount(d.metrics.leadsCreated, locale)} note={d.metrics.leadsCreated === null ? t("trialUnavailable") : t("definitions.leads")} />
      <Metric icon={<Users size={15} />} label={t("metrics.started")} value={displayCount(d.metrics.trialsStarted, locale)} note={d.metrics.trialsStarted === null ? t("trialUnavailable") : t("definitions.started")} />
      <Metric icon={<RefreshCw size={15} />} label={t("metrics.active")} value={displayCount(d.metrics.activeTrials, locale)} note={d.metrics.activeTrials === null ? t("trialUnavailable") : t("definitions.active")} snapshot />
      <Metric icon={<CircleDollarSign size={15} />} label={t("metrics.sales")} value={displayCount(d.metrics.salesConfirmed, locale)} note={t("definitions.sales")} />
      <Metric icon={<PackageCheck size={15} />} label={t("metrics.delivered")} value={displayCount(d.metrics.licensesDelivered, locale)} note={t("definitions.delivered")} />
      <Metric icon={<BadgeCheck size={15} />} label={t("metrics.conversion")} value={d.metrics.conversion30d === null ? "—" : new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(d.metrics.conversion30d)} note={d.metrics.conversion30d === null ? t("conversionUnavailable") : t("definitions.conversion")} />
    </div>
    <div className="-mt-2 text-[11px] text-muted">{t("conversionCohort", { converted: d.metrics.conversionCount, eligible: d.metrics.conversionCohortSize })}</div>

    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(320px,.8fr)]">
      <section className="card p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-display text-2xl">{t("globe.title")}</h2><p className="text-xs text-muted">{t("globe.status")} · {rangeHint}</p></div><button className="chip" onClick={() => setSelectedCountry(null)} aria-pressed={!selectedCountry}><Globe2 size={13} />{selectedCountry ? countryLabel(selectedCountry, locale) : t("globe.all")}</button></div>
        <ProductOwnerGlobe countries={countries} locale={locale} selected={selectedCountry} onSelect={setSelectedCountry} />
        <p className="mt-2 text-[11px] text-muted">{t("countryDefinition")}</p>
      </section>
      <section className="card p-4 sm:p-5">
        <div className="mb-3"><h2 className="font-display text-2xl">{t("globe.rank")}</h2><p className="text-xs text-muted">{rangeHint}</p></div>
        {visibleCountries.length ? <div className="space-y-2">{visibleCountries.slice(0, 12).map((x) => <button key={x.country} className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left ${selectedCountry === x.country ? "border-accent bg-accent/10" : "border-line bg-panel2/50 hover:border-white/20"}`} onClick={() => setSelectedCountry((v) => v === x.country ? null : x.country)}><span className="min-w-0 truncate text-sm">{countryLabel(x.country, locale)}</span><span className="flex shrink-0 gap-3 text-[11px] text-muted"><span>{t("globe.trials")} <b className="text-white">{num(x.trials, locale)}</b></span><span>{t("globe.sales")} <b className="text-white">{num(x.sales, locale)}</b></span><span>{t("globe.licenses")} <b className="text-white">{num(x.delivered, locale)}</b></span></span></button>)}</div> : <Empty>{t("globe.empty")}</Empty>}
      </section>
    </div>

    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(300px,.75fr)]">
      <section className="card p-4 sm:p-5"><div className="mb-3 flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-display text-2xl">{t("chart.title")}</h2><p className="text-xs text-muted">{rangeHint} · {t(`grain.${period.value.grain}`)}</p></div></div>
        {daily.length ? <div className="h-64"><ResponsiveContainer width="100%" height="100%"><BarChart data={daily} margin={{ left: -20, right: 8 }}><CartesianGrid vertical={false} stroke="#2A2A31" strokeDasharray="3 3" /><XAxis dataKey="label" tick={{ fill: "#8A8F98", fontSize: 11 }} axisLine={false} tickLine={false} /><YAxis allowDecimals={false} tick={{ fill: "#8A8F98", fontSize: 11 }} axisLine={false} tickLine={false} /><Tooltip contentStyle={{ background: "#1E1E24", border: "1px solid #2A2A31", borderRadius: 12 }} labelStyle={{ color: "#ECECEF" }} /><Bar dataKey="trials" name={t("chart.trials")} fill="#43d3bd" radius={[4, 4, 0, 0]} /><Bar dataKey="sales" name={t("chart.sales")} fill="#ff8a2a" radius={[4, 4, 0, 0]} /><Bar dataKey="licenses" name={t("chart.licenses")} fill="#7094ff" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div> : <Empty>{t("chart.empty")}</Empty>}
      </section>
      <section className="card p-4 sm:p-5"><div className="mb-3 flex items-center gap-2"><Wallet size={16} className="text-accent" /><div><h2 className="font-display text-2xl">{t("revenue")}</h2><p className="text-xs text-muted">{t("revenueNote")} · {rangeHint}</p></div></div>
        {d.revenueByCurrency.length ? <div className="space-y-2">{d.revenueByCurrency.map((x) => <div className="flex items-center justify-between rounded-xl border border-line bg-panel2/50 px-3 py-3" key={x.currency}><div className="font-display text-xl">{moneyByCurrency(x.amount, x.currency, locale)}</div><div className="text-xs text-muted">{num(x.count, locale)} · {x.currency}</div></div>)}</div> : <Empty>{t("revenueEmpty")}</Empty>}
      </section>
    </div>

    {notice && <div role="status" className={`rounded-xl border px-3 py-2 text-sm ${notice.ok ? "border-up/30 bg-up/10 text-up" : "border-down/30 bg-down/10 text-down"}`}>{notice.text}</div>}
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(320px,.7fr)]">
      <section id="sales" className="card scroll-mt-24 p-4 sm:p-5"><div className="mb-3 flex items-center justify-between"><div><h2 className="font-display text-2xl">{t("sales.title")}</h2><p className="text-xs text-muted">{t("sales.manualNote")}</p></div><button className="btn-primary" onClick={() => setNewSaleOpen(true)}><Plus size={14} />{t("sales.add")}</button></div>
        {sortedSales.length ? <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-xs"><thead className="text-muted"><tr><th className="py-2">{t("sales.company")}</th><th>{t("sales.country")}</th><th>{t("sales.payment")}</th><th>{t("sales.license")}</th><th>{t("sales.next")}</th></tr></thead><tbody>{sortedSales.map((sale) => <tr key={sale.id} className="border-t border-line"><td className="py-3"><div className="font-medium text-white">{sale.companyName}</div><div className="text-muted">{sale.customerName} · {dateTimeInZone(sale.createdAt, locale, period.value.timezone)}</div></td><td>{countryLabel(sale.country, locale)}</td><td>{sale.paymentStatus === "confirmed" ? <span className="text-up">{t("sales.confirmed")}{sale.amount && sale.currency ? ` · ${moneyByCurrency(sale.amount, sale.currency, locale)}` : ""}</span> : <span className="text-muted">{t("sales.pending")}</span>}</td><td>{t(`sales.${sale.licenseStatus === "pending" ? "license_pending" : sale.licenseStatus}`)}</td><td>{sale.paymentStatus === "pending" ? <button className="btn-ghost px-2 py-1 text-[11px]" onClick={() => setPaymentSale(sale)}><CircleDollarSign size={13} />{t("sales.confirm")}</button> : sale.licenseStatus === "pending" ? <button className="btn-ghost px-2 py-1 text-[11px]" disabled={busySale === sale.id} onClick={() => transition(sale, { action: "issue_license" })}>{t("sales.issue")}</button> : sale.licenseStatus === "issued" ? <button className="btn-ghost px-2 py-1 text-[11px]" disabled={busySale === sale.id} onClick={() => transition(sale, { action: "deliver_license" })}>{t("sales.deliver")}</button> : sale.licenseStatus === "delivered" ? <button className="btn-ghost px-2 py-1 text-[11px]" disabled={busySale === sale.id} onClick={() => transition(sale, { action: "confirm_installation" })}>{t("sales.install")}</button> : <span className="text-muted">—</span>}</td></tr>)}</tbody></table></div> : <Empty>{t("sales.empty")}</Empty>}
      </section>
      <section className="card p-4 sm:p-5"><div className="mb-3"><h2 className="font-display text-2xl">{t("activity.title")}</h2><p className="text-xs text-muted">{rangeHint}</p></div>{activity.length ? <ol className="space-y-3">{activity.map((item) => <li key={item.id} className="flex gap-3"><span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent" /><div className="min-w-0 flex-1"><div className="text-sm">{t(`activity.${item.kind}` as never)}{item.company ? ` · ${item.company}` : ""}</div><div className="text-[11px] text-muted">{item.country ? countryLabel(item.country, locale) : t("unknownCountry")} · {item.at ? dateTimeInZone(typeof item.at === "string" ? item.at : item.at.toISOString(), locale, period.value.timezone) : "—"}</div></div></li>)}</ol> : <Empty>{t("activity.empty")}</Empty>}</section>
    </div>

    <NewSaleModal open={newSaleOpen} onClose={() => setNewSaleOpen(false)} data={d} locale={locale} onSaved={async (message) => { setNewSaleOpen(false); await reload(message); }} />
    <PaymentModal sale={paymentSale} locale={locale} onClose={() => setPaymentSale(null)} saving={!!busySale} onSubmit={(payload) => paymentSale && transition(paymentSale, payload)} />
  </div>;
}

function Metric({ icon, label, value, note, snapshot = false }: { icon: ReactNode; label: string; value: string; note: string; snapshot?: boolean }) {
  return <div className="relative"><Stat label={label} value={<span className="inline-flex items-center gap-2">{icon}{value}</span>} sub={note} className="h-full" />{snapshot && <span className="absolute right-3 top-3 rounded-full border border-line px-1.5 py-0.5 text-[9px] text-muted">●</span>}</div>;
}
function displayCount(value: number | null, locale: Locale) { return value === null ? "—" : num(value, locale); }
function groupRows(rows: ProductOwnerOverview["daily"], grain: "day" | "week" | "month") {
  const grouped = new Map<string, { label: string; trials: number; sales: number; licenses: number }>();
  for (const row of rows) {
    let key = row.date;
    if (grain === "month") key = row.date.slice(0, 7);
    if (grain === "week") { const day = new Date(`${row.date}T12:00:00Z`); day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7)); key = day.toISOString().slice(0, 10); }
    const x = grouped.get(key) ?? { label: key, trials: 0, sales: 0, licenses: 0 };
    x.trials += row.trials; x.sales += row.sales; x.licenses += row.licenses; grouped.set(key, x);
  }
  return [...grouped.values()].sort((a, b) => a.label.localeCompare(b.label));
}

function NewSaleModal({ open, onClose, data, locale, onSaved }: { open: boolean; onClose: () => void; data: ProductOwnerOverview; locale: Locale; onSaved: (message: string) => Promise<void> }) {
  const t = useTranslations("productOwner");
  const [companyName, setCompanyName] = useState(""); const [customerName, setCustomerName] = useState(""); const [country, setCountry] = useState(""); const [trialSignupId, setTrialSignupId] = useState(""); const [saving, setSaving] = useState(false); const [error, setError] = useState("");
  async function submit(event: FormEvent) { event.preventDefault(); setSaving(true); setError(""); try { await ds.productOwnerCreateSale({ companyName, customerName, country, trialSignupId: trialSignupId || null }); setCompanyName(""); setCustomerName(""); setCountry(""); setTrialSignupId(""); await onSaved(t("form.success")); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setSaving(false); } }
  return <Modal open={open} onClose={onClose} title={t("form.newTitle")}><form className="space-y-3" onSubmit={submit}><label className="grid gap-1 text-xs text-muted">{t("form.company")}<input className="input" required minLength={2} maxLength={120} value={companyName} onChange={(e) => setCompanyName(e.target.value)} /></label><label className="grid gap-1 text-xs text-muted">{t("form.customer")}<input className="input" required minLength={2} maxLength={120} value={customerName} onChange={(e) => setCustomerName(e.target.value)} /></label><label className="grid gap-1 text-xs text-muted">{t("form.country")}<select className="input" required value={country} onChange={(e) => setCountry(e.target.value)}><option value="">—</option>{Object.keys(isoCountries.getAlpha2Codes()).sort((a, b) => countryLabel(a, locale).localeCompare(countryLabel(b, locale))).map((code) => <option key={code} value={code}>{countryLabel(code, locale)}</option>)}</select></label>{data.trialSignupAvailable && <label className="grid gap-1 text-xs text-muted">{t("form.trial")}<select className="input" value={trialSignupId} onChange={(e) => setTrialSignupId(e.target.value)}><option value="">{t("form.noTrial")}</option>{data.trialOptions.map((x) => <option key={x.id} value={x.id}>{x.company || x.id.slice(0, 8)} · {x.country ? countryLabel(x.country, locale) : t("unknownCountry")} · {new Intl.DateTimeFormat(locale, { dateStyle: "short" }).format(new Date(x.verifiedAt))}</option>)}</select></label>}{error && <p role="alert" className="text-sm text-down">{error}</p>}<div className="flex justify-end gap-2 pt-2"><button type="button" className="btn-ghost" onClick={onClose}>{t("form.cancel")}</button><button className="btn-primary" disabled={saving || !country}>{saving ? "…" : t("form.save")}</button></div></form></Modal>;
}
function PaymentModal({ sale, locale, onClose, saving, onSubmit }: { sale: ProductOwnerSale | null; locale: Locale; onClose: () => void; saving: boolean; onSubmit: (payload: ProductOwnerSaleAction) => void }) {
  const t = useTranslations("productOwner");
  const [amount, setAmount] = useState(""); const [currency, setCurrency] = useState("BRL"); const [reference, setReference] = useState(""); const [error, setError] = useState("");
  return <Modal open={!!sale} onClose={onClose} title={t("form.paymentTitle")}><form className="space-y-3" onSubmit={(event) => { event.preventDefault(); const value = Number(amount.replace(",", ".")); if (!Number.isFinite(value) || value <= 0 || reference.trim().length < 3) { setError(t("form.required")); return; } setError(""); onSubmit({ action: "confirm_payment", amount: value, currency, reference: reference.trim() }); }}><p className="text-sm text-muted">{sale?.companyName} · {sale ? countryLabel(sale.country, locale) : ""}</p><label className="grid gap-1 text-xs text-muted">{t("form.amount")}<input className="input" type="number" min="0.01" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} /></label><label className="grid gap-1 text-xs text-muted">{t("form.currency")}<select className="input" value={currency} onChange={(e) => setCurrency(e.target.value)}>{currencies.map((x) => <option key={x}>{x}</option>)}</select></label><label className="grid gap-1 text-xs text-muted">{t("form.reference")}<input className="input" required minLength={3} maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} /></label><p className="text-[11px] text-muted">{t("form.referenceHint")}</p>{error && <p role="alert" className="text-sm text-down">{error}</p>}<div className="flex justify-end gap-2 pt-2"><button type="button" className="btn-ghost" onClick={onClose}>{t("form.cancel")}</button><button className="btn-primary" disabled={saving}>{saving ? "…" : t("form.savePayment")}</button></div></form></Modal>;
}
