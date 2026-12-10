"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@crm/shared/browser";
import { useState } from "react";
import { CalendarPlus, Database, Mail, Plug, UserPlus } from "lucide-react";
import { ApiRequestError, ds, type ProductOwnerTrial } from "@/lib/data";
import { CopyButton, Modal, PageTitle, Skeleton } from "@/components/ui";
import { Pill, QueryError, Stat } from "@/components/p2";
import { dateTime, num } from "@/lib/format";
import { cn } from "@/lib/cn";

type Filter = "all" | "active" | "pending" | "expired";

export default function TrialsPage() {
  const t = useTranslations("ownerTrials");
  const locale = useLocale() as Locale;
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ["product-owner-trials"], queryFn: () => ds.productOwnerTrials(), retry: false });
  const [filter, setFilter] = useState<Filter>("all");
  const [creating, setCreating] = useState(false);
  const [manualInvite, setManualInvite] = useState<{ email: string; activationUrl: string } | null>(null);
  const [extend, setExtend] = useState<ProductOwnerTrial | null>(null);
  const [busyId, setBusyId] = useState("");
  const [notice, setNotice] = useState("");
  const all = q.data ?? [];
  const list = all.filter((item) => filter === "all" || (filter === "pending" ? item.status === "pending" || item.status === "invite_expired" : filter === "expired" ? item.status === "expired" || item.status === "invite_expired" : item.status === filter));
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const active = all.filter((item) => item.status === "active").length;
  const pending = all.filter((item) => item.status === "pending" || item.status === "invite_expired").length;
  const activatedThisMonth = all.filter((item) => item.activatedAt && Date.parse(item.activatedAt) >= monthStart.getTime()).length;
  const connected = all.filter((item) => item.realBrandConnected).length;

  async function resend(item: ProductOwnerTrial) {
    setBusyId(item.id); setNotice("");
    try {
      const result = await ds.productOwnerResendTrial(item.id);
      if (result.status === "manual" && result.activationUrl) setManualInvite({ email: item.email, activationUrl: result.activationUrl });
      setNotice(result.status === "sent" ? t("messages.resent", { email: item.email }) : t("messages.manualReady", { email: item.email }));
      await queryClient.invalidateQueries({ queryKey: ["product-owner-trials"] });
    } catch { setNotice(t("messages.sendError")); }
    finally { setBusyId(""); }
  }

  return (
    <div>
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        actions={<button className="btn-primary" onClick={() => setCreating(true)}><UserPlus size={15} /> {t("create")}</button>}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Stat label={t("kpi.active")} value={num(active, locale, locale === "zh-CN")} sub={t("kpi.activeSub")} accent />
        <Stat label={t("kpi.pending")} value={num(pending, locale, locale === "zh-CN")} sub={t("kpi.pendingSub")} />
        <Stat label={t("kpi.activated")} value={num(activatedThisMonth, locale, locale === "zh-CN")} sub={t("kpi.activatedSub")} />
        <Stat label={t("kpi.connected")} value={num(connected, locale, locale === "zh-CN")} sub={t("kpi.connectedSub")} />
      </div>
      {notice && <p role="status" className="mb-3 rounded-xl border border-line bg-panel px-4 py-3 text-sm">{notice}</p>}
      <div className="mb-3 flex flex-wrap gap-1.5">
        {(["all", "active", "pending", "expired"] as const).map((key) => (
          <button key={key} onClick={() => setFilter(key)} className={cn("chip", filter === key && "border-accent text-white")}>{t(`filter.${key}`)}</button>
        ))}
      </div>
      {q.isLoading && <Skeleton className="h-60" />}
      {q.error && <QueryError error={q.error} />}
      {q.data && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[980px] text-sm">
            <thead><tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="px-5 py-3 font-medium">{t("col.customer")}</th><th className="px-2 py-3 font-medium">{t("col.created")}</th>
              <th className="px-2 py-3 font-medium">{t("col.term")}</th><th className="px-2 py-3 text-right font-medium">{t("col.players")}</th>
              <th className="px-2 py-3 font-medium">{t("col.status")}</th><th className="px-5 py-3 text-right font-medium">{t("col.actions")}</th>
            </tr></thead>
            <tbody>{list.map((item) => (
              <tr key={item.id} className="border-b border-line/40">
                <td className="px-5 py-3"><div className="font-medium">{item.company || "—"}</div><div className="text-[11px] text-muted">{[item.contactName, item.email, item.country].filter(Boolean).join(" · ")}</div></td>
                <td className="px-2 py-3 text-xs">{dateTime(item.createdAt, locale)}<div className="mt-1 flex items-center gap-1 text-[11px] text-muted">{item.starter === "connect" ? <Plug size={11} /> : <Database size={11} />}{item.starter ? t(`starter.${item.starter}`) : "—"}</div></td>
                <td className="px-2 py-3 text-xs">
                  {item.status === "pending" || item.status === "invite_expired" ? (item.inviteExpiresAt ? t("inviteExpires", { date: dateTime(item.inviteExpiresAt, locale) }) : "—") : (item.trialEndsAt ? t("trialEnds", { date: dateTime(item.trialEndsAt, locale) }) : t("removed"))}
                  {item.status === "active" && <div className={cn("mt-1 text-[11px]", item.daysLeft <= 2 ? "text-accent" : "text-muted")}>{t("daysLeft", { n: item.daysLeft })}{item.extendedDays > 0 && ` · ${t("extended", { n: item.extendedDays })}`}</div>}
                </td>
                <td className="px-2 py-3 text-right tabular-nums">{num(item.players, locale, locale === "zh-CN")}</td>
                <td className="px-2 py-3"><div className="flex flex-wrap gap-1"><Pill tone={item.status === "active" ? "green" : item.status === "pending" ? "orange" : "red"}>{t(`status.${item.status}`)}</Pill>{item.realBrandConnected && <Pill tone="orange">{t("realBadge")}</Pill>}</div></td>
                <td className="px-5 py-3"><div className="flex justify-end gap-1.5">
                  {(item.status === "pending" || item.status === "invite_expired") && <button className="btn-ghost px-2.5 py-1 text-xs" disabled={busyId === item.id} onClick={() => resend(item)}><Mail size={13} />{busyId === item.id ? "…" : t("resend")}</button>}
                  {item.tenantId && item.trialEndsAt && <button className="btn-ghost px-2.5 py-1 text-xs" onClick={() => setExtend(item)}><CalendarPlus size={13} />{t("adjustTerm")}</button>}
                </div></td>
              </tr>
            ))}</tbody>
          </table>
          {list.length === 0 && <div className="px-4 py-10 text-center text-sm text-muted">{t("empty")}</div>}
        </div>
      )}
      <p className="mt-3 text-[11px] text-muted">{t("privacy")}</p>
      {creating && <CreateInviteModal locale={locale} onClose={() => setCreating(false)} onCreated={async (result) => { setCreating(false); if (result.status === "manual" && result.activationUrl) { setManualInvite({ email: result.email, activationUrl: result.activationUrl }); setNotice(t("messages.manualReady", { email: result.email })); } else setNotice(t("messages.created")); await queryClient.invalidateQueries({ queryKey: ["product-owner-trials"] }); }} />}
      {manualInvite && <ManualInviteModal invite={manualInvite} onClose={() => setManualInvite(null)} />}
      {extend && <ExtendModal trial={extend} locale={locale} onClose={() => setExtend(null)} />}
    </div>
  );
}

