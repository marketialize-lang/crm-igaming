"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useQueryClient } from "@tanstack/react-query";
import { ds, USE_MOCKS, ApiRequestError } from "@/lib/data";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { LogoIngot } from "@/components/logo";

export default function LoginPage() {
  const t = useTranslations("login");
  const router = useRouter();
  const qc = useQueryClient();
  // Constante do build (inlinada pelo Next): sem NEXT_PUBLIC_USE_MOCKS=1 o login de demonstracao nem entra no bundle (A1 W-4).
  const [email, setEmail] = useState(process.env.NEXT_PUBLIC_USE_MOCKS === "1" ? "dono@demo.com" : "");
  const [password, setPassword] = useState(process.env.NEXT_PUBLIC_USE_MOCKS === "1" ? "demo1234" : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 2FA: a API responde totp_required depois da senha certa; entao pede o codigo do app (ou um codigo de recuperacao).
  const [needTotp, setNeedTotp] = useState(false);
  const [totp, setTotp] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const user = await ds.login(email, password, needTotp ? totp.trim() : undefined);
      qc.setQueryData(["me"], user);
      router.replace("/");
    } catch (err) {
      const code = err instanceof ApiRequestError ? err.code : "";
      if (code === "totp_required") {
        setNeedTotp(true);
        setError(null);
      } else if (code === "invalid_totp") setError(t("invalidTotp"));
      else if (err instanceof ApiRequestError && err.status === 429) setError(t("rateLimited"));
      else setError(t("invalid"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-bg px-4">
      <div className="pointer-events-none absolute -top-40 left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-accent/20 blur-[140px]" />
      <div className="absolute right-4 top-4">
        <LocaleSwitcher />
      </div>
      <div className="relative w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mb-5 flex justify-center">
            <LogoIngot width={190} />
          </div>
          <h1 className="font-display text-5xl leading-none">
            {t("titleA")} <span className="text-accent">{t("titleB")}</span>
          </h1>
          <p className="mt-3 text-sm text-muted">{t("subtitle")}</p>
        </div>
        <form onSubmit={submit} className="card space-y-4 p-6">
          <div>
            <label className="label" htmlFor="email">{t("email")}</label>
            <input id="email" className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div>
            <label className="label" htmlFor="password">{t("password")}</label>
            <input id="password" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
          {needTotp && (
            <div>
              <label className="label" htmlFor="totp">{t("totp")}</label>
              <input id="totp" className="input text-center font-display text-3xl tracking-[0.4em]" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={24} value={totp} onChange={(e) => setTotp(e.target.value.replace(/\s/g, ""))} required />
              <p className="mt-1 text-[11px] text-muted">{t("totpHint")}</p>
            </div>
          )}
          {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
          <button type="submit" className="btn-primary w-full py-2.5" disabled={busy}>
            {busy ? "…" : t("submit")}
          </button>
          {USE_MOCKS && <p className="text-center text-xs text-muted">{t("demoHint")}</p>}
        </form>
        <Link href="/signup" className="mt-4 flex items-center justify-center gap-2 rounded-2xl border border-accent/40 bg-accent/10 px-4 py-3 text-sm font-semibold text-accent transition hover:bg-accent/20">
          {t("trialCta")}
        </Link>
      </div>
    </main>
  );
}
