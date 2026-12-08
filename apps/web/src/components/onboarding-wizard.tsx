"use client";
import { AiAnalysisCard } from "@/components/ai-analyses";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, ArrowRight, BookOpen, Check, CircleDot, FileKey2, KeyRound, Loader2, Wand2 } from "lucide-react";
import type { Locale } from "@crm/shared/browser";
import type { ApiKeyCreated } from "@crm/shared/browser";
import { aiAgentsApi, aiApi, ds, onboardingApi, ONBOARDING_FLOW, USE_MOCKS, type CustomAgent, type OnboardingState, type OnboardingStepId, type OnboardingUpdate } from "@/lib/data";
import { LOCALE_OPTIONS } from "@/i18n/config";
import { useApp } from "./providers";
import { CopyButton, Modal } from "./ui";
import { Field } from "./p2";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/cn";

const STEPS: OnboardingStepId[] = [...ONBOARDING_FLOW, "done"];
const OPTIONAL = new Set<OnboardingStepId>(["license", "aiAgents", "whatsapp", "channels", "team"]);
const CURRENCIES = ["USD", "BRL", "INR", "PHP", "MXN", "EUR", "USDT", "IDR", "VND", "THB", "MYR", "NGN", "KES", "ARS", "CLP", "COP", "PEN", "BDT", "PKR", "CNY"];
const COUNTRIES = ["BR", "PH", "IN", "MX", "ID", "VN", "TH", "MY", "CN", "NG", "KE", "AR", "CO", "PE", "CL", "BD", "PK", "US", "PT"];
const SEEN_KEY = "crm_onboarding_seen";

const Ctl = createContext<{ open: () => void; state: OnboardingState | undefined; show: boolean }>({ open: () => undefined, state: undefined, show: false });
/** Permite reabrir o assistente de qualquer pagina (ex.: pagina Tutoriais). */
export const useOnboardingControl = () => useContext(Ctl);

/** Janela do assistente + estado. So para dono/admin; abre sozinha uma vez por sessao enquanto nao for concluido. */
export function OnboardingHost({ children }: { children: ReactNode }) {
  const { user } = useApp();
  const eligible = (user.role === "owner" || user.role === "admin") && !USE_MOCKS;
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ["onboarding"], queryFn: onboardingApi.get, enabled: eligible, retry: false, staleTime: 15_000 });
  const state = q.data;
  const autoOpened = useRef(false);

  // Abre sozinho uma vez por sessao do navegador enquanto nao concluido (depois fica so a faixa).
  useEffect(() => {
    if (!state || state.completed || autoOpened.current || user.role !== "owner") return;
    autoOpened.current = true;
    try {
      if (sessionStorage.getItem(SEEN_KEY)) return;
      sessionStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* ignore */
    }
    setOpen(true);
  }, [state, user.role]);

  const openNow = useCallback(() => setOpen(true), []);
  const show = !!(eligible && state && !state.completed);
  return (
    <Ctl.Provider value={{ open: openNow, state, show }}>
      {children}
      {eligible && state && open && <Wizard key="wizard" onClose={() => setOpen(false)} />}
    </Ctl.Provider>
  );
}