type OwnerInviteResult = { id: string; status: "sent" | "manual"; expiresAt: string; activationUrl?: string };

function CreateInviteModal({ locale, onClose, onCreated }: { locale: Locale; onClose: () => void; onCreated: (result: OwnerInviteResult & { email: string }) => Promise<void> }) {
  const t = useTranslations("ownerTrials");
  const [email, setEmail] = useState(""); const [company, setCompany] = useState("");
  const [country, setCountry] = useState("BR"); const [language, setLanguage] = useState<Locale>(locale);
  const [days, setDays] = useState(7); const [custom, setCustom] = useState(false); const [starter, setStarter] = useState<"sample" | "connect">("sample");
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const countryCurrency: Record<string, string> = { BR: "BRL", PH: "PHP", IN: "INR", US: "USD", MX: "MXN", OTHER: "USD" };
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError("");
    if (!Number.isInteger(days) || days < 1 || days > 60) return setError(t("errors.days"));
    setBusy(true);
    try { const result = await ds.productOwnerCreateTrial({ email, company, country, locale: language, trialDays: days, starter }); await onCreated({ ...result, email }); }
    catch (e) {
      const code = e instanceof ApiRequestError ? e.code : "";
      setError(code === "invite_mail_unavailable" ? t("errors.mailConfig") : code === "invite_send_failed" ? t("errors.sendFailed") : code === "invite_email_in_use" ? t("errors.emailInUse") : code === "invite_already_pending" ? t("errors.pending") : t("errors.generic"));
    } finally { setBusy(false); }
  }
  return <Modal open onClose={onClose} title={t("modal.title")}>
    <form className="space-y-3.5" onSubmit={submit}>
      <p className="text-xs text-muted">{t("modal.subtitle")}</p>
      <label className="grid gap-1 text-xs text-muted">{t("form.email")}<input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nome@empresa.com" required /></label>
      <label className="grid gap-1 text-xs text-muted">{t("form.company")}<input className="input" value={company} onChange={(e) => setCompany(e.target.value)} placeholder={t("form.companyPlaceholder")} minLength={2} maxLength={120} required /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1 text-xs text-muted">{t("form.country")}<select className="input" value={country} onChange={(e) => setCountry(e.target.value)}>{["BR", "PH", "IN", "US", "MX", "OTHER"].map((code) => <option key={code} value={code}>{t(`countries.${code}`)}</option>)}</select></label>
        <label className="grid gap-1 text-xs text-muted">{t("form.language")}<select className="input" value={language} onChange={(e) => setLanguage(e.target.value as Locale)}><option value="pt-BR">Português</option><option value="en">English</option><option value="zh-CN">中文</option><option value="es">Español</option></select></label>
      </div>
      <p className="text-[11px] text-muted">{t("form.currency", { currency: countryCurrency[country] ?? "USD" })}</p>
      <fieldset><legend className="mb-1.5 text-xs text-muted">{t("form.duration")}</legend><div className="flex flex-wrap gap-1.5">{[2, 7, 14].map((n) => <button key={n} type="button" className={cn("chip", !custom && days === n && "border-accent text-white")} onClick={() => { setCustom(false); setDays(n); }}>{t("form.days", { n })}</button>)}<button type="button" className={cn("chip", custom && "border-accent text-white")} onClick={() => setCustom(true)}>{t("form.custom")}</button></div>{custom && <input className="input mt-2 w-32" type="number" min={1} max={60} step={1} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value === "" ? 0 : Number(e.target.value))} aria-label={t("form.customDays")} />}</fieldset>
      <fieldset><legend className="mb-1.5 text-xs text-muted">{t("form.startWith")}</legend><div className="grid grid-cols-2 gap-2"><button type="button" onClick={() => setStarter("sample")} className={cn("rounded-xl border p-3 text-left text-xs", starter === "sample" ? "border-accent bg-accent/10 text-white" : "border-line text-muted")}><Database size={14} className="mb-1 text-accent" />{t("starter.sample")}</button><button type="button" onClick={() => setStarter("connect")} className={cn("rounded-xl border p-3 text-left text-xs", starter === "connect" ? "border-accent bg-accent/10 text-white" : "border-line text-muted")}><Plug size={14} className="mb-1 text-accent" />{t("starter.connect")}</button></div></fieldset>
      <div className="rounded-xl border border-accent/40 bg-accent/5 p-3 text-xs leading-relaxed text-muted">{t("modal.security")}</div>
      {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      <div className="flex justify-end gap-2 pt-1"><button className="btn-ghost" type="button" onClick={onClose}>{t("cancel")}</button><button className="btn-primary" type="submit" disabled={busy}><Mail size={14} />{busy ? "…" : t("submit")}</button></div>
    </form>
  </Modal>;
}

