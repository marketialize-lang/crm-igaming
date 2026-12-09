"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, ShieldCheck } from "lucide-react";
import { ds, ApiRequestError } from "@/lib/data";
import { LogoIngot } from "@/components/logo";
import { LocaleSwitcher } from "@/components/locale-switcher";

export default function InviteActivationPage() {
  const t = useTranslations("trialInvite");
  const locale = useLocale();
  const router = useRouter();
  const qc = useQueryClient();
  const [token, setToken] = useState("");
  const [missingToken, setMissingToken] = useState(false);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [acceptHostedData, setAcceptHostedData] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [apiKey, setApiKey] = useState<{ publicKey: string; secret: string; webhookUrl: string } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const value = window.location.hash.slice(1);
    window.history.replaceState(null, "", window.location.pathname);
    if (/^[A-Za-z0-9_-]{40,60}$/.test(value)) setToken(value);
    else setMissingToken(true);
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (password !== confirm) return setError(t("errors.mismatch"));
    if (!acceptHostedData) return setError(t("errors.hostedConsent"));
    setBusy(true);
    try {
      const result = await ds.acceptProductOwnerTrialInvite({ token, name, password, acceptHostedData: true });
      await qc.invalidateQueries();
      if (result.apiKey) setApiKey(result.apiKey);
      else router.replace("/");
    } catch (e) {
      const code = e instanceof ApiRequestError ? e.code : "";
      setError(code === "invite_invalid" ? t("errors.invalid") : code === "invite_email_in_use" ? t("errors.emailInUse") : t("errors.generic"));
    } finally {
      setBusy(false);
    }
  }

  async function copyKey() {
    if (!apiKey) return;
    await navigator.clipboard.writeText(`${t("publicKey")}: ${apiKey.publicKey}\n${t("secret")}: ${apiKey.secret}\n${t("webhook")}: ${apiKey.webhookUrl}`);
    setCopied(true);
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-bg px-4 py-12">
      <div className="pointer-events-none absolute -top-40 left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-accent/15 blur-[140px]" />
      <div className="absolute right-4 top-4"><LocaleSwitcher /></div>
      <section className="relative w-full max-w-lg rounded-3xl border border-line bg-panel p-6 shadow-2xl sm:p-9">
        <div className="mb-5 flex justify-center"><LogoIngot /></div>
        <div className="mb-5 text-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-accent/40 px-3 py-1 text-xs font-semibold text-accent"><ShieldCheck size={14} /> {t("badge")}</span>
          <h1 className="mt-4 font-display text-3xl font-bold uppercase">{apiKey ? t("keyTitle") : missingToken ? t("missingTitle") : t("title")}</h1>
          <p className="mt-2 text-sm text-muted">{apiKey ? t("keyText") : missingToken ? t("missingText") : t("subtitle")}</p>
        </div>

        {apiKey ? (
          <div className="space-y-3">
            <div className="rounded-2xl border border-line bg-bg p-4 text-sm">
              <div><span className="text-muted">{t("publicKey")}</span><div className="break-all font-mono">{apiKey.publicKey}</div></div>
              <div className="mt-3"><span className="text-muted">{t("secret")}</span><div className="break-all font-mono">{apiKey.secret}</div></div>
              <div className="mt-3"><span className="text-muted">{t("webhook")}</span><div className="break-all font-mono">{apiKey.webhookUrl}</div></div>
            </div>
            <button className="btn-ghost w-full" onClick={copyKey}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? t("copied") : t("copyKey")}</button>
            <p className="text-center text-xs text-amber-200">{t("keyOnce")}</p>
            <button className="btn-primary w-full" onClick={() => router.replace("/")}>{t("continue")}</button>
          </div>
        ) : missingToken ? (
          <div className="space-y-4 text-center">
            <Link className="btn-primary flex w-full justify-center" href="/login">{t("login")}</Link>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={submit}>
            <label className="grid gap-1.5 text-sm"><span className="label">{t("name")}</span><input className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={120} required /></label>
            <label className="grid gap-1.5 text-sm"><span className="label">{t("password")}</span><input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={10} maxLength={200} required /><span className="text-xs text-muted">{t("passwordRule")}</span></label>
            <label className="grid gap-1.5 text-sm"><span className="label">{t("confirmPassword")}</span><input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} minLength={10} maxLength={200} required /></label>
            <label className="flex items-start gap-2 rounded-xl border border-line bg-bg p-3 text-xs leading-relaxed text-muted">
              <input className="mt-0.5 accent-accent" type="checkbox" checked={acceptHostedData} onChange={(e) => setAcceptHostedData(e.target.checked)} />
              <span>{t("hostedNotice")}</span>
            </label>
            {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
            <button className="btn-primary flex w-full justify-center" type="submit" disabled={busy || !token || !acceptHostedData}>
              <KeyRound size={15} />{busy ? "…" : t("activate")}
            </button>
          </form>
        )}
        <p className="mt-5 text-center text-[11px] text-muted">CAIYUAN 财源 · {locale}</p>
      </section>
    </main>
  );
}