function AiAgentsStep({ brandId, onDone }: { brandId: string; onDone: () => void }) {
  const t = useTranslations("onboarding.aiAgents");
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ["ai-settings"], queryFn: aiApi.settings, retry: false });
  const agents = useQuery({ queryKey: ["ai-agents"], queryFn: aiAgentsApi.list, retry: false, enabled: !!brandId });
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [testResult, setTestResult] = useState<{ text: { ok: boolean }; image?: { ok: boolean } } | null>(null);
  const [busy, setBusy] = useState(false);
  const [activated, setActivated] = useState(false);

  async function activate() {
    const current = settings.data;
    if (!current || !brandId) return;
    setBusy(true);
    setError("");
    try {
      if (!current.hasKey && !key.trim()) throw new Error(t("keyRequired"));
      if (key.trim()) {
        const provider = current.vendorBaseUrl ? "openai_compat" : current.provider;
        const model = current.provider === provider && current.baseUrl === (current.vendorBaseUrl || current.baseUrl)
          ? current.model || current.suggestions[provider][0]!
          : current.suggestions[provider][0]!;
        await aiApi.putSettings({
          enabled: true, provider, model,
          baseUrl: current.vendorBaseUrl || current.baseUrl || current.defaults.baseUrl || null,
          apiKey: key.trim(), monthlyCapUsd: current.monthlyCapUsd, autonomy: "aprovar", pilotDailyCap: current.pilotDailyCap,
          priceInPerMtok: current.priceInPerMtok, priceOutPerMtok: current.priceOutPerMtok,
        });
        setKey("");
        await qc.invalidateQueries({ queryKey: ["ai-settings"] });
      }
      const result = await aiApi.test() as unknown as {
        ok?: boolean;
        text?: { ok: boolean };
        image?: { ok: boolean };
      };
      const textOk = result.text?.ok ?? result.ok ?? false;
      const imageOk = result.image?.ok ?? false;
      setTestResult({ text: { ok: textOk }, ...(result.image ? { image: { ok: imageOk } } : {}) });
      if (!textOk) throw new Error(t("textTestFailed"));
      await aiAgentsApi.factory(brandId);
      await qc.invalidateQueries({ queryKey: ["ai-agents"] });
      await agents.refetch();
      setActivated(true);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const houseAgents = (agents.data ?? []).filter((agent: CustomAgent) => agent.brandIds.includes(brandId));
  const cfg = settings.data;
  const outputPrice = cfg?.priceOutPerMtok ?? cfg?.defaults.price.out ?? 0;
  if (settings.isLoading) return <p className="text-sm text-muted">{t("loading")}</p>;
  if (settings.error || !cfg) return <p role="alert" className="text-sm text-red-300">{t("settingsUnavailable")} <Link className="underline" href="/settings/ai">{t("openSettings")}</Link></p>;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t("text", { vendor: cfg.vendorBaseUrl ? t("vendorMode") : t("byokMode") })}</p>
      {!cfg.hasKey && <Field label={t("key")} hint={cfg.vendorBaseUrl ? t("vendorKeyHint") : t("byokKeyHint")}>
        <input className="input" type="password" autoComplete="new-password" value={key} onChange={(event) => setKey(event.target.value)} />
      </Field>}
      {cfg.hasKey && <p className="text-sm">{t("keySaved")}</p>}
      <button className="btn-primary" disabled={busy || !brandId || !cfg.hasKey && !key.trim()} onClick={() => void activate()}>
        {busy ? t("working") : t("activate")}
      </button>
      {testResult && <p role="status" className="text-sm">{t("textTest")}: {testResult.text.ok ? t("passed") : t("failed")}{testResult.image && <> · {t("imageTest")}: {testResult.image.ok ? t("passed") : t("failed")}{!testResult.image.ok && <span className="text-muted"> · {t("imageOptional")}</span>}</>}</p>}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {activated && <p className="text-sm text-up">{t("created")}</p>}
      {houseAgents.length > 0 && <section className="rounded-xl border border-line p-3">
        <h5 className="mb-2 text-sm font-semibold">{t("dailyEstimate")}</h5>
        <ul className="space-y-1 text-xs text-muted">{houseAgents.map((agent) => <li key={agent.id} className="flex justify-between gap-3"><span>{agent.name} · {agent.dailyTokens.toLocaleString()}</span><span>{t("costEstimate", { amount: (agent.dailyTokens * outputPrice / 1_000_000).toFixed(4) })}</span></li>)}</ul>
        <p className="mt-2 text-[11px] text-muted">{t("estimateNote", { price: outputPrice })}</p>
      </section>}
    </div>
  );
}