function ManualInviteModal({ invite, onClose }: { invite: { email: string; activationUrl: string }; onClose: () => void }) {
  const t = useTranslations("ownerTrials");
  return <Modal open onClose={onClose} title={t("manual.title")}>
    <div className="space-y-3">
      <p className="text-sm leading-relaxed text-muted">{t("manual.description", { email: invite.email })}</p>
      <label className="grid gap-1.5 text-xs text-muted">{t("manual.linkLabel")}<input className="input font-mono text-xs" readOnly value={invite.activationUrl} onFocus={(event) => event.currentTarget.select()} /></label>
      <p className="text-xs leading-relaxed text-muted">{t("manual.security")}</p>
      <div className="flex justify-end gap-2"><CopyButton text={invite.activationUrl} label={t("manual.copy")} /><button className="btn-primary" onClick={onClose}>{t("cancel")}</button></div>
    </div>
  </Modal>;
}

function ExtendModal({ trial, locale, onClose }: { trial: ProductOwnerTrial; locale: Locale; onClose: () => void }) {
  const t = useTranslations("ownerTrials"); const queryClient = useQueryClient();
  const [days, setDays] = useState(7); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  async function submit() {
    setError(""); if (!trial.tenantId || !Number.isInteger(days) || days < 1 || days > 60) return setError(t("errors.days"));
    setBusy(true);
    try { await ds.productOwnerExtendTrial(trial.tenantId, days); await queryClient.invalidateQueries({ queryKey: ["product-owner-trials"] }); onClose(); }
    catch { setError(t("errors.generic")); }
    finally { setBusy(false); }
  }
  return <Modal open onClose={onClose} title={t("extendTitle", { company: trial.company ?? trial.email })}><div className="space-y-3">
    <p className="text-xs text-muted">{t("extendText", { date: trial.trialEndsAt ? dateTime(trial.trialEndsAt, locale) : "—" })}</p>
    <div className="flex flex-wrap gap-1.5">{[3, 7, 14, 30].map((n) => <button key={n} onClick={() => setDays(n)} className={cn("chip", days === n && "border-accent text-white")}>{t("form.days", { n })}</button>)}</div>
    <label className="grid gap-1 text-xs text-muted">{t("form.customDays")}<input className="input w-36" type="number" min={1} max={60} step={1} value={days} onChange={(e) => setDays(e.target.value === "" ? 0 : Number(e.target.value))} /></label>
    {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
    <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>{t("cancel")}</button><button className="btn-primary" onClick={submit} disabled={busy}><CalendarPlus size={14} />{busy ? "…" : t("adjustTerm")}</button></div>
  </div></Modal>;
}
