"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations, useLocale } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Database, MailCheck, Plug, Server, ShieldCheck, Sparkles } from "lucide-react";
import type { Locale } from "@crm/shared/browser";
import { ds, ApiRequestError, type SignupInput, type SignupVerified } from "@/lib/data";
import { CopyButton } from "@/components/ui";
import { LogoIngot } from "@/components/logo";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { LOCALE_OPTIONS } from "@/i18n/config";
import { cn } from "@/lib/cn";

const COUNTRIES: { code: string; currency: string; tz: string }[] = [
  { code: "BR", currency: "BRL", tz: "America/Sao_Paulo" },
  { code: "PH", currency: "PHP", tz: "Asia/Manila" },
  { code: "IN", currency: "INR", tz: "Asia/Kolkata" },
  { code: "US", currency: "USD", tz: "America/New_York" },
  { code: "MX", currency: "MXN", tz: "America/Mexico_City" },
  { code: "ID", currency: "IDR", tz: "Asia/Jakarta" },
  { code: "VN", currency: "VND", tz: "Asia/Ho_Chi_Minh" },
  { code: "TH", currency: "THB", tz: "Asia/Bangkok" },
  { code: "MY", currency: "MYR", tz: "Asia/Kuala_Lumpur" },
  { code: "NG", currency: "NGN", tz: "Africa/Lagos" },
  { code: "AR", currency: "ARS", tz: "America/Argentina/Buenos_Aires" },
  { code: "CO", currency: "COP", tz: "America/Bogota" },
  { code: "PE", currency: "PEN", tz: "America/Lima" },
  { code: "CL", currency: "CLP", tz: "America/Santiago" },
  { code: "BD", currency: "BDT", tz: "Asia/Dhaka" },
  { code: "KE", currency: "KES", tz: "Africa/Nairobi" },
  { code: "HK", currency: "HKD", tz: "Asia/Hong_Kong" },
  { code: "OTHER", currency: "USD", tz: "UTC" },
];
const CURRENCIES = ["USD", "USDT", "BRL", "PHP", "INR", "MXN", "IDR", "VND", "THB", "MYR", "NGN", "ARS", "COP", "PEN", "CLP", "BDT", "KES", "HKD", "EUR"];

