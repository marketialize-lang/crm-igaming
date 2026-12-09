"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ShieldCheck } from "lucide-react";
import { ds, ApiRequestError } from "@/lib/data";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { LogoIngot } from "@/components/logo";

export default function OwnerLoginPage() {
  const t = useTranslations("login");
  const c = useTranslations("ownerConsole");
  const router = useRouter();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [needTotp, setNeedTotp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(null);
    try {
      const user = await ds.login(email, password, needTotp ? totp.trim() : undefined);
      qc.setQueryData(["me"], user);
      router.replace("/owner");
    } catch (err) {
      const code = err instanceof ApiRequestError ? err.code : "";
      if (code === "totp_required") setNeedTotp(true);
      else if (code === "invalid_totp") setError(t("invalidTotp"));
      else if (err instanceof ApiRequestError && err.status === 429) setError(t("rateLimited"));
      else setError(t("invalid"));
    } finally { setBusy(false); }
  }
  return <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-bg px-4">
    <div className="pointer-events-none absolute -top-40 left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-accent/15 blur-[140px]" />
    <div className="absolute right-4 top-4"><LocaleSwitcher /></div>
    <div className="relative w-full max-w-md">
      <div className="mb-7 text-center"><div className="mb-5 flex justify-center"><LogoIngot width={160} /></div><div className="mb-3 inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-xs text-accent"><ShieldCheck size={14} />{c("brand")}</div><h1 className="font-display text-4xl">{c("loginTitle")}</h1><p className="mt-2 text-sm text-muted">{c("loginSubtitle")}</p></div>
      <form onSubmit={submit} className="card space-y-4 p-6">
        <div><label className="label" htmlFor="owner-email">{t("email")}</label><input id="owner-email" className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
        <div><label className="label" htmlFor="owner-password">{t("password")}</label><input id="owner-password" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></div>
        {needTotp && <div><label className="label" htmlFor="owner-totp">{t("totp")}</label><input id="owner-totp" className="input text-center font-display text-3xl tracking-[.4em]" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={24} value={totp} onChange={(e) => setTotp(e.target.value.replace(/\s/g, ""))} required /></div>}
        {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <button type="submit" className="btn-primary w-full justify-center py-2.5" disabled={busy}>{busy ? "…" : c("signIn")}</button>
      </form>
      <p className="mt-4 text-center text-[11px] text-muted">{c("onlyAuthorized")}</p>
    </div>
  </main>;
}
