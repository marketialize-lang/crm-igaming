"use client";
import { ForecastPanel, DeliveredView } from "@/components/forecast";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, Calculator, Pause, Play, Plus, RefreshCw, Send, Trash2, Plug, FlaskConical, Info } from "lucide-react";
import { BM_VARIABLES, TEMPERATURES } from "@crm/shared/browser";
import { aiWorkflowsApi, bmApi, ds, type Bm, type BmCampaign, type BmCategory, type BmDashboard, type BmEstimate, type BmLanguage, type BmProgress, type BmPricing, type BmStatus, type BmTemplate, type BmTemplateStatus } from "@/lib/data";
import { useApp } from "@/components/providers";
import { Modal, Skeleton, TempBadge } from "@/components/ui";
import { AiMediaPicker } from "@/components/ai-workflows";
import { Field, Pill, QueryError, Stat, previewText, useBrandFilter, type Tone } from "@/components/p2";
import { dateTime, num } from "@/lib/format";
import { cn } from "@/lib/cn";
import { ChannelPicker, EMPTY_CHANNELS, channelsError, channelsPayload, type ChannelsFormValue } from "@/components/channels";
import { DEFAULT_SMART, SmartOptionsField, smartPayload } from "@/components/wa-economy";

const BM_STATUS_TONE: Record<BmStatus, Tone> = { connected: "green", connecting: "yellow", error: "red" };
const QUALITY_TONE: Record<string, Tone> = { GREEN: "green", YELLOW: "yellow", RED: "red" };
const TPL_TONE: Record<BmTemplateStatus, Tone> = { approved: "green", pending: "yellow", rejected: "red", paused: "orange", disabled: "gray" };
const CAMPAIGN_TONE: Record<string, Tone> = { rascunho: "gray", agendada: "blue", enviando: "orange", pausada: "red", concluida: "green", cancelada: "gray" };
const CAMPAIGN_STATUSES = ["rascunho", "agendada", "enviando", "pausada", "concluida", "cancelada"];
const LANGS: BmLanguage[] = ["pt_BR", "en", "zh_CN", "es"];
const CATEGORIES: BmCategory[] = ["MARKETING", "UTILITY"];
const SOURCES = ["", "influencer", "ad", "organic"] as const;
const SAMPLE: Record<string, string> = { nome: "Ana", bonus: "100%", codigo_bonus: "BEMVINDO", jogo_recomendado: "Fortune Tiger (RTP 96.8%)", valor_ultimo_deposito: "150", dias_sem_depositar: "9", link: "https://go.example/x7", link_code: "x7" };

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const cost = (n: number | null, currency: string | null) => (n === null ? "—" : `${currency ?? ""} ${n.toFixed(2)}`.trim());
const qualityKey = (q: string) => (q === "GREEN" || q === "YELLOW" || q === "RED" ? q : "UNKNOWN");
const ErrorBox = ({ msg }: { msg: string | null }) => (msg ? <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{msg}</p> : null);

// ---------------------------------------------------------------------------
// Secao BMs (tela WhatsApp)
// ---------------------------------------------------------------------------
export function BmSection() {
  const t = useTranslations("bm");
  const { brands, locale, can } = useApp();
  const brandId = useBrandFilter();
  const qc = useQueryClient();
  const manage = can("settings.manage");
  const ids = brandId ? [brandId] : brands.map((b) => b.id);
  const q = useQuery({ queryKey: ["bms", ids.join(",")], queryFn: async () => (await Promise.all(ids.map((id) => bmApi.list(id)))).flat(), enabled: ids.length > 0, refetchInterval: 15000 });
  const [open, setOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = q.data?.find((b) => b.id === openId) ?? null;

  async function sync(b: Bm) {
    setError(null);
    try {
      await bmApi.sync(b.id);
      qc.invalidateQueries({ queryKey: ["bms"] });
    } catch (e) {
      setError(errMsg(e));
    }
  }
  async function remove(b: Bm) {
    if (!window.confirm(t("removeConfirm", { name: b.name }))) return;
    setError(null);
    try {
      await bmApi.remove(b.id);
      qc.invalidateQueries({ queryKey: ["bms"] });
    } catch (e) {
      setError(errMsg(e));
    }
  }

  if (current) return <BmDetail bm={current} onBack={() => setOpenId(null)} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted">{t("intro")}</p>
        <button className="btn-primary" data-tour="bm-connect" onClick={() => setOpen(true)} disabled={!manage}>
          <Plus size={15} /> {t("connect")}
        </button>
      </div>
      <ErrorBox msg={error} />
      {q.isLoading && <Skeleton className="h-40" />}
      {q.error && <QueryError error={q.error} />}
      <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3" data-tour="bm-list">
        {q.data?.map((b) => (
          <div key={b.id} className="card space-y-3 p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate font-semibold">{b.name}</div>
                <div className="font-mono text-xs text-muted">WABA {b.wabaId}</div>
                <div className="text-[11px] text-muted">{brands.find((x) => x.id === b.brandId)?.name ?? "—"}</div>
              </div>
              <div className="flex flex-col items-end gap-1">
                <Pill tone={BM_STATUS_TONE[b.status] ?? "gray"}>{t(`status.${b.status in BM_STATUS_TONE ? b.status : "connecting"}`)}</Pill>
                {b.simulated && <Pill tone="blue">{t("demoTag")}</Pill>}
              </div>
            </div>
            {b.lastError && (
              <p className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {b.lastError}
              </p>
            )}
            <div className="text-[11px] text-muted">
              {t("lastSync")}: {b.lastSyncedAt ? dateTime(b.lastSyncedAt, locale) : "—"} · {t("numbersCount", { n: b.numbers ?? 0 })} · {t("templatesCount", { n: b.templates ?? 0 })}
            </div>
            <div className="flex gap-2">
              <button className="btn-primary flex-1 px-2 py-1.5 text-xs" onClick={() => setOpenId(b.id)}>
                {t("openPanel")}
              </button>
              <button className="btn-ghost px-2 py-1.5 text-xs" onClick={() => sync(b)} disabled={!manage} title={t("resync")}>
                <RefreshCw size={13} /> {t("resync")}
              </button>
              <button className="btn-ghost px-2 py-1.5 text-xs" onClick={() => remove(b)} disabled={!manage} title={t("remove")}>
                <Trash2 size={13} /> {t("remove")}
              </button>
            </div>
          </div>
        ))}
      </div>
      {q.data && q.data.length === 0 && <div className="rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">{t("empty")}</div>}
      {open && <ConnectBmModal onClose={() => setOpen(false)} defaultBrand={brandId ?? brands[0]?.id ?? ""} />}
    </div>
  );
}