export default function SignupPage() {
  const t = useTranslations("signup");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const qc = useQueryClient();
  // Nomes de pais so no navegador: o Intl do servidor (Node) e o do navegador escrevem alguns nomes diferente (hidratacao).
  const [regionNames, setRegionNames] = useState<Intl.DisplayNames | null>(null);
  useEffect(() => {
    try {
      setRegionNames(new Intl.DisplayNames([locale], { type: "region" }));
    } catch {
      setRegionNames(null);
    }
  }, [locale]);
  const timezones = useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone");
    } catch {
      return COUNTRIES.map((c) => c.tz);
    }
  }, []);

  const [step, setStep] = useState<"form" | "code" | "key">("form");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<SignupInput>({
    company: "",
    name: "",
    email: "",
    password: "",
    country: "BR",
    currency: "BRL",
    timezone: "America/Sao_Paulo",
    locale,
    dataMode: "sample",
    acceptTerms: false,
    acknowledgeHostedData: false,
  });
  const [created, setCreated] = useState<SignupVerified | null>(null);
  const [code, setCode] = useState("");
  const [devCode, setDevCode] = useState<string | undefined>();
  const [resendIn, setResendIn] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => setForm((f) => ({ ...f, locale })), [locale]);
  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);
  useEffect(() => {
    if (step === "code") codeRef.current?.focus();
  }, [step]);

  const set = <K extends keyof SignupInput>(k: K, v: SignupInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  function pickCountry(code: string) {
    const c = COUNTRIES.find((x) => x.code === code);
    setForm((f) => ({ ...f, country: code, currency: c?.currency ?? f.currency, timezone: c?.tz ?? f.timezone }));
  }
  const errText = (e: unknown) =>
    e instanceof ApiRequestError ? (t.has(`errors.${e.code}`) ? t(`errors.${e.code}`) : e.message) : e instanceof Error ? e.message : String(e);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (form.password.length < 10) return setError(t("errors.weak_password"));
    if (!form.acceptTerms || !form.acknowledgeHostedData) return setError(t("errors.terms"));
    setBusy(true);
    try {
      const r = await ds.signup(form);
      setDevCode(r.devCode);
      setResendIn(r.resendInSec);
      setStep("code");
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const r = await ds.verifySignup(form, code);
      qc.setQueryData(["me"], r.user);
      // "Conectar minha casa": o segredo da chave aparece uma unica vez, antes de entrar no painel.
      if (r.apiKey) {
        setCreated(r);
        setStep("key");
      } else router.replace("/");
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  async function resend() {
    setError(null);
    try {
      const r = await ds.resendSignupCode(form);
      setDevCode(r.devCode);
      setResendIn(r.resendInSec);
    } catch (err) {
      setError(errText(err));
    }
  }

  return (
    <main className="relative min-h-screen overflow-hidden bg-bg px-4 py-10">
      <div className="pointer-events-none absolute -top-40 left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-accent/20 blur-[140px]" />
      <div className="absolute right-4 top-4">
        <LocaleSwitcher />
      </div>
      <div className="relative mx-auto grid w-full max-w-5xl gap-8 lg:grid-cols-[1fr_1.1fr] lg:items-start">
        {/* lado esquerdo: promessa */}
        <section className="pt-2 lg:pt-10">
          <LogoIngot width={190} />
          <p className="mt-6 inline-flex items-center gap-2 rounded-full border border-accent/40 bg-accent/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-accent">
            <Sparkles size={13} /> {t("badge")}
          </p>
          <h1 className="mt-4 font-display text-5xl leading-[0.95] md:text-6xl">
            {t("titleA")} <span className="text-accent">{t("titleB")}</span>
          </h1>
          <p className="mt-4 max-w-md text-muted">{t("subtitle")}</p>
          <ul className="mt-6 space-y-3 text-sm">
            {(["b1", "b2", "b3", "b4"] as const).map((k) => (
              <li key={k} className="flex items-start gap-2">
                <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-accent" />
                <span>{t(`benefits.${k}`)}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* lado direito: formulario / codigo */}
        {step === "form" ? (
          <form onSubmit={submit} className="card space-y-4 p-6">
            <h2 className="font-display text-3xl leading-none">{t("formTitle")}</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="label" htmlFor="su-company">{t("company")}</label>
                <input id="su-company" className="input" value={form.company} onChange={(e) => set("company", e.target.value)} required maxLength={120} autoComplete="organization" />
              </div>
              <div>
                <label className="label" htmlFor="su-name">{t("name")}</label>
                <input id="su-name" className="input" value={form.name} onChange={(e) => set("name", e.target.value)} required maxLength={120} autoComplete="name" />
              </div>
              <div>
                <label className="label" htmlFor="su-email">{t("email")}</label>
                <input id="su-email" className="input" type="email" value={form.email} onChange={(e) => set("email", e.target.value)} required autoComplete="email" />
              </div>
              <div className="sm:col-span-2">
                <label className="label" htmlFor="su-password">{t("password")}</label>
                <input id="su-password" className="input" type="password" value={form.password} onChange={(e) => set("password", e.target.value)} required minLength={10} autoComplete="new-password" />
                <p className="mt-1 text-[11px] text-muted">{t("passwordRule")}</p>
              </div>
              <div>
                <label className="label" htmlFor="su-country">{t("country")}</label>
                <select id="su-country" className="input" value={form.country} onChange={(e) => pickCountry(e.target.value)}>
                  {COUNTRIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code === "OTHER" ? t("otherCountry") : regionNames?.of(c.code) ?? c.code}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="su-currency">{t("currency")}</label>
                <select id="su-currency" className="input" value={form.currency} onChange={(e) => set("currency", e.target.value)}>
                  {CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="su-tz">{t("timezone")}</label>
                <input id="su-tz" className="input" list="su-timezones" value={form.timezone} onChange={(e) => set("timezone", e.target.value)} required />
                <datalist id="su-timezones">
                  {timezones.map((z) => (
                    <option key={z} value={z} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="label" htmlFor="su-locale">{t("language")}</label>
                <select id="su-locale" className="input" value={form.locale} onChange={(e) => set("locale", e.target.value as Locale)}>
                  {LOCALE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <fieldset>
              <legend className="label">{t("howStart")}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    { k: "sample", icon: Database },
                    { k: "connect", icon: Plug },
                  ] as const
                ).map(({ k, icon: Icon }) => (
                  <label key={k} className={cn("cursor-pointer rounded-2xl border p-4 transition", form.dataMode === k ? "border-accent bg-accent/10" : "border-line hover:border-[#3a3a44]")}>
                    <input type="radio" name="dataMode" className="sr-only" checked={form.dataMode === k} onChange={() => set("dataMode", k)} />
                    <div className="flex items-center gap-2 font-semibold">
                      <Icon size={16} className="text-accent" /> {t(`mode.${k}.title`)}
                    </div>
                    <p className="mt-1 text-xs text-muted">{t(`mode.${k}.text`)}</p>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="flex items-start gap-2 rounded-xl border border-line bg-panel2/60 p-3 text-xs text-muted">
              <Server size={15} className="mt-0.5 shrink-0 text-accent" />
              <span>{t("dataNotice")}</span>
            </div>

            <label className="flex items-start gap-2 text-xs text-muted">
              <input type="checkbox" className="mt-0.5 accent-[var(--accent,#FF6A00)]" checked={form.acceptTerms} onChange={(e) => set("acceptTerms", e.target.checked)} />
              <span>{t("terms")}</span>
            </label>
            <label className="flex items-start gap-2 text-xs text-muted">
              <input type="checkbox" className="mt-0.5 accent-[var(--accent,#FF6A00)]" checked={form.acknowledgeHostedData} onChange={(e) => set("acknowledgeHostedData", e.target.checked)} />
              <span>{t("hostedAck")}</span>
            </label>

            {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
            <button type="submit" className="btn-primary w-full py-3 text-base" disabled={busy}>
              {busy ? "…" : t("submit")}
            </button>
            <p className="text-center text-xs text-muted">
              {t("haveAccount")}{" "}
              <Link href="/login" className="text-accent hover:underline">
                {t("login")}
              </Link>
            </p>
          </form>
        ) : step === "key" && created?.apiKey ? (
          <div className="card space-y-5 p-6">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/15 text-accent">
              <Plug size={24} />
            </div>
            <div>
              <h2 className="font-display text-3xl leading-none">{t("keyTitle")}</h2>
              <p className="mt-2 text-sm text-muted">{t("keyText")}</p>
            </div>
            {(
              [
                ["keyPublic", created.apiKey.publicKey],
                ["keySecret", created.apiKey.secret],
                ["keyWebhook", created.apiKey.webhookUrl],
              ] as const
            ).map(([k, v]) => (
              <div key={k}>
                <span className="label">{t(k)}</span>
                <div className="flex items-center gap-2">
                  <code className="input truncate font-mono text-xs">{v}</code>
                  <CopyButton text={v} />
                </div>
              </div>
            ))}
            <p className="rounded-lg border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-xs text-yellow-200">{t("keyOnce")}</p>
            <button type="button" className="btn-primary w-full py-3 text-base" onClick={() => router.replace("/integrations")}>
              {t("keyContinue")}
            </button>
          </div>
        ) : (
          <form onSubmit={verify} className="card space-y-5 p-6">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/15 text-accent">
              <MailCheck size={24} />
            </div>
            <div>
              <h2 className="font-display text-3xl leading-none">{t("codeTitle")}</h2>
              <p className="mt-2 text-sm text-muted">{t("codeText", { email: form.email })}</p>
            </div>
            <input
              ref={codeRef}
              className="input text-center font-display text-4xl tracking-[0.5em]"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              aria-label={t("codeLabel")}
              required
            />
            {devCode && (
              <p className="rounded-lg border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-xs text-yellow-200">
                {t("devCode")} <b className="font-mono">{devCode}</b>
              </p>
            )}
            {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
            <button type="submit" className="btn-primary w-full py-3 text-base" disabled={busy || code.length !== 6}>
              {busy ? "…" : t("verify")}
            </button>
            <div className="flex items-center justify-between text-xs text-muted">
              <button type="button" className="hover:text-white" onClick={() => setStep("form")}>
                {t("changeEmail")}
              </button>
              <button type="button" className="hover:text-white disabled:opacity-50" onClick={resend} disabled={resendIn > 0}>
                {resendIn > 0 ? t("resendIn", { s: resendIn }) : t("resend")}
              </button>
            </div>
            <p className="flex items-start gap-2 text-[11px] text-muted">
              <ShieldCheck size={14} className="mt-0.5 shrink-0" /> {t("codeHint")}
            </p>
          </form>
        )}
      </div>
    </main>
  );
}
