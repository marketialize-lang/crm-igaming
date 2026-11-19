"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { KeyRound } from "lucide-react";
import { ds, ApiRequestError } from "@/lib/data";
import { Logo } from "./logo";

/** Primeiro acesso com senha temporaria: a API so libera o resto depois da troca. */
export function ForcePasswordChange({ onDone }: { onDone: () => void }) {
  const t = useTranslations("password");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (next.length < 10) return setError(t("weak"));
    if (next !== confirm) return setError(t("mismatch"));
    setBusy(true);
    try {
      await ds.changePassword(current, next);
      onDone();
    } catch (err) {
      setError(err instanceof ApiRequestError && err.code === "invalid_credentials" ? t("wrongCurrent") : err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg px-4">
      <form onSubmit={submit} className="card w-full max-w-md space-y-4 p-6">
        <div className="flex items-center gap-3">
          <Logo size={36} />
          <h1 className="font-display text-3xl leading-none">
            {t("titleA")} <span className="text-accent">{t("titleB")}</span>
          </h1>
        </div>
        <p className="flex items-start gap-2 text-sm text-muted">
          <KeyRound size={16} className="mt-0.5 shrink-0 text-accent" />
          {t("explain")}
        </p>
        <div>
          <label className="label" htmlFor="pw-current">{t("current")}</label>
          <input id="pw-current" className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </div>
        <div>
          <label className="label" htmlFor="pw-next">{t("new")}</label>
          <input id="pw-next" className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={10} />
          <p className="mt-1 text-[11px] text-muted">{t("rule")}</p>
        </div>
        <div>
          <label className="label" htmlFor="pw-confirm">{t("confirm")}</label>
          <input id="pw-confirm" className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        </div>
        {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <button type="submit" className="btn-primary w-full py-2.5" disabled={busy}>
          {busy ? "…" : t("submit")}
        </button>
      </form>
    </main>
  );
}