function ConnectBmModal({ onClose, defaultBrand }: { onClose: () => void; defaultBrand: string }) {
  const t = useTranslations("bm");
  const tc = useTranslations("common");
  const { brands } = useApp();
  const qc = useQueryClient();
  const [form, setForm] = useState({ brandId: defaultBrand, name: "", wabaId: "", accessToken: "" });
  const [simulated, setSimulated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await bmApi.connect(form.brandId || defaultBrand, { name: form.name.trim(), wabaId: form.wabaId.trim(), simulated: simulated || undefined, accessToken: simulated ? undefined : form.accessToken });
      qc.invalidateQueries({ queryKey: ["bms"] });
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={t("connect")} wide>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("brand")}>
            <select className="input" value={form.brandId || defaultBrand} onChange={(e) => setForm({ ...form, brandId: e.target.value })}>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("name")}>
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={80} placeholder={t("namePh")} />
          </Field>
          <Field label="WABA ID" hint={t("wabaHint")}>
            <input className="input font-mono" value={form.wabaId} onChange={(e) => setForm({ ...form, wabaId: e.target.value })} required pattern="\d{5,30}" inputMode="numeric" />
          </Field>
          {!simulated && (
            <Field label={t("token")} hint={t("tokenHint")}>
              <input className="input font-mono" type="password" autoComplete="off" value={form.accessToken} onChange={(e) => setForm({ ...form, accessToken: e.target.value })} required minLength={10} />
            </Field>
          )}
        </div>
        <label className="flex items-start gap-2 rounded-2xl border border-line p-3 text-xs">
          <input type="checkbox" className="mt-0.5" checked={simulated} onChange={(e) => setSimulated(e.target.checked)} />
          <span>
            <b className="flex items-center gap-1.5 text-sm">
              <FlaskConical size={14} className="text-sky-300" /> {t("demo")}
            </b>
            <span className="text-muted">{t("demoHint")}</span>
          </span>
        </label>
        <ErrorBox msg={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" className="btn-primary" disabled={busy}>
            <Plug size={15} /> {busy ? "…" : t("connectSubmit")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Detalhe da BM: painel + modelos
// ---------------------------------------------------------------------------
function BmDetail({ bm, onBack }: { bm: Bm; onBack: () => void }) {
  const t = useTranslations("bm");
  const { can } = useApp();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"dashboard" | "templates">("dashboard");
  const [busy, setBusy] = useState(false);
  async function resync() {
    setBusy(true);
    try {
      await bmApi.sync(bm.id);
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: ["bms"] });
      qc.invalidateQueries({ queryKey: ["bm-dash"] });
      qc.invalidateQueries({ queryKey: ["bm-tpls"] });
    }
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={onBack}>
            <ArrowLeft size={14} /> {t("back")}
          </button>
          <h2 className="font-display text-2xl leading-none">{bm.name}</h2>
          <Pill tone={BM_STATUS_TONE[bm.status] ?? "gray"}>{t(`status.${bm.status in BM_STATUS_TONE ? bm.status : "connecting"}`)}</Pill>
          {bm.simulated && <Pill tone="blue">{t("demoTag")}</Pill>}
        </div>
        <button className="btn-ghost px-3 py-1.5 text-xs" onClick={resync} disabled={busy || !can("settings.manage")}>
          <RefreshCw size={13} className={cn(busy && "animate-spin")} /> {t("resync")}
        </button>
      </div>
      <div className="inline-flex rounded-xl border border-line bg-panel p-0.5" role="tablist">
        {(["dashboard", "templates"] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("rounded-lg px-4 py-1.5 text-sm", tab === k ? "bg-white text-black" : "text-muted hover:text-white")}>
            {t(`tabs.${k}`)}
          </button>
        ))}
      </div>
      {tab === "dashboard" ? <BmDashboardView bm={bm} /> : <BmTemplatesView bm={bm} />}
    </div>
  );
}

const ALERT_STYLE = {
  critical: "border-red-500/50 bg-red-500/15 text-red-100",
  warning: "border-yellow-500/30 bg-yellow-500/10 text-yellow-100",
  info: "border-line bg-white/5 text-muted",
} as const;

