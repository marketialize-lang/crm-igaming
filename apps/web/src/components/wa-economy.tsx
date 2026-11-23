"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { AlertTriangle, Bot, Clock, Megaphone, PiggyBank, Plus, Radio, Settings2, Wallet as WalletIcon } from "lucide-react";
import { LOCALES } from "@crm/shared/browser";
import { costApi, ds, type CampaignCostReport, type FreeOnlySettings, type SmartOptions, type Wallet } from "@/lib/data";
import { useApp } from "@/components/providers";
import { Modal, Skeleton, Toggle } from "@/components/ui";
import { Field, Pill, QueryError, Stat, useBrandFilter } from "@/components/p2";
import { dateTime, num } from "@/lib/format";
import { cn } from "@/lib/cn";

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const ErrorBox = ({ msg }: { msg: string | null }) => (msg ? <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{msg}</p> : null);
const usd = (n: number, digits = 2) => `US$ ${n.toFixed(digits)}`;

/** Relogio de 1s para as contagens regressivas. */
function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
function countdown(until: string, now: number): string {
  const s = Math.max(0, Math.floor((Date.parse(until) - now) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}h ${String(m).padStart(2, "0")}m ${String(s % 60).padStart(2, "0")}s`;
}

// ---------------------------------------------------------------------------
// Opcoes de disparo inteligente (campanhas e reguas)
// ---------------------------------------------------------------------------
export interface SmartForm {
  free: boolean;
  ret: boolean;
  factor: number;
}
export const DEFAULT_SMART: SmartForm = { free: false, ret: false, factor: 10 };
export const smartFrom = (s?: SmartOptions | null): SmartForm => ({ free: !!s?.prioritizeFreeWindows, ret: !!s?.onlyExpectedReturn?.enabled, factor: s?.onlyExpectedReturn?.factor ?? 10 });
export const smartPayload = (s: SmartForm): SmartOptions => ({
  prioritizeFreeWindows: s.free,
  onlyExpectedReturn: { enabled: s.ret, ...(s.ret && s.factor >= 0.1 ? { factor: s.factor } : {}) },
});

export function SmartOptionsField({ value, onChange, journey }: { value: SmartForm; onChange: (v: SmartForm) => void; journey?: boolean }) {
  const t = useTranslations("eco.smart");
  return (
    <div className="space-y-3 rounded-2xl border border-line p-4">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-accent">
        <PiggyBank size={14} /> {t("title")}
      </div>
      <div>
        <Toggle checked={value.free} onChange={(v) => onChange({ ...value, free: v })} label={t("free")} />
        <p className="ml-14 mt-1 text-[11px] text-muted">{journey ? t("freeHintJourney") : t("freeHint")}</p>
      </div>
      <div>
        <Toggle checked={value.ret} onChange={(v) => onChange({ ...value, ret: v })} label={t("ret")} />
        <p className="ml-14 mt-1 text-[11px] text-muted">{t("retHint")}</p>
        {value.ret && (
          <div className="ml-14 mt-2 flex items-center gap-2">
            <label className="text-xs text-muted" htmlFor="smart-factor">
              {t("factor")}
            </label>
            <input id="smart-factor" className="input w-24 py-1.5" type="number" min={0.1} max={100000} step={0.5} value={value.factor} onChange={(e) => onChange({ ...value, factor: Number(e.target.value) })} />
            <span className="text-[11px] text-muted">{t("factorHint", { f: value.factor || 0 })}</span>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Aba Economia (WhatsApp)
// ---------------------------------------------------------------------------
export function EconomySection() {
  const t = useTranslations("eco");
  const { brands } = useApp();
  const filter = useBrandFilter();
  const [picked, setPicked] = useState("");
  const brandId = filter ?? (picked || brands[0]?.id || "");
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted">{t("intro")}</p>
        {!filter && brands.length > 1 && (
          <select className="input w-auto py-1.5 text-sm" value={brandId} onChange={(e) => setPicked(e.target.value)} aria-label={t("brand")}>
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {brandId ? <EconomyBrand key={brandId} brandId={brandId} /> : <div className="rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">{t("noBrand")}</div>}
    </div>
  );
}

function EconomyBrand({ brandId }: { brandId: string }) {
  const t = useTranslations("eco");
  const q = useQuery({ queryKey: ["wa-eco", brandId], queryFn: () => costApi.settings(brandId) });
  if (q.isLoading) return <Skeleton className="h-60" />;
  if (q.error || !q.data) return <QueryError error={q.error} />;
  return (
    <>
      <div className="grid gap-5 xl:grid-cols-2" data-tour="eco-cards">
        <FreeOnlyCard brandId={brandId} initial={q.data.freeOnly} />
        <BotCard brandId={brandId} initial={q.data.bot.texts} initialEnabled={q.data.bot.enabled} />
      </div>
      <h3 className="font-display text-2xl leading-none" data-tour="eco-report">{t("report.title")}</h3>
      <EconomyReport brandId={brandId} />
    </>
  );
}

function FreeOnlyCard({ brandId, initial }: { brandId: string; initial: FreeOnlySettings }) {
  const t = useTranslations("eco.freeOnly");
  const tc = useTranslations("common");
  const { can } = useApp();
  const qc = useQueryClient();
  const [v, setV] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = v.enabled !== initial.enabled || v.allowance !== initial.allowance || v.ttlDays !== initial.ttlDays;
  async function save() {
    setError(null);
    setSaved(false);
    if (!Number.isInteger(v.allowance) || v.allowance < 1 || v.allowance > 100000) return setError(t("errors.allowance"));
    if (!Number.isInteger(v.ttlDays) || v.ttlDays < 1 || v.ttlDays > 60) return setError(t("errors.ttl"));
    setBusy(true);
    try {
      await costApi.setFreeOnly(brandId, v);
      await qc.invalidateQueries({ queryKey: ["wa-eco", brandId] });
      qc.invalidateQueries({ queryKey: ["wa-eco-report", brandId] });
      setSaved(true);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card space-y-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Radio size={16} className="text-accent" />
          <h3 className="font-semibold">{t("title")}</h3>
        </div>
        <Pill tone={v.enabled ? "green" : "gray"}>{v.enabled ? t("on") : t("off")}</Pill>
      </div>
      <Toggle checked={v.enabled} onChange={(x) => setV({ ...v, enabled: x })} label={t("toggle")} />
      <div className="space-y-1.5 rounded-xl border border-accent/30 bg-accent/5 p-3 text-xs text-muted">
        <p>{t("explain1")}</p>
        <p>{t("explain2")}</p>
        <p>{t("explain3")}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("allowance")} hint={t("allowanceHint")}>
          <input className="input" type="number" min={1} max={100000} value={v.allowance} onChange={(e) => setV({ ...v, allowance: Math.round(Number(e.target.value) || 0) })} />
        </Field>
        <Field label={t("ttl")} hint={t("ttlHint")}>
          <input className="input" type="number" min={1} max={60} value={v.ttlDays} onChange={(e) => setV({ ...v, ttlDays: Math.round(Number(e.target.value) || 0) })} />
        </Field>
      </div>
      <ErrorBox msg={error} />
      <div className="flex items-center justify-end gap-3">
        {saved && !dirty && <span className="text-xs text-emerald-300">{t("saved")}</span>}
        <button className="btn-primary" onClick={save} disabled={busy || !dirty || !can("settings.manage")}>
          {busy ? "…" : tc("save")}
        </button>
      </div>
    </section>
  );
}

function BotCard({ brandId, initial, initialEnabled }: { brandId: string; initial: Record<string, string>; initialEnabled: boolean }) {
  const t = useTranslations("eco.bot");
  const tc = useTranslations("common");
  const { can } = useApp();
  const qc = useQueryClient();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [texts, setTexts] = useState<Record<string, string>>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = enabled !== initialEnabled || LOCALES.some((l) => (texts[l] ?? "") !== (initial[l] ?? ""));
  async function save() {
    setError(null);
    setSaved(false);
    if (LOCALES.some((l) => !texts[l]?.trim())) return setError(t("errors.empty"));
    setBusy(true);
    try {
      await costApi.setBot(brandId, { enabled, texts: Object.fromEntries(LOCALES.map((l) => [l, texts[l]!.trim()])) });
      await qc.invalidateQueries({ queryKey: ["wa-eco", brandId] });
      setSaved(true);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card space-y-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Bot size={16} className="text-accent" />
          <h3 className="font-semibold">{t("title")}</h3>
        </div>
        <Pill tone={enabled ? "green" : "gray"}>{enabled ? t("on") : t("off")}</Pill>
      </div>
      <Toggle checked={enabled} onChange={setEnabled} label={t("toggle")} />
      <p className="text-xs text-muted">{t("explain")}</p>
      <div className="space-y-3">
        {LOCALES.map((l) => (
          <Field key={l} label={t(`lang.${l}`)}>
            <textarea className="input min-h-[72px] font-sans" value={texts[l] ?? ""} maxLength={1000} onChange={(e) => setTexts({ ...texts, [l]: e.target.value })} />
          </Field>
        ))}
        <p className="text-[11px] text-muted">{t("hint")}</p>
      </div>
      <ErrorBox msg={error} />
      <div className="flex items-center justify-end gap-3">
        {saved && !dirty && <span className="text-xs text-emerald-300">{t("saved")}</span>}
        <button className="btn-primary" onClick={save} disabled={busy || !dirty || !can("settings.manage")}>
          {busy ? "…" : tc("save")}
        </button>
      </div>
    </section>
  );
}

function EconomyReport({ brandId }: { brandId: string }) {
  const t = useTranslations("eco.report");
  const { locale, chinese } = useApp();
  const [days, setDays] = useState(30);
  const q = useQuery({ queryKey: ["wa-eco-report", brandId, days], queryFn: () => costApi.report(brandId, days), refetchInterval: 30000 });
  if (q.isLoading) return <Skeleton className="h-48" />;
  if (q.error || !q.data) return <QueryError error={q.error} />;
  const r = q.data;
  const pctFree = r.sent.total ? Math.round((r.sent.free / r.sent.total) * 100) : 0;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {[7, 30, 90].map((d) => (
          <button key={d} onClick={() => setDays(d)} className={cn("chip", days === d && "border-accent text-white")}>
            {t("days", { n: d })}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("free")} value={num(r.sent.free, locale, chinese)} sub={t("freeSub", { p: pctFree })} accent />
        <Stat label={t("paid")} value={num(r.sent.paid, locale, chinese)} sub={t("paidSub", { n: num(r.sent.total, locale, chinese) })} />
        <Stat label={t("awaiting")} value={num(r.awaitingWindow, locale, chinese)} sub={t("awaitingSub", { n: num(r.releasedFromQueue, locale, chinese) })} />
        <Stat label={t("expired")} value={num(r.expiredWithoutWindow, locale, chinese)} sub={t("expiredSub")} />
      </div>
      <div className="card overflow-x-auto">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4">
          <h4 className="text-sm font-semibold">{t("allowanceTitle")}</h4>
          <span className="text-[11px] text-muted">{t("allowanceSub", { n: num(r.allowance.perNumberPerMonth, locale, chinese) })}</span>
        </div>
        <table className="mt-2 w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="px-5 py-3 font-medium">{t("number")}</th>
              <th className="px-2 py-3 font-medium">{t("used")}</th>
              <th className="px-5 py-3 text-right font-medium">{t("remaining")}</th>
            </tr>
          </thead>
          <tbody>
            {r.allowance.numbers.map((n) => (
              <tr key={n.accountId} className="border-b border-line/40">
                <td className="px-5 py-3">
                  <div className="font-medium">{n.label}</div>
                  <div className="font-mono text-xs text-muted">{n.phoneNumber}</div>
                </td>
                <td className="w-72 px-2 py-3">
                  <div className="mb-1 text-xs text-muted">
                    {num(n.used, locale, chinese)} / {num(r.allowance.perNumberPerMonth, locale, chinese)} · {n.pct}%
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={Math.min(100, n.pct)} aria-valuemin={0} aria-valuemax={100}>
                    <div className={cn("h-full rounded-full", n.pct >= 100 ? "bg-red-400" : n.pct >= 80 ? "bg-yellow-300" : "bg-accent")} style={{ width: `${Math.min(100, n.pct)}%` }} />
                  </div>
                </td>
                <td className="px-5 py-3 text-right tabular-nums">{num(n.remaining, locale, chinese)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {r.allowance.numbers.length === 0 && <div className="px-4 py-8 text-center text-sm text-muted">{t("noNumbers")}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bloco Custo do relatorio da campanha
// ---------------------------------------------------------------------------
export function CampaignCost({ campaignId, enabled }: { campaignId: string; enabled: boolean }) {
  const t = useTranslations("eco.cost");
  const { locale, chinese } = useApp();
  const q = useQuery({ queryKey: ["campaign-cost", campaignId], queryFn: () => costApi.campaignCost(campaignId), enabled, retry: false });
  if (!enabled) return null;
  if (q.isLoading) return <Skeleton className="h-32" />;
  // Sem custo calculado (campanha fora da BM / rota ausente): o bloco simplesmente nao aparece.
  if (q.error || !q.data) return null;
  const r: CampaignCostReport = q.data;
  const cur = r.currency ?? "";
  const money = (n: number | null) => (n === null ? "—" : `${cur} ${n.toFixed(2)}`.trim());
  return (
    <div className="space-y-3 rounded-2xl border border-line bg-panel2/40 p-4">
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide text-muted">
        <PiggyBank size={13} className="text-accent" /> {t("title")}
      </div>
      <div className="grid grid-cols-3 gap-3 text-center">
        <Mini label={t("estimated")} value={money(r.estimatedCost)} />
        <Mini label={t("expected")} value={money(r.expectedCost)} />
        <Mini label={t("actual")} value={r.actualMessagesPriced > 0 ? money(r.actualCost) : "—"} accent />
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
        <span className="text-xs text-muted">{t("freeMsgs")}</span>
        <span className="text-right tabular-nums">{num(r.freeMessages, locale, chinese)}</span>
        <span className="text-xs text-muted">{t("paidMsgs")}</span>
        <span className="text-right tabular-nums">{num(r.paidMessages, locale, chinese)}</span>
        {r.actualMessagesPriced < r.paidMessages && (
          <>
            <span className="text-xs text-muted">{t("priced")}</span>
            <span className="text-right tabular-nums">
              {num(r.actualMessagesPriced, locale, chinese)} / {num(r.paidMessages, locale, chinese)}
            </span>
          </>
        )}
      </div>
      <div className="space-y-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-emerald-300">{t("savings")}</span>
          <b className="font-display text-2xl leading-none text-emerald-300">{money(r.savings.total)}</b>
        </div>
        <div className="flex justify-between gap-2 text-xs">
          <span className="text-muted">{t("byFree")}</span>
          <span className="tabular-nums">{money(r.savings.freeWindows)}</span>
        </div>
        <div className="flex justify-between gap-2 text-xs">
          <span className="text-muted">{t("byReturn", { n: num(r.skippedByExpectedReturn, locale, chinese) })}</span>
          <span className="tabular-nums">{money(r.savings.skippedByExpectedReturn)}</span>
        </div>
      </div>
      {r.categoryMismatches > 0 && <p className="text-[11px] text-yellow-200">{t("mismatch", { n: r.categoryMismatches })}</p>}
    </div>
  );
}

function Mini({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-xl border border-line p-2">
      <div className="text-[10px] uppercase tracking-wide text-muted">{label}</div>
      <div className={cn("mt-0.5 font-display text-xl leading-none tabular-nums", accent && "text-accent")}>{value}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Janelas abertas na ficha do jogador
// ---------------------------------------------------------------------------
export function PlayerWindows({ playerId }: { playerId: string }) {
  const t = useTranslations("eco.windows");
  const { locale } = useApp();
  const now = useNow();
  const q = useQuery({ queryKey: ["player-windows", playerId], queryFn: () => costApi.playerWindows(playerId), retry: false, refetchInterval: 60000 });
  if (q.isLoading) return <Skeleton className="h-24" />;
  if (q.error || !q.data) return null; // API sem o recurso / jogador sem conversa
  const w = q.data;
  const svcOpen = w.service.open && !!w.service.expiresAt && Date.parse(w.service.expiresAt) > now;
  const fepOpen = w.freeEntryPoint.open && !!w.freeEntryPoint.expiresAt && Date.parse(w.freeEntryPoint.expiresAt) > now;
  const o = w.origin;
  const hasOrigin = !!(o.adId || o.ctwaClid || o.adCampaignId || o.sourceType);
  return (
    <div className="rounded-2xl border border-line bg-panel p-4">
      <div className="mb-3 flex items-center gap-2 text-xs uppercase tracking-wide text-muted">
        <Clock size={13} className="text-accent" /> {t("title")}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <WindowBox label={t("service")} sub={t("serviceSub")} open={svcOpen} left={svcOpen ? countdown(w.service.expiresAt!, now) : null} since={w.service.openedAt ? dateTime(w.service.openedAt, locale) : null} />
        <WindowBox label={t("fep")} sub={t("fepSub")} open={fepOpen} left={fepOpen ? countdown(w.freeEntryPoint.expiresAt!, now) : null} since={w.freeEntryPoint.openedAt ? dateTime(w.freeEntryPoint.openedAt, locale) : null} pending={!fepOpen && !!w.freeEntryPoint.referralAt && !w.freeEntryPoint.openedAt} />
      </div>
      {!svcOpen && !fepOpen && <p className="mt-2 text-[11px] text-muted">{t("noneOpen")}</p>}
      {hasOrigin && (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-line/60 pt-3 text-xs">
          <dt className="flex items-center gap-1 text-muted">
            <Megaphone size={12} /> {t("origin")}
          </dt>
          <dd className="text-right">{o.sourceType ?? "ad"}</dd>
          {o.adId && (
            <>
              <dt className="text-muted">{t("adId")}</dt>
              <dd className="truncate text-right font-mono">{o.adId}</dd>
            </>
          )}
          {o.adCampaignId && (
            <>
              <dt className="text-muted">{t("adCampaign")}</dt>
              <dd className="truncate text-right font-mono">{o.adCampaignId}</dd>
            </>
          )}
          {o.ctwaClid && (
            <>
              <dt className="text-muted">ctwa_clid</dt>
              <dd className="truncate text-right font-mono" title={o.ctwaClid}>
                {o.ctwaClid}
              </dd>
            </>
          )}
          {o.firstTouchAt && (
            <>
              <dt className="text-muted">{t("firstTouch")}</dt>
              <dd className="text-right">{dateTime(o.firstTouchAt, locale)}</dd>
            </>
          )}
        </dl>
      )}
    </div>
  );
}

function WindowBox({ label, sub, open, left, since, pending }: { label: string; sub: string; open: boolean; left: string | null; since: string | null; pending?: boolean }) {
  const t = useTranslations("eco.windows");
  return (
    <div className={cn("rounded-xl border p-3", open ? "border-emerald-500/40 bg-emerald-500/10" : "border-line")}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{label}</span>
        <Pill tone={open ? "green" : pending ? "yellow" : "gray"}>{open ? t("open") : pending ? t("pending") : t("closed")}</Pill>
      </div>
      <div className="text-[10px] text-muted">{sub}</div>
      <div className={cn("mt-2 font-mono text-lg leading-none tabular-nums", open ? "text-emerald-300" : "text-muted")}>{left ?? "—"}</div>
      {open && <div className="mt-1 text-[10px] text-muted">{t("leftLabel")}</div>}
      {since && <div className="mt-1 text-[10px] text-muted">{t("since", { at: since })}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Carteira (modo revenda): so aparece se a API tiver a carteira ligada
// ---------------------------------------------------------------------------
/** Descobre se a aba Carteira deve existir: carteira propria ligada ou dono vendedor da instancia. */
export function useWalletAccess() {
  const { user, license } = useApp();
  const own = useQuery({ queryKey: ["wallet"], queryFn: () => costApi.wallet(), retry: false, staleTime: 60_000 });
  const vendorQ = useQuery({ queryKey: ["vendor-trials"], queryFn: () => ds.vendorTrials(), enabled: user.role === "owner" && !!license && license.hosted === true, retry: false, staleTime: 5 * 60_000 });
  const vendor = vendorQ.isSuccess;
  return { show: !!own.data?.enabled || vendor, own: own.data ?? null, vendor, trials: vendorQ.data ?? [] };
}

export function WalletSection({ vendor, trials }: { vendor: boolean; trials: { tenantId: string; company: string }[] }) {
  const t = useTranslations("wallet");
  const { user } = useApp();
  const own = useQuery({ queryKey: ["wallet"], queryFn: () => costApi.wallet(), retry: false });
  const showOwn = !!own.data?.enabled;
  return (
    <div className="space-y-6">
      <p className="max-w-2xl text-sm text-muted">{vendor && !showOwn ? t("introVendor") : t("intro")}</p>
      {showOwn && <MyWallet wallet={own.data!} isOwner={user.role === "owner"} />}
      {vendor && <VendorClients trials={trials} />}
    </div>
  );
}

function LedgerTable({ items }: { items: { id: string; kind: string; amountUsd: number; balanceAfterUsd: number; category: string | null; country: string | null; costClass: string | null; note: string | null; by: string | null; at: string }[] }) {
  const t = useTranslations("wallet");
  const { locale } = useApp();
  const known = ["topup", "debit", "refund", "adjust"];
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
            <th className="px-5 py-3 font-medium">{t("ledger.when")}</th>
            <th className="px-2 py-3 font-medium">{t("ledger.kind")}</th>
            <th className="px-2 py-3 font-medium">{t("ledger.detail")}</th>
            <th className="px-2 py-3 text-right font-medium">{t("ledger.amount")}</th>
            <th className="px-5 py-3 text-right font-medium">{t("ledger.balance")}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((l) => (
            <tr key={l.id} className="border-b border-line/40">
              <td className="whitespace-nowrap px-5 py-2.5 text-xs text-muted">{dateTime(l.at, locale)}</td>
              <td className="px-2 py-2.5">
                <Pill tone={l.kind === "topup" || l.kind === "refund" ? "green" : l.kind === "debit" ? "orange" : "blue"}>{known.includes(l.kind) ? t(`ledger.kinds.${l.kind}`) : l.kind}</Pill>
              </td>
              <td className="px-2 py-2.5 text-xs text-muted">{[l.category, l.country, l.costClass, l.note, l.by].filter(Boolean).join(" · ") || "—"}</td>
              <td className={cn("px-2 py-2.5 text-right tabular-nums", l.amountUsd >= 0 ? "text-up" : "text-down")}>
                {l.amountUsd >= 0 ? "+" : ""}
                {usd(l.amountUsd, 4)}
              </td>
              <td className="px-5 py-2.5 text-right tabular-nums">{usd(l.balanceAfterUsd, 4)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {items.length === 0 && <div className="px-4 py-8 text-center text-sm text-muted">{t("ledger.empty")}</div>}
    </div>
  );
}

function LowBalance({ w }: { w: Wallet }) {
  const t = useTranslations("wallet");
  if (!w.low) return null;
  return (
    <div className="flex items-start gap-2 rounded-xl border border-red-500/50 bg-red-500/15 px-3 py-2 text-sm font-semibold text-red-100" role="alert">
      <AlertTriangle size={15} className="mt-0.5 shrink-0" />
      {w.balanceUsd <= 0 ? t("empty") : t("low", { b: usd(w.balanceUsd), l: usd(w.lowBalanceUsd) })}
    </div>
  );
}

function MyWallet({ wallet, isOwner }: { wallet: Wallet; isOwner: boolean }) {
  const t = useTranslations("wallet");
  const qc = useQueryClient();
  const led = useQuery({ queryKey: ["wallet-ledger"], queryFn: () => costApi.ledger(50), retry: false });
  const [modal, setModal] = useState<"topup" | "config" | null>(null);
  const done = () => {
    qc.invalidateQueries({ queryKey: ["wallet"] });
    qc.invalidateQueries({ queryKey: ["wallet-ledger"] });
    setModal(null);
  };
  return (
    <section className="space-y-4">
      <LowBalance w={wallet} />
      <div className="flex flex-wrap items-stretch gap-3">
        <Stat className="min-w-[220px] flex-1" label={t("balance")} value={<span className={wallet.low ? "text-down" : undefined}>{usd(wallet.balanceUsd)}</span>} sub={t("lowAt", { l: usd(wallet.lowBalanceUsd) })} accent={!wallet.low} />
        <Stat className="min-w-[220px] flex-1" label={t("price")} value={`x${wallet.pricing.multiplier}`} sub={t("priceSub")} />
        {isOwner && (
          <div className="flex flex-col justify-center gap-2">
            <button className="btn-primary" onClick={() => setModal("topup")}>
              <Plus size={14} /> {t("topup")}
            </button>
            <button className="btn-ghost" onClick={() => setModal("config")}>
              <Settings2 size={14} /> {t("config")}
            </button>
          </div>
        )}
      </div>
      <h3 className="font-display text-2xl leading-none">{t("ledger.title")}</h3>
      {led.isLoading ? <Skeleton className="h-32" /> : led.error ? <QueryError error={led.error} /> : <LedgerTable items={led.data ?? []} />}
      {modal === "topup" && <TopupModal onClose={() => setModal(null)} onDone={done} run={(a, n) => costApi.topup(a, n)} />}
      {modal === "config" && <ConfigModal wallet={wallet} onClose={() => setModal(null)} onDone={done} run={(b) => costApi.configure(b)} />}
    </section>
  );
}

function TopupModal({ onClose, onDone, run, title }: { onClose: () => void; onDone: () => void; run: (amount: number, note?: string) => Promise<unknown>; title?: string }) {
  const t = useTranslations("wallet.topupModal");
  const tc = useTranslations("common");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    const n = Number(amount.replace(",", "."));
    if (!(n > 0) || n > 1_000_000) return setError(t("errors.amount"));
    setError(null);
    setBusy(true);
    try {
      await run(n, note.trim() || undefined);
      onDone();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={title ?? t("title")}>
      <div className="space-y-3">
        <Field label={t("amount")}>
          <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="50.00" autoFocus />
        </Field>
        <Field label={t("note")}>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </Field>
        <ErrorBox msg={error} />
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button className="btn-primary" onClick={go} disabled={busy}>
            {busy ? "…" : t("confirm")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function ConfigModal({ wallet, onClose, onDone, run, title }: { wallet: Wallet; onClose: () => void; onDone: () => void; run: (b: { enabled: boolean; multiplier: number; lowBalanceUsd: number }) => Promise<unknown>; title?: string }) {
  const t = useTranslations("wallet.configModal");
  const tc = useTranslations("common");
  const [enabled, setEnabled] = useState(wallet.enabled);
  const [multiplier, setMultiplier] = useState(String(wallet.pricing.multiplier));
  const [low, setLow] = useState(String(wallet.lowBalanceUsd));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    const m = Number(multiplier.replace(",", "."));
    const l = Number(low.replace(",", "."));
    if (!(m >= 0 && m <= 100)) return setError(t("errors.multiplier"));
    if (!(l >= 0)) return setError(t("errors.low"));
    setError(null);
    setBusy(true);
    try {
      await run({ enabled, multiplier: m, lowBalanceUsd: l });
      onDone();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={title ?? t("title")}>
      <div className="space-y-3">
        <Toggle checked={enabled} onChange={setEnabled} label={t("enabled")} />
        <Field label={t("multiplier")} hint={t("multiplierHint")}>
          <input className="input" inputMode="decimal" value={multiplier} onChange={(e) => setMultiplier(e.target.value)} />
        </Field>
        <Field label={t("low")} hint={t("lowHint")}>
          <input className="input" inputMode="decimal" value={low} onChange={(e) => setLow(e.target.value)} />
        </Field>
        <p className="text-[11px] text-muted">{t("fixedNote")}</p>
        <ErrorBox msg={error} />
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button className="btn-primary" onClick={go} disabled={busy}>
            {busy ? "…" : tc("save")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function VendorClients({ trials }: { trials: { tenantId: string; company: string }[] }) {
  const t = useTranslations("wallet.vendor");
  return (
    <section className="space-y-3">
      <h3 className="font-display text-2xl leading-none">{t("title")}</h3>
      <p className="text-xs text-muted">{t("hint")}</p>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="px-5 py-3 font-medium">{t("client")}</th>
              <th className="px-2 py-3 font-medium">{t("status")}</th>
              <th className="px-2 py-3 text-right font-medium">{t("balance")}</th>
              <th className="px-2 py-3 text-right font-medium">{t("price")}</th>
              <th className="px-5 py-3 text-right font-medium">{t("actions")}</th>
            </tr>
          </thead>
          <tbody>
            {trials.map((c) => (
              <VendorRow key={c.tenantId} tenantId={c.tenantId} company={c.company} />
            ))}
          </tbody>
        </table>
        {trials.length === 0 && <div className="px-4 py-8 text-center text-sm text-muted">{t("empty")}</div>}
      </div>
    </section>
  );
}

function VendorRow({ tenantId, company }: { tenantId: string; company: string }) {
  const t = useTranslations("wallet.vendor");
  const tw = useTranslations("wallet");
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["vendor-wallet", tenantId], queryFn: () => costApi.vendorWallet(tenantId), retry: false });
  const [modal, setModal] = useState<"topup" | "config" | "ledger" | null>(null);
  const w = q.data;
  const done = () => {
    qc.invalidateQueries({ queryKey: ["vendor-wallet", tenantId] });
    setModal(null);
  };
  return (
    <tr className="border-b border-line/40">
      <td className="px-5 py-3 font-medium">{company}</td>
      <td className="px-2 py-3">
        {q.isLoading ? "…" : !w ? <Pill tone="gray">—</Pill> : w.low && w.enabled ? <Pill tone="red">{t("lowTag")}</Pill> : <Pill tone={w.enabled ? "green" : "gray"}>{w.enabled ? t("on") : t("off")}</Pill>}
      </td>
      <td className={cn("px-2 py-3 text-right tabular-nums", w?.low && w.enabled && "font-semibold text-down")}>{w ? usd(w.balanceUsd) : "—"}</td>
      <td className="px-2 py-3 text-right tabular-nums">{w ? `x${w.pricing.multiplier}` : "—"}</td>
      <td className="px-5 py-3 text-right">
        <div className="flex justify-end gap-1.5">
          <button className="btn-primary px-2.5 py-1 text-xs" disabled={!w} onClick={() => setModal("topup")}>
            <Plus size={12} /> {t("topup")}
          </button>
          <button className="btn-ghost px-2.5 py-1 text-xs" disabled={!w} onClick={() => setModal("config")}>
            <Settings2 size={12} /> {t("price")}
          </button>
          <button className="btn-ghost px-2.5 py-1 text-xs" disabled={!w} onClick={() => setModal("ledger")}>
            <WalletIcon size={12} /> {t("ledger")}
          </button>
        </div>
        {modal === "topup" && <TopupModal title={t("topupTitle", { c: company })} onClose={() => setModal(null)} onDone={done} run={(a, n) => costApi.vendorTopup(tenantId, a, n)} />}
        {modal === "config" && w && <ConfigModal title={t("configTitle", { c: company })} wallet={w} onClose={() => setModal(null)} onDone={done} run={(b) => costApi.vendorConfigure(tenantId, b)} />}
        {modal === "ledger" && w && (
          <Modal open onClose={() => setModal(null)} title={`${tw("ledger.title")} · ${company}`} wide>
            <LedgerTable items={w.ledger} />
          </Modal>
        )}
      </td>
    </tr>
  );
}