/** Faixa no topo enquanto a primeira configuracao nao termina (retoma de onde parou). */
export function OnboardingBanner() {
  const t = useTranslations("onboarding");
  const { open, state, show } = useContext(Ctl);
  if (!show || !state) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-accent/30 bg-accent/10 px-4 py-2.5 text-sm md:px-6">
      <Wand2 size={16} className="shrink-0 text-accent" />
      <div className="min-w-0 flex-1">
        <span className="font-semibold">{t("bannerTitle", { done: state.progress.done, total: state.progress.total })}</span>
        <span className="ml-2 hidden text-muted sm:inline">{t("bannerText")}</span>
      </div>
      <button className="btn-primary py-1.5" onClick={open}>
        {t("resume")}
      </button>
    </div>
  );
}

function Wizard({ onClose }: { onClose: () => void }) {
  const t = useTranslations("onboarding");
  const { locale, setLocale, brands, brandId, setBrandId, license, baseCurrency } = useApp();
  const qc = useQueryClient();
  const idxRef = useRef(0);
  const q = useQuery<OnboardingState>({
    queryKey: ["onboarding"],
    queryFn: onboardingApi.get,
    // Passo "testar conexao": consulta a cada 3 s ate o primeiro evento chegar.
    refetchInterval: (query) => (STEPS[idxRef.current] === "connection" && !query.state.data?.facts.eventsReceived ? 3000 : false),
  });
  const state = q.data!;
  const [idx, setIdx] = useState<number>(() => Math.max(0, STEPS.indexOf(state.current)));
  idxRef.current = idx;
  const step = STEPS[idx]!;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [aiAgentsActivated, setAiAgentsActivated] = useState(false);

  async function save(body: OnboardingUpdate) {
    const next = await onboardingApi.put(body);
    qc.setQueryData(["onboarding"], next);
    return next;
  }
  function go(to: number) {
    const i = Math.min(Math.max(to, 0), STEPS.length - 1);
    setErr(null);
    setIdx(i);
    onboardingApi.put({ current: STEPS[i] }).then((n) => qc.setQueryData(["onboarding"], n)).catch(() => undefined);
  }
  /** Marca a etapa atual (feita/pulada) e avanca. */
  async function finishStep(mark: "done" | "skipped" | null, extra: OnboardingUpdate = {}) {
    setBusy(true);
    setErr(null);
    try {
      const to = Math.min(idx + 1, STEPS.length - 1);
      await save({ ...extra, steps: { ...(mark ? { [step]: mark } : {}), ...(extra.steps ?? {}) }, current: STEPS[to] });
      setIdx(to);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const stepState = (s: OnboardingStepId) => state.steps[s] ?? null;

  return (
    <Modal open onClose={onClose} wide title={<span className="flex items-center gap-2"><Wand2 size={20} className="text-accent" /> {t("title")}</span>}>
      <div className="mb-4">
        <div className="mb-2 flex items-center justify-between text-xs text-muted">
          <span>{t("stepOf", { n: idx + 1, total: STEPS.length })}</span>
          <span>{t(`steps.${step}`)}{OPTIONAL.has(step) && <em className="ml-1">({t("optional")})</em>}</span>
        </div>
        <div className="flex gap-1" role="list">
          {STEPS.map((s, i) => (
            <button key={s} role="listitem" title={t(`steps.${s}`)} aria-label={t(`steps.${s}`)} onClick={() => go(i)} className={cn("h-1.5 flex-1 rounded-full transition", i === idx ? "bg-accent" : stepState(s) === "done" ? "bg-emerald-400/80" : stepState(s) === "skipped" ? "bg-white/30" : "bg-white/10 hover:bg-white/20")} />
          ))}
        </div>
      </div>

      <h4 className="font-display text-3xl leading-none">{t(`steps.${step}`)}</h4>
      <div className="mt-3 space-y-4">
        {step === "language" && <LanguageStep locale={locale} onPick={(l) => setLocale(l)} />}
        {step === "company" && <CompanyStep state={state} baseCurrency={baseCurrency} busy={busy} onSave={(c) => finishStep("done", { company: c })} />}
        {step === "brand" && <BrandStep brands={brands} hasBrand={state.facts.brands > 0} currency={state.company.baseCurrency} onCreated={async (id) => { await qc.invalidateQueries({ queryKey: ["brands"] }); setBrandId(id); await qc.invalidateQueries({ queryKey: ["onboarding"] }); }} />}
        {step === "license" && <LicenseStep />}
        {step === "apikey" && <ApiKeyStep brandId={brandId || brands[0]?.id || ""} hasKey={state.facts.apiKeys > 0} onCreated={() => qc.invalidateQueries({ queryKey: ["onboarding"] })} />}
        {step === "connection" && <ConnectionStep state={state} />}
        {step === "aiAgents" && <AiAgentsStep brandId={brandId || brands[0]?.id || ""} onDone={() => setAiAgentsActivated(true)} />}
        {step === "whatsapp" && <OptionalStep text={t("whatsapp.text")} href="/whatsapp" onClose={onClose} />}
        {step === "channels" && <OptionalStep text={t("channels.text")} href="/channels" onClose={onClose} />}
        {step === "team" && <OptionalStep text={t("team.text")} href="/users" onClose={onClose} />}
        {step === "done" && <DoneStep state={state} licensePlan={license?.plan ?? null} />}
        {err && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</p>}
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <button className="btn-ghost" onClick={() => go(idx - 1)} disabled={idx === 0 || busy}>
          <ArrowLeft size={15} /> {t("back")}
        </button>
        <button className="btn-ghost" onClick={onClose}>{t("later")}</button>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {OPTIONAL.has(step) && !stepState(step) && (
            <button className="btn-ghost" disabled={busy} onClick={() => finishStep("skipped")}>
              {t("skip")}
            </button>
          )}
          {step === "language" && <button className="btn-primary" disabled={busy} onClick={() => finishStep("done")}>{t("next")} <ArrowRight size={15} /></button>}
          {step === "brand" && (
            <button className="btn-primary" disabled={busy || state.facts.brands === 0} onClick={() => finishStep("done")}>{t("next")} <ArrowRight size={15} /></button>
          )}
          {step === "license" && (
            <button className="btn-primary" disabled={busy} onClick={() => finishStep(license?.plan === "licensed" ? "done" : "skipped")}>
              {license?.plan === "licensed" ? t("next") : t("license.demo")} <ArrowRight size={15} />
            </button>
          )}
          {step === "apikey" && (
            <button className="btn-primary" disabled={busy || state.facts.apiKeys === 0} onClick={() => finishStep("done")}>{t("next")} <ArrowRight size={15} /></button>
          )}
          {step === "connection" && (
            state.facts.eventsReceived > 0 ? (
              <button className="btn-primary" disabled={busy} onClick={() => finishStep("done")}>{t("next")} <ArrowRight size={15} /></button>
            ) : (
              <button className="btn-ghost" onClick={() => go(idx + 1)}>{t("skipWait")}</button>
            )
          )}
          {step === "aiAgents" && aiAgentsActivated && <button className="btn-primary" disabled={busy} onClick={() => finishStep("done")}>{t("next")} <ArrowRight size={15} /></button>}
          {(step === "whatsapp" || step === "channels" || step === "team") && (
            <button className="btn-primary" disabled={busy} onClick={() => finishStep("done")}>{t("alreadyDone")} <ArrowRight size={15} /></button>
          )}
          {step === "done" && (
            <button
              className="btn-primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await save({ complete: true });
                  onClose();
                } catch (e) {
                  setErr(e instanceof Error ? e.message : String(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Check size={15} /> {t("finish")}
            </button>
          )}
        </div>
      </div>
      {brands[0] && <AiAnalysisCard key={step} kind="setup_assistance" brandId={brandId || brands[0].id}
        initialTopic={step === "connection" || step === "apikey" ? "connection" : step === "whatsapp" || step === "channels" ? "channels" : "install"} />}
    </Modal>
  );
}

function LanguageStep({ locale, onPick }: { locale: Locale; onPick: (l: Locale) => void }) {
  const t = useTranslations("onboarding");
  return (
    <>
      <p className="text-sm text-muted">{t("language.text")}</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {LOCALE_OPTIONS.map((o) => (
          <button key={o.value} onClick={() => onPick(o.value)} aria-pressed={locale === o.value} className={cn("rounded-2xl border px-4 py-4 text-left transition", locale === o.value ? "border-accent bg-accent/10" : "border-line hover:border-[#3a3a44]")}>
            <div className="text-lg font-semibold">{o.label}</div>
            <div className="text-xs text-muted">{o.value}</div>
          </button>
        ))}
      </div>
    </>
  );
}

function CompanyStep({ state, baseCurrency, busy, onSave }: { state: { company: { name: string; baseCurrency: string } }; baseCurrency: string; busy: boolean; onSave: (c: { name: string; baseCurrency: string }) => void }) {
  const t = useTranslations("onboarding");
  const [name, setName] = useState(state.company.name);
  const [cur, setCur] = useState(state.company.baseCurrency || baseCurrency || "USD");
  return (
    <>
      <p className="text-sm text-muted">{t("company.text")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label">{t("company.name")}</label>
          <input className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label">{t("company.currency")}</label>
          <select className="input" value={cur} onChange={(e) => setCur(e.target.value)}>
            {[...new Set([cur, ...CURRENCIES])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <p className="mt-1 text-[11px] text-muted">{t("company.currencyHint")}</p>
        </div>
      </div>
      <button className="btn-primary" disabled={busy || !name.trim()} onClick={() => onSave({ name: name.trim(), baseCurrency: cur })}>
        {t("company.save")} <ArrowRight size={15} />
      </button>
    </>
  );
}

function BrandStep({ brands, hasBrand, currency, onCreated }: { brands: { id: string; name: string }[]; hasBrand: boolean; currency: string; onCreated: (id: string) => Promise<void> }) {
  const t = useTranslations("onboarding");
  const { locale } = useApp();
  const [name, setName] = useState("");
  const [country, setCountry] = useState(locale === "zh-CN" ? "PH" : locale === "en" ? "PH" : locale === "es" ? "MX" : "BR");
  const [cur, setCur] = useState(currency);
  const tz0 = useMemo(() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return "UTC"; } }, []);
  const [tz, setTz] = useState(tz0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const zones = useMemo(() => {
    try { return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone"); } catch { return ["UTC", "America/Sao_Paulo", "Asia/Manila", "Asia/Kolkata", "America/New_York"]; }
  }, []);
  const names = useMemo(() => { try { return new Intl.DisplayNames([locale], { type: "region" }); } catch { return null; } }, [locale]);
  if (hasBrand) {
    return (
      <p className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">
        <Check size={16} className="mt-0.5 shrink-0" /> {t("brand.exists", { name: brands[0]?.name ?? "" })}
      </p>
    );
  }
  async function create() {
    setBusy(true);
    setErr(null);
    try {
      const b = await ds.createBrand({ name: name.trim(), settings: { currency: cur, timezone: tz, countries: [country], operationCountry: country, defaultLocale: locale } });
      await onCreated(b.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p className="text-sm text-muted">{t("brand.text")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="label">{t("brand.name")}</label>
          <input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label">{t("brand.country")}</label>
          <select className="input" value={country} onChange={(e) => setCountry(e.target.value)}>
            {COUNTRIES.map((c) => (
              <option key={c} value={c}>{names?.of(c) ?? c} ({c})</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">{t("brand.currency")}</label>
          <select className="input" value={cur} onChange={(e) => setCur(e.target.value)}>
            {[...new Set([cur, ...CURRENCIES])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="label">{t("brand.timezone")}</label>
          <select className="input" value={tz} onChange={(e) => setTz(e.target.value)}>
            {[...new Set([tz, ...zones])].map((z) => (
              <option key={z}>{z}</option>
            ))}
          </select>
        </div>
      </div>
      {err && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</p>}
      <button className="btn-primary" disabled={busy || !name.trim()} onClick={create}>
        {busy ? <Loader2 size={15} className="animate-spin" /> : null} {t("brand.create")}
      </button>
    </>
  );
}

function LicenseStep() {
  const t = useTranslations("onboarding");
  const tl = useTranslations("license");
  const { license } = useApp();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function onFile(f: File | undefined) {
    if (!f) return;
    if (f.size > 64 * 1024) return setMsg({ ok: false, text: tl("tooBig") });
    setBusy(true);
    setMsg(null);
    try {
      await ds.uploadLicense(await f.text());
      await qc.invalidateQueries({ queryKey: ["license"] });
      setMsg({ ok: true, text: tl("uploaded") });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }
  return (
    <>
      <p className="text-sm text-muted">{t("license.text")}</p>
      {license && <p className="text-sm">{t("license.current", { plan: tl(`planName.${license.plan}`) })}</p>}
      {license?.installationId && (
        <div className="rounded-xl border border-line p-3">
          <div className="mb-1 text-[11px] uppercase tracking-wide text-muted">{tl("installationId")}</div>
          <div className="flex items-center gap-2">
            <code className="flex-1 truncate font-mono text-xs">{license.installationId}</code>
            <CopyButton text={license.installationId} />
          </div>
          <p className="mt-1 text-[11px] text-muted">{tl("installationHint")}</p>
        </div>
      )}
      <input ref={fileRef} type="file" accept=".lic,.json,.txt,application/json,text/plain" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
      <button className="btn-ghost" onClick={() => fileRef.current?.click()} disabled={busy}>
        <FileKey2 size={16} /> {busy ? "…" : tl("chooseFile")}
      </button>
      <p className="text-xs text-muted">{t("license.demoHint")}</p>
      {msg && <p className={cn("rounded-lg border px-3 py-2 text-sm", msg.ok ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" : "border-red-500/30 bg-red-500/10 text-red-300")}>{msg.text}</p>}
    </>
  );
}

function ApiKeyStep({ brandId, hasKey, onCreated }: { brandId: string; hasKey: boolean; onCreated: () => void }) {
  const t = useTranslations("onboarding");
  const ti = useTranslations("integrations");
  const { locale } = useApp();
  const [key, setKey] = useState<ApiKeyCreated | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function create() {
    setBusy(true);
    setErr(null);
    try {
      setKey(await ds.createApiKey(brandId, { name: ti("defaultKeyName") }));
      onCreated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const row = (label: string, value: string) => (
    <div className="rounded-xl border border-line p-3">
      <div className="mb-1 text-[11px] uppercase tracking-wide text-muted">{label}</div>
      <div className="flex items-center gap-2">
        <code className="flex-1 break-all font-mono text-xs">{value}</code>
        <CopyButton text={value} />
      </div>
    </div>
  );
  return (
    <>
      <p className="text-sm text-muted">{t("apikey.text")}</p>
      {!key && (
        <>
          {hasKey && <p className="text-sm text-emerald-300">{t("apikey.hasKey")}</p>}
          <button className="btn-primary" disabled={busy || !brandId} onClick={create}>
            <KeyRound size={15} /> {hasKey ? t("apikey.another") : t("apikey.generate")}
          </button>
          {!brandId && <p className="text-xs text-muted">{t("apikey.needBrand")}</p>}
        </>
      )}
      {key && (
        <div className="space-y-2">
          {row(ti("publicKey"), key.publicKey)}
          {row(ti("secret"), key.secret)}
          {row(ti("webhookUrl"), key.webhookUrl)}
          <p className="flex items-start gap-2 text-xs text-yellow-200">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {ti("secretOnce")}
          </p>
        </div>
      )}
      {err && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</p>}
      <div className="flex flex-wrap gap-2 text-sm">
        <a className="btn-ghost" href={`/docs/event-contract.${locale}.md`} target="_blank" rel="noopener noreferrer">
          <BookOpen size={15} /> {t("apikey.contract")}
        </a>
      </div>
    </>
  );
}

function ConnectionStep({ state }: { state: { facts: { eventsReceived: number; eventsRejected: number; firstEventAt: string | null; lastEventAt: string | null } } }) {
  const t = useTranslations("onboarding");
  const { locale } = useApp();
  const got = state.facts.eventsReceived > 0;
  return (
    <>
      <p className="text-sm text-muted">{t("connection.text")}</p>
      <div className={cn("flex items-center gap-3 rounded-2xl border px-4 py-4", got ? "border-emerald-500/40 bg-emerald-500/10" : "border-line bg-panel2/40")}>
        <span className="relative flex h-3 w-3 shrink-0">
          {!got && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-yellow-400 opacity-75" />}
          <span className={cn("relative inline-flex h-3 w-3 rounded-full", got ? "bg-emerald-400" : "bg-yellow-400")} />
        </span>
        <div className="min-w-0">
          <div className="font-semibold">{got ? t("connection.received") : t("connection.waiting")}</div>
          <div className="text-xs text-muted">
            {got ? t("connection.count", { n: state.facts.eventsReceived }) + (state.facts.lastEventAt ? ` · ${t("connection.last", { date: dateTime(state.facts.lastEventAt, locale) })}` : "") : t("connection.live")}
          </div>
        </div>
      </div>
      {state.facts.eventsRejected > 0 && (
        <p className="flex items-start gap-2 rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-xs text-yellow-100">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {t("connection.rejected", { n: state.facts.eventsRejected })}
        </p>
      )}
      {!got && <p className="text-xs text-muted">{t("connection.hint")}</p>}
    </>
  );
}

function OptionalStep({ text, href, onClose }: { text: string; href: string; onClose: () => void }) {
  const t = useTranslations("onboarding");
  return (
    <>
      <p className="text-sm text-muted">{text}</p>
      <Link href={href} onClick={onClose} className="btn-ghost inline-flex">
        <CircleDot size={15} /> {t("openNow")}
      </Link>
    </>
  );
}

function DoneStep({ state, licensePlan }: { state: { steps: Partial<Record<OnboardingStepId, "done" | "skipped">> }; licensePlan: string | null }) {
  const t = useTranslations("onboarding");
  return (
    <>
      <p className="text-sm text-muted">{t("done.text")}</p>
      <ul className="grid gap-1.5 sm:grid-cols-2">
        {ONBOARDING_FLOW.map((s) => {
          const v = state.steps[s];
          return (
            <li key={s} className="flex items-center gap-2 rounded-xl border border-line px-3 py-2 text-sm">
              {v === "done" ? <Check size={14} className="text-emerald-400" /> : <CircleDot size={14} className={v === "skipped" ? "text-muted" : "text-yellow-300"} />}
              <span className="flex-1">{t(`steps.${s}`)}</span>
              <span className="text-[10px] uppercase tracking-wide text-muted">{t(`status.${v ?? "pending"}`)}</span>
            </li>
          );
        })}
      </ul>
      {licensePlan && licensePlan !== "licensed" && <p className="text-xs text-muted">{t("done.demoNote")}</p>}
      <Link href="/tutorials" className="btn-ghost inline-flex">
        <BookOpen size={15} /> {t("done.tutorials")}
      </Link>
    </>
  );
}