function BmDashboardView({ bm }: { bm: Bm }) {
  const t = useTranslations("bm");
  const { locale, chinese } = useApp();
  const q = useQuery({ queryKey: ["bm-dash", bm.id], queryFn: () => bmApi.dashboard(bm.id), refetchInterval: 15000 });
  const d: BmDashboard | undefined = q.data;
  if (q.isLoading) return <Skeleton className="h-60" />;
  if (q.error || !d) return <QueryError error={q.error} />;
  const cap = d.totals.capacityToday;
  return (
    <div className="space-y-5">
      {d.alerts.length > 0 && (
        <div className="space-y-2">
          {d.alerts.map((a, i) => (
            <div key={`${a.code}-${i}`} className={cn("flex items-start gap-2 rounded-xl border px-3 py-2 text-sm", ALERT_STYLE[a.level], a.level === "critical" && "font-semibold")}>
              {a.level === "info" ? <Info size={15} className="mt-0.5 shrink-0" /> : <AlertTriangle size={15} className="mt-0.5 shrink-0" />}
              <span className="min-w-0 flex-1">{a.message}</span>
              <span className="shrink-0 text-[10px] uppercase tracking-wide opacity-70">{t(`level.${a.level}`)}</span>
            </div>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("totals.numbers")} value={`${d.totals.healthy}/${d.totals.numbers}`} sub={t("totals.healthySub")} />
        <Stat label={t("totals.sent")} value={num(d.totals.sentToday, locale, chinese)} sub={t("totals.ofCapacity", { n: num(cap, locale, chinese) })} accent />
        <Stat label={t("totals.remaining")} value={num(d.totals.remainingToday, locale, chinese)} sub={t("totals.remainingSub")} />
        <Stat label={t("totals.templates")} value={`${d.templates.approved}`} sub={t("totals.templatesSub", { p: d.templates.pending, r: d.templates.rejected })} />
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="px-5 py-3 font-medium">{t("num.number")}</th>
              <th className="px-2 py-3 font-medium">{t("num.quality")}</th>
              <th className="px-2 py-3 font-medium">{t("num.tier")}</th>
              <th className="px-2 py-3 font-medium">{t("num.sentToday")}</th>
              <th className="px-5 py-3 text-right font-medium">{t("num.healthy")}</th>
            </tr>
          </thead>
          <tbody>
            {d.numbers.map((n) => {
              const pct = n.effectiveLimit ? Math.min(100, Math.round((n.sentToday / n.effectiveLimit) * 100)) : 0;
              return (
                <tr key={n.accountId} className="border-b border-line/40">
                  <td className="px-5 py-3">
                    <div className="font-medium">{n.label}</div>
                    <div className="font-mono text-xs text-muted">{n.phoneNumber}</div>
                    {n.lastError && <div className="text-[11px] text-red-300">{n.lastError}</div>}
                  </td>
                  <td className="px-2 py-3">
                    <Pill tone={QUALITY_TONE[n.quality] ?? "gray"}>{t(`quality.${qualityKey(n.quality)}`)}</Pill>
                  </td>
                  <td className="px-2 py-3 font-mono text-xs">{n.messagingTier ?? "—"}</td>
                  <td className="w-56 px-2 py-3">
                    <div className="mb-1 text-xs text-muted">
                      {num(n.sentToday, locale, chinese)} / {num(n.effectiveLimit, locale, chinese)}
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                      <div className={cn("h-full rounded-full", pct >= 90 ? "bg-red-400" : "bg-accent")} style={{ width: `${pct}%` }} />
                    </div>
                  </td>
                  <td className="px-5 py-3 text-right">
                    <Pill tone={n.healthy ? "green" : "red"}>{n.healthy ? t("num.yes") : t("num.no")}</Pill>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {d.numbers.length === 0 && <div className="px-4 py-8 text-center text-sm text-muted">{t("num.empty")}</div>}
      </div>

      <div className="card space-y-3 p-5">
        <h3 className="text-sm font-semibold">{t("campaignsTitle")}</h3>
        {d.campaigns.length === 0 && <p className="text-sm text-muted">{t("campaignsEmpty")}</p>}
        {d.campaigns.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 border-b border-line/40 pb-3 text-sm last:border-0">
            <div>
              <span className="font-medium">{c.name}</span>
              {c.pauseReason && (
                <div className="text-xs text-red-300">
                  {t("pausedReason")}: {c.pauseReason}
                </div>
              )}
            </div>
            <Pill tone={CAMPAIGN_TONE[c.status] ?? "gray"}>{t(`cstatus.${CAMPAIGN_STATUSES.includes(c.status) ? c.status : "rascunho"}`)}</Pill>
            {c.progress && <CampaignProgress p={c.progress} paused={c.status === "pausada"} />}
          </div>
        ))}
      </div>

      <PricingEditor key={JSON.stringify(d.bm.pricing)} bm={d.bm} />
    </div>
  );
}

/** Barra de progresso do disparo: enviadas/total, entregues, lidas, falhas e previsao de termino. */
function CampaignProgress({ p, paused }: { p: BmProgress; paused: boolean }) {
  const t = useTranslations("bm.progress");
  const { locale, chinese } = useApp();
  const n = (v: number) => num(v, locale, chinese);
  const pct = Math.max(0, Math.min(100, Math.round(p.sentPct)));
  const eta = p.etaMinutes === null || p.etaMinutes === undefined ? null : p.etaMinutes < 1 ? t("etaSoon") : p.etaMinutes < 90 ? t("etaMin", { n: Math.round(p.etaMinutes) }) : p.etaMinutes < 2880 ? t("etaHours", { n: Math.round(p.etaMinutes / 60) }) : t("etaDays", { n: Math.round(p.etaMinutes / 1440) });
  const done = p.total > 0 && p.queued === 0 && p.sent >= p.total - p.suppressed - p.failed - p.expired;
  return (
    <div className="w-full basis-full">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="tabular-nums">
          <b>{n(p.sent)}</b> / {n(p.total)} <span className="text-muted">{t("sent")} ({pct}%)</span>
        </span>
        <span className="text-muted">
          {done ? t("done") : paused ? t("paused") : eta ? `${t("eta")}: ${eta}${p.etaAt ? ` · ${dateTime(p.etaAt, locale)}` : ""}` : t("noEta")}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn("h-full rounded-full transition-all", paused ? "bg-yellow-400" : "bg-accent")} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-muted">
        <span>{t("delivered")}: <b className="text-white">{n(p.delivered)}</b></span>
        <span>{t("read")}: <b className="text-white">{n(p.read)}</b></span>
        <span>{t("failed")}: <b className={p.failed > 0 ? "text-red-300" : "text-white"}>{n(p.failed)}</b></span>
        {p.queued > 0 && <span>{t("queued")}: <b className="text-white">{n(p.queued)}</b></span>}
        {p.expired > 0 && <span>{t("expired")}: <b className="text-white">{n(p.expired)}</b></span>}
        {p.suppressed > 0 && <span>{t("suppressed")}: <b className="text-white">{n(p.suppressed)}</b></span>}
      </div>
      {p.etaReason && !done && <div className="mt-1 text-[11px] text-yellow-200">{p.etaReason}</div>}
    </div>
  );
}

type PriceRow = { category: "marketing" | "utility"; country: string; rate: string };
function rowsOf(p: BmPricing): PriceRow[] {
  const out: PriceRow[] = [];
  for (const c of ["marketing", "utility"] as const) for (const [k, v] of Object.entries(p.rates?.[c] ?? {})) out.push({ category: c, country: k, rate: String(v) });
  return out.length ? out : [{ category: "marketing", country: "*", rate: "" }];
}

function PricingEditor({ bm }: { bm: Bm }) {
  const t = useTranslations("bm.pricing");
  const { can } = useApp();
  const qc = useQueryClient();
  const [currency, setCurrency] = useState(bm.pricing.currency ?? "USD");
  const [rows, setRows] = useState<PriceRow[]>(() => rowsOf(bm.pricing));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const set = (i: number, patch: Partial<PriceRow>) => {
    setSaved(false);
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };

  async function save() {
    setError(null);
    setSaved(false);
    if (!/^[A-Z]{3}$/.test(currency)) return setError(t("errCurrency"));
    const rates: { marketing: Record<string, number>; utility: Record<string, number> } = { marketing: {}, utility: {} };
    for (const r of rows) {
      const country = r.country.trim().toUpperCase();
      const rate = Number(r.rate);
      if (!/^(\*|[A-Z]{2})$/.test(country) || r.rate.trim() === "" || !Number.isFinite(rate) || rate < 0 || rate > 100) return setError(t("errRow"));
      rates[r.category][country] = rate;
    }
    try {
      await bmApi.setPricing(bm.id, { currency, rates });
      setSaved(true);
      qc.invalidateQueries({ queryKey: ["bms"] });
      qc.invalidateQueries({ queryKey: ["bm-dash"] });
    } catch (e) {
      setError(errMsg(e));
    }
  }
  const manage = can("settings.manage");
  return (
    <div className="card space-y-3 p-5">
      {(bm.pricing.isDefault || bm.pricingNotice) && (
        <div className="flex items-start gap-2 rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-sm text-yellow-100">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <div>
            <b>{t("defaultTitle")}</b>
            <p className="text-xs">{bm.pricingNotice || t("defaultNotice")}</p>
            <p className="mt-1 text-[11px] opacity-80">{t("defaultHint")}</p>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">{t("title")}</h3>
          <p className="max-w-xl text-xs text-muted">{t("hint")}</p>
        </div>
        <Field label={t("currency")}>
          <input className="input w-24 font-mono uppercase" value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} disabled={!manage} />
        </Field>
      </div>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[1fr_90px_1fr_36px] items-center gap-2">
            <select className="input" value={r.category} onChange={(e) => set(i, { category: e.target.value as PriceRow["category"] })} disabled={!manage}>
              <option value="marketing">{t("marketing")}</option>
              <option value="utility">{t("utility")}</option>
            </select>
            <input className="input font-mono uppercase" value={r.country} maxLength={2} placeholder="BR / *" onChange={(e) => set(i, { country: e.target.value.toUpperCase() })} disabled={!manage} aria-label={t("country")} />
            <input className="input" type="number" min={0} max={100} step="0.0001" value={r.rate} placeholder={t("ratePh")} onChange={(e) => set(i, { rate: e.target.value })} disabled={!manage} aria-label={t("rate")} />
            <button type="button" className="btn-ghost px-2 py-2" onClick={() => setRows(rows.filter((_, j) => j !== i))} disabled={!manage || rows.length === 1} aria-label={t("removeRow")}>
              <Trash2 size={13} />
            </button>
          </div>
        ))}
      </div>
      <ErrorBox msg={error} />
      {saved && <p className="text-xs text-emerald-400">{t("saved")}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-ghost text-xs" onClick={() => setRows([...rows, { category: "marketing", country: "", rate: "" }])} disabled={!manage}>
          <Plus size={13} /> {t("addRow")}
        </button>
        <button type="button" className="btn-primary text-xs" onClick={save} disabled={!manage}>
          {t("save")}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modelos da BM
// ---------------------------------------------------------------------------
function BmTemplatesView({ bm }: { bm: Bm }) {
  const t = useTranslations("bm");
  const { locale, can } = useApp();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["bm-tpls", bm.id], queryFn: () => bmApi.templates(bm.id), refetchInterval: 20000 });
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const manage = can("settings.manage");
  async function sync() {
    setBusy(true);
    try {
      await bmApi.syncTemplates(bm.id);
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: ["bm-tpls"] });
      setTimeout(() => qc.invalidateQueries({ queryKey: ["bm-tpls"] }), 4000);
    }
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted">{t("tpl.intro")}</p>
        <div className="flex gap-2">
          <button className="btn-ghost" onClick={sync} disabled={busy || !manage}>
            <RefreshCw size={14} className={cn(busy && "animate-spin")} /> {t("tpl.sync")}
          </button>
          <button className="btn-primary" onClick={() => setCreating(true)} disabled={!manage}>
            <Plus size={15} /> {t("tpl.new")}
          </button>
        </div>
      </div>
      {q.isLoading && <Skeleton className="h-40" />}
      {q.error && <QueryError error={q.error} />}
      {q.data && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">{t("tpl.name")}</th>
                <th className="px-2 py-3 font-medium">{t("tpl.category")}</th>
                <th className="px-2 py-3 font-medium">{t("tpl.language")}</th>
                <th className="px-2 py-3 font-medium">{t("tpl.status")}</th>
                <th className="px-5 py-3 font-medium">{t("tpl.reason")}</th>
              </tr>
            </thead>
            <tbody>
              {q.data.map((x: BmTemplate) => (
                <tr key={x.id} className="border-b border-line/40 align-top">
                  <td className="px-5 py-3">
                    <div className="font-mono font-semibold">{x.name}</div>
                    <div className="text-[11px] text-muted">{dateTime(x.statusAt ?? x.createdAt, locale)}</div>
                  </td>
                  <td className="px-2 py-3">{t(`tpl.cat.${x.category}`)}</td>
                  <td className="px-2 py-3">{t(`tpl.lang.${x.language}`)}</td>
                  <td className="px-2 py-3">
                    <Pill tone={TPL_TONE[x.status] ?? "gray"}>{t(`tpl.st.${x.status in TPL_TONE ? x.status : "pending"}`)}</Pill>
                  </td>
                  <td className="px-5 py-3 text-xs text-muted">{x.reason ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {q.data.length === 0 && <div className="px-4 py-10 text-center text-sm text-muted">{t("tpl.empty")}</div>}
        </div>
      )}
      {creating && <BmTemplateModal bm={bm} onClose={() => setCreating(false)} />}
    </div>
  );
}

function BmTemplateModal({ bm, onClose }: { bm: Bm; onClose: () => void }) {
  const t = useTranslations("bm.tpl");
  const tc = useTranslations("common");
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [category, setCategory] = useState<BmCategory>("MARKETING");
  const [language, setLanguage] = useState<BmLanguage>("pt_BR");
  const [body, setBody] = useState("");
  const [aiMediaId, setAiMediaId] = useState("");
  const [examples, setExamples] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const used = useMemo(() => [...new Set([...body.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]!))].filter((v) => (BM_VARIABLES as readonly string[]).includes(v)), [body]);
  const sample = { ...SAMPLE, ...Object.fromEntries(Object.entries(examples).filter(([, v]) => v.trim())) };

  async function submit() {
    setError(null);
    if (!/^[a-z0-9_]{1,120}$/.test(name)) return setError(t("nameRule"));
    if (!body.trim()) return setError(t("bodyRequired"));
    setBusy(true);
    try {
      await bmApi.createTemplate(bm.id, { name, category, language, body: body.trim(), examples: Object.fromEntries(used.map((v) => [v, examples[v]?.trim() || SAMPLE[v] || ""])), ...(aiMediaId ? { aiMediaId } : {}) });
      qc.invalidateQueries({ queryKey: ["bm-tpls"] });
      qc.invalidateQueries({ queryKey: ["bm-dash"] });
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={t("new")} wide>
      <div className="grid gap-5 lg:grid-cols-[1fr_280px]">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t("name")}>
              <input className="input font-mono" value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="boas_vindas" maxLength={120} />
            </Field>
            <Field label={t("category")}>
              <select className="input" value={category} onChange={(e) => setCategory(e.target.value as BmCategory)}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t(`cat.${c}`)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("language")}>
              <select className="input" value={language} onChange={(e) => setLanguage(e.target.value as BmLanguage)}>
                {LANGS.map((l) => (
                  <option key={l} value={l}>
                    {t(`lang.${l}`)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label={t("body")} hint={t("bodyHint")}>
            <textarea className="input min-h-[140px] font-sans" value={body} onChange={(e) => setBody(e.target.value)} maxLength={1024} placeholder={t("bodyPh")} />
          </Field>
          <AiMediaPicker brandId={bm.brandId} value={aiMediaId} onChange={setAiMediaId} channels={["bm"]} />
          <div className="flex flex-wrap gap-1">
            {BM_VARIABLES.map((v) => (
              <button key={v} type="button" className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[11px] text-muted hover:border-accent hover:text-white" onClick={() => setBody(`${body}{${v}}`)}>
                {`{${v}}`}
              </button>
            ))}
          </div>
          {used.length > 0 && (
            <div className="grid gap-2 rounded-2xl border border-line p-3 sm:grid-cols-2">
              <p className="text-[11px] text-muted sm:col-span-2">{t("examplesHint")}</p>
              {used.map((v) => (
                <Field key={v} label={`{${v}}`}>
                  <input className="input" value={examples[v] ?? ""} placeholder={SAMPLE[v]} onChange={(e) => setExamples({ ...examples, [v]: e.target.value })} maxLength={100} />
                </Field>
              ))}
            </div>
          )}
          <p className="text-[11px] text-muted">{t("approvalNote")}</p>
        </div>
        <div>
          <div className="label">{t("preview")}</div>
          <div className="rounded-[28px] border border-line bg-[#0b141a] p-3">
            <div className="ml-auto max-w-[95%] overflow-hidden rounded-xl rounded-tr-sm bg-[#005c4b] text-[13px] text-white">
              {aiMediaId && <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={aiWorkflowsApi.imageUrl(aiMediaId)} alt="" className="h-28 w-full object-cover" />
              </>}
              <p className="whitespace-pre-line px-3 py-2">{previewText(body, sample) || "…"}</p>
              <div className="px-3 pb-1 text-right text-[10px] text-white/60">12:30 ✓✓</div>
            </div>
          </div>
        </div>
      </div>
      <div className="mt-3">
        <ErrorBox msg={error} />
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>
          {tc("cancel")}
        </button>
        <button className="btn-primary" onClick={submit} disabled={busy}>
          <Send size={14} /> {busy ? "…" : t("submit")}
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Campanhas pela BM (tela Campanhas)
// ---------------------------------------------------------------------------
export function BmCampaignsPanel() {
  const t = useTranslations("bm.campaign");
  const { brands, can, locale, chinese } = useApp();
  const brandId = useBrandFilter();
  const qc = useQueryClient();
  const manage = can("settings.manage");
  const ids = brandId ? [brandId] : brands.map((b) => b.id);
  const q = useQuery({ queryKey: ["bm-campaigns", ids.join(",")], queryFn: async () => (await Promise.all(ids.map((id) => bmApi.campaigns(id)))).flat(), enabled: ids.length > 0, refetchInterval: 15000 });
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function run(c: BmCampaign, fn: () => Promise<unknown>) {
    setError(null);
    setBusyId(c.id);
    try {
      await fn();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusyId(null);
      qc.invalidateQueries({ queryKey: ["bm-campaigns"] });
      qc.invalidateQueries({ queryKey: ["campaigns"] });
      qc.invalidateQueries({ queryKey: ["bm-dash"] });
    }
  }
  if (!q.data?.length && !q.error) return null;
  return (
    <div className="card mt-5 space-y-3 p-5">
      <h3 className="text-sm font-semibold">{t("listTitle")}</h3>
      <ErrorBox msg={error} />
      {q.data?.map((c) => {
        const est = c.estimate;
        const ready = !!est && !!c.estimatedAt && est.missingRates.length === 0;
        const editable = c.status === "rascunho" || c.status === "agendada";
        return (
          <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-line/40 pb-3 text-sm last:border-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-medium">{c.name}</span>
                <Pill tone={CAMPAIGN_TONE[c.status] ?? "gray"}>{t(`status.${CAMPAIGN_STATUSES.includes(c.status) ? c.status : "rascunho"}`)}</Pill>
              </div>
              {c.status === "pausada" && (
                <div className="mt-1 flex items-start gap-1 text-xs text-red-300">
                  <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                  <span>
                    {t("pausedReason")}: {c.pauseReason ?? t("noReason")}
                    {c.pausedAt ? ` · ${dateTime(c.pausedAt, locale)}` : ""}
                  </span>
                </div>
              )}
              {editable && (
                <div className="mt-1 text-xs text-muted">
                  {est ? t("estimated", { total: cost(est.total, est.currency), n: num(est.billable, locale, chinese) }) : t("needEstimate")}
                  {est && est.missingRates.length > 0 && <span className="text-yellow-200"> · {t("missingRates", { c: est.missingRates.join(", ") })}</span>}
                </div>
              )}
            </div>
            <div className="flex gap-2">
              {editable && (
                <>
                  <button className="btn-ghost px-3 py-1.5 text-xs" disabled={!manage || busyId === c.id} onClick={() => run(c, () => bmApi.estimate(c.id))}>
                    <Calculator size={13} /> {t("estimate")}
                  </button>
                  <button className="btn-primary px-3 py-1.5 text-xs" disabled={!manage || !ready || busyId === c.id} title={ready ? undefined : t("needEstimate")} onClick={() => run(c, () => bmApi.send(c.id))}>
                    <Send size={13} /> {t("send")}
                  </button>
                </>
              )}
              {c.status === "enviando" && (
                <button className="btn-ghost px-3 py-1.5 text-xs" disabled={!manage || busyId === c.id} onClick={() => run(c, () => bmApi.pause(c.id))}>
                  <Pause size={13} /> {t("pause")}
                </button>
              )}
              {c.status === "pausada" && (
                <button className="btn-primary px-3 py-1.5 text-xs" disabled={!manage || busyId === c.id} onClick={() => run(c, () => bmApi.resume(c.id))}>
                  <Play size={13} /> {t("resume")}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function BmCampaignModal({ defaultBrand, onClose }: { defaultBrand: string; onClose: () => void }) {
  const t = useTranslations("bm.campaign");
  const tw = useTranslations("ai.workflows");
  const ts = useTranslations("source");
  const tc = useTranslations("common");
  const { brands, locale, chinese } = useApp();
  const qc = useQueryClient();
  const [brandId, setBrandId] = useState(defaultBrand || brands[0]?.id || "");
  const [name, setName] = useState("");
  const [bmId, setBmId] = useState("");
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [temps, setTemps] = useState<string[]>(["frio"]);
  const [source, setSource] = useState("");
  const [bonusId, setBonusId] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [controlPct, setControlPct] = useState(10);
  const [maxPerSecond, setMaxPerSecond] = useState(5);
  const [smart, setSmart] = useState(DEFAULT_SMART);
  const [multi, setMulti] = useState<ChannelsFormValue>(EMPTY_CHANNELS);
  const [campaignId, setCampaignId] = useState<string | null>(null);
  const [est, setEst] = useState<BmEstimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const bmsQ = useQuery({ queryKey: ["bms", brandId], queryFn: () => bmApi.list(brandId), enabled: !!brandId });
  const dashQ = useQuery({ queryKey: ["bm-dash", bmId], queryFn: () => bmApi.dashboard(bmId), enabled: !!bmId });
  const tplQ = useQuery({ queryKey: ["bm-tpls", bmId], queryFn: () => bmApi.templates(bmId), enabled: !!bmId });
  const bonusQ = useQuery({ queryKey: ["bonuses", brandId], queryFn: () => ds.listBonuses(brandId), enabled: !!brandId });
  const audQ = useQuery({ queryKey: ["audience", brandId, temps, source], queryFn: () => ds.estimateAudience({ brandId, temperatures: temps as never, source: source || null }), enabled: !!brandId });
  const healthy = (dashQ.data?.numbers ?? []).filter((n) => n.healthy);
  const approved = (tplQ.data ?? []).filter((x) => x.status === "approved");

  // Qualquer mudanca invalida a estimativa: e preciso estimar de novo antes de disparar.
  const accKey = accountIds.join(",");
  useEffect(() => setEst(null), [name, bmId, accKey, templateId, temps, source, bonusId, linkUrl, controlPct, maxPerSecond, smart, multi]);

  const toggleTemp = (k: string) => setTemps((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
  const toggleAcc = (id: string) => setAccountIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  async function estimate() {
    setError(null);
    if (!name.trim()) return setError(t("errors.name"));
    if (!bmId) return setError(t("errors.bm"));
    if (!accountIds.length) return setError(t("errors.numbers"));
    if (!templateId) return setError(t("errors.template"));
    if (!temps.length) return setError(t("errors.audience"));
    const ce = channelsError(multi, { bodyRequired: true });
    if (ce) return setError(t(`errors.${ce === "body" ? "channelBody" : "freeOnly"}`));
    setBusy(true);
    try {
      const body = {
        name: name.trim(),
        filters: { temperature: temps, ...(source ? { source } : {}) },
        bonusId: bonusId || null,
        linkUrl: linkUrl.trim() || null,
        controlPct,
        smart: smartPayload(smart),
        multi: channelsPayload(multi, { body: true }),
        bm: { bmId, accountIds, templateId, maxPerSecond },
      };
      let id = campaignId;
      if (id) await bmApi.update(id, body);
      else {
        id = (await bmApi.createCampaign({ brandId, ...body })).id;
        setCampaignId(id);
      }
      setEst(await bmApi.estimate(id));
      qc.invalidateQueries({ queryKey: ["bm-campaigns"] });
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  async function send() {
    if (!campaignId || !est) return;
    setError(null);
    setBusy(true);
    try {
      await bmApi.send(campaignId);
      qc.invalidateQueries({ queryKey: ["campaigns"] });
      qc.invalidateQueries({ queryKey: ["bm-campaigns"] });
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  const canSend = !!est && est.missingRates.length === 0 && est.capacity.healthyNumbers > 0 && !busy;

  return (
    <Modal open onClose={onClose} title={t("title")} wide>
      <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("name")}>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder={t("namePh")} />
            </Field>
            <Field label={t("brand")}>
              <select
                className="input"
                value={brandId}
                onChange={(e) => {
                  setBrandId(e.target.value);
                  setBmId("");
                  setAccountIds([]);
                  setTemplateId("");
                }}
              >
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("bm")} className="sm:col-span-2">
              <select
                className="input"
                value={bmId}
                onChange={(e) => {
                  setBmId(e.target.value);
                  setAccountIds([]);
                  setTemplateId("");
                }}
              >
                <option value="">{t("pickBm")}</option>
                {bmsQ.data?.map((b) => (
                  <option key={b.id} value={b.id} disabled={b.status !== "connected"}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          {bmId && (
            <div>
              <span className="label">{t("numbers")}</span>
              {dashQ.isLoading && <Skeleton className="h-10" />}
              <div className="flex flex-wrap gap-2">
                {healthy.map((n) => (
                  <button key={n.accountId} type="button" onClick={() => toggleAcc(n.accountId)} className={cn("chip", accountIds.includes(n.accountId) && "border-accent text-white")}>
                    <span className={cn("h-2 w-2 rounded-full", n.quality === "GREEN" ? "bg-emerald-400" : "bg-yellow-300")} />
                    {n.label} · <span className="font-mono text-[11px]">{n.phoneNumber}</span> · {t("remaining", { n: num(n.remaining, locale, chinese) })}
                  </button>
                ))}
              </div>
              {dashQ.data && healthy.length === 0 && <p className="text-xs text-yellow-200">{t("noHealthy")}</p>}
              {dashQ.data && dashQ.data.numbers.length > healthy.length && <p className="mt-1 text-[11px] text-muted">{t("onlyHealthy")}</p>}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("template")} className="sm:col-span-2">
              <select className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)} disabled={!bmId}>
                <option value="">{t("pickTemplate")}</option>
                {approved.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} · {x.language}
                  </option>
                ))}
              </select>
            </Field>
            {tplQ.data?.find((item) => item.id === templateId)?.aiMediaId && <div className="sm:col-span-2 flex items-center gap-3 rounded-lg border border-line p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={aiWorkflowsApi.imageUrl(tplQ.data.find((item) => item.id === templateId)!.aiMediaId!)} alt="" className="h-14 w-14 rounded object-cover" />
              <span className="text-xs text-muted">{tw("templateHeaderImage")}</span>
            </div>}
            <Field label={t("speed")} hint={t("speedHint")}>
              <input className="input" type="number" min={1} max={80} value={maxPerSecond} onChange={(e) => setMaxPerSecond(Math.min(80, Math.max(1, Math.round(Number(e.target.value) || 1))))} />
            </Field>
          </div>

          <div>
            <span className="label">{t("audience")}</span>
            <div className="flex flex-wrap gap-1.5">
              {TEMPERATURES.map((k) => (
                <button key={k} type="button" onClick={() => toggleTemp(k)} className={cn("rounded-full border border-transparent px-1 py-0.5 transition", temps.includes(k) ? "ring-2 ring-accent" : "opacity-40 hover:opacity-80")}>
                  <TempBadge t={k} />
                </button>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select className="input w-auto py-1.5 text-xs" value={source} onChange={(e) => setSource(e.target.value)}>
                {SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {s ? ts(s) : t("anySource")}
                  </option>
                ))}
              </select>
              <span className="text-xs text-muted">{audQ.isFetching ? "…" : t("audienceSize", { n: num(audQ.data?.size ?? 0, locale, chinese) })}</span>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("bonus")}>
              <select className="input" value={bonusId} onChange={(e) => setBonusId(e.target.value)}>
                <option value="">{t("noBonus")}</option>
                {bonusQ.data
                  ?.filter((b) => b.active)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} · {b.value}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label={t("link")}>
              <input className="input" type="url" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="https://…" />
            </Field>
          </div>
          <div>
            <span className="label">{t("control")}</span>
            <div className="flex items-center gap-3">
              <input type="range" min={0} max={50} step={5} value={controlPct} onChange={(e) => setControlPct(Number(e.target.value))} className="flex-1 accent-[var(--accent,#FF6A00)]" />
              <span className="w-12 text-right font-display text-2xl leading-none text-accent">{controlPct}%</span>
            </div>
          </div>
          <ChannelPicker brandId={brandId} value={multi} onChange={setMulti} bodyMode="required" />
          <SmartOptionsField value={smart} onChange={setSmart} />
        </div>

        <div className="space-y-3">
          <span className="label">{t("estimateTitle")}</span>
          {!est && <p className="rounded-xl border border-dashed border-line p-3 text-xs text-muted">{t("estimateRequired")}</p>}
          {est && campaignId && <ForecastPanel brandId={brandId} automationId={campaignId} filters={{ temperature: temps, ...(source ? { source } : {}) }} controlPct={controlPct} bonusId={bonusId || null} channel="bm" />}
          {est && (
            <div className="space-y-3 rounded-2xl border border-accent/40 bg-accent/5 p-4 text-sm">
              <div className="font-display text-4xl leading-none text-accent">{cost(est.total, est.currency)}</div>
              <p className="text-[11px] text-muted">{t("upperBound")}</p>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                <dt className="text-muted">{t("est.audience")}</dt>
                <dd className="text-right tabular-nums">{num(est.audience, locale, chinese)}</dd>
                <dt className="text-muted">{t("est.control")}</dt>
                <dd className="text-right tabular-nums">{num(est.control, locale, chinese)}</dd>
                <dt className="text-muted">{t("est.billable")}</dt>
                <dd className="text-right tabular-nums">{num(est.billable, locale, chinese)}</dd>
                <dt className="text-muted">{t("est.today")}</dt>
                <dd className="text-right tabular-nums">{num(est.capacity.availableToday, locale, chinese)}</dd>
                <dt className="text-muted">{t("est.days")}</dt>
                <dd className="text-right tabular-nums">{est.capacity.daysNeeded ?? "—"}</dd>
                <dt className="text-muted">{t("est.minutes")}</dt>
                <dd className="text-right tabular-nums">{num(est.capacity.minutesAtCeiling, locale, chinese)}</dd>
              </dl>
              <div className="space-y-0.5 border-t border-line/60 pt-2 text-xs">
                {est.byCountry.map((c) => (
                  <div key={c.country} className="flex justify-between gap-2">
                    <span className="text-muted">
                      {c.country} · {num(c.recipients, locale, chinese)}
                    </span>
                    <span className="tabular-nums">{c.rate === null ? <span className="text-yellow-200">{t("noRate")}</span> : cost(c.cost, est.currency)}</span>
                  </div>
                ))}
              </div>
              {est.missingRates.length > 0 && <p className="rounded-lg border border-yellow-500/40 bg-yellow-500/10 p-2 text-[11px] text-yellow-100">{t("missingRates", { c: est.missingRates.join(", ") })}</p>}
              {est.capacity.healthyNumbers === 0 && <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-2 text-[11px] text-red-200">{t("noHealthy")}</p>}
            </div>
          )}
        </div>
      </div>
      <div className="mt-3">
        <ErrorBox msg={error} />
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>
          {tc("cancel")}
        </button>
        <button className="btn-ghost" onClick={estimate} disabled={busy}>
          <Calculator size={14} /> {busy ? "…" : t("estimate")}
        </button>
        <button className="btn-primary" onClick={send} disabled={!canSend} title={est ? undefined : t("estimateRequired")}>
          <Send size={14} /> {t("send")}
        </button>
      </div>
    </Modal>
  );
}
