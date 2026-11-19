"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { KeyRound, ShieldCheck, ShieldOff, Smartphone } from "lucide-react";
import { ds, ApiRequestError, type TwoFactorSetup } from "@/lib/data";
import { useApp } from "./providers";
import { CopyButton } from "./ui";
import { QrImage } from "./qr";
import { cn } from "@/lib/cn";

/** Configuracoes > Seguranca: verificacao em 2 etapas (TOTP) do proprio usuario. */
export function SecurityPanel() {
  const t = useTranslations("security");
  const { user } = useApp();
  const qc = useQueryClient();
  const enabled = !!user.twoFactorEnabled;
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const errText = (e: unknown) => (e instanceof ApiRequestError && t.has(`errors.${e.code}`) ? t(`errors.${e.code}`) : e instanceof Error ? e.message : String(e));
  async function run(f: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await f();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  const refreshMe = () => qc.invalidateQueries({ queryKey: ["me"] });

  return (
    <div className="grid gap-5 xl:grid-cols-[1.2fr_1fr]">
      <section className="card space-y-5 p-5">
        <div className="flex items-start gap-3">
          <div className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl", enabled ? "bg-emerald-500/15 text-emerald-300" : "bg-accent/15 text-accent")}>
            {enabled ? <ShieldCheck size={22} /> : <Smartphone size={22} />}
          </div>
          <div>
            <h2 className="font-display text-3xl leading-none">
              {t("titleA")} <span className="text-accent">{t("titleB")}</span>
            </h2>
            <p className="mt-1 text-sm text-muted">{t("text")}</p>
            <p className={cn("mt-2 text-xs font-semibold", enabled ? "text-emerald-300" : "text-muted")}>{enabled ? t("on") : t("off")}</p>
          </div>
        </div>

        {recovery ? (
          <div className="space-y-3 rounded-2xl border border-emerald-500/40 bg-emerald-500/5 p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-200">
              <KeyRound size={15} /> {t("recoveryTitle")}
            </div>
            <p className="text-xs text-muted">{t("recoveryText")}</p>
            <div className="grid grid-cols-2 gap-2 font-mono text-sm">
              {recovery.map((c) => (
                <code key={c} className="rounded-lg bg-black/30 px-2 py-1 text-center">
                  {c}
                </code>
              ))}
            </div>
            <div className="flex justify-between gap-2">
              <CopyButton text={recovery.join("\n")} />
              <button className="btn-primary" onClick={() => setRecovery(null)}>
                {t("recoveryDone")}
              </button>
            </div>
          </div>
        ) : !enabled && !setup ? (
          <button className="btn-primary" disabled={busy} onClick={() => run(async () => setSetup(await ds.twoFactorSetup()))}>
            <ShieldCheck size={15} /> {t("start")}
          </button>
        ) : !enabled && setup ? (
          <div className="grid gap-4 sm:grid-cols-[180px_1fr]">
            <div className="flex h-[180px] w-[180px] items-center justify-center overflow-hidden rounded-2xl bg-white p-2">
              <QrImage text={setup.otpauthUrl} alt={t("qrAlt")} className="h-full w-full" />
            </div>
            <div className="space-y-3">
              <ol className="list-decimal space-y-1 pl-4 text-xs text-muted">
                <li>{t("step1")}</li>
                <li>{t("step2")}</li>
                <li>{t("step3")}</li>
              </ol>
              <div>
                <span className="label">{t("manualKey")}</span>
                <div className="flex items-center gap-2">
                  <code className="input truncate font-mono text-xs">{setup.secret}</code>
                  <CopyButton text={setup.secret} />
                </div>
              </div>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    const r = await ds.twoFactorEnable(code.trim());
                    setRecovery(r.recoveryCodes);
                    setSetup(null);
                    setCode("");
                    await refreshMe();
                  });
                }}
              >
                <input className="input text-center font-mono tracking-[0.3em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
                <button className="btn-primary shrink-0" disabled={busy || code.length !== 6}>
                  {t("enable")}
                </button>
              </form>
            </div>
          </div>
        ) : (
          <form
            className="space-y-3 rounded-2xl border border-line p-4"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                await ds.twoFactorDisable(password, code.trim());
                setPassword("");
                setCode("");
                await refreshMe();
              });
            }}
          >
            <div className="flex items-center gap-2 text-sm font-semibold">
              <ShieldOff size={15} className="text-red-300" /> {t("disableTitle")}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <input className="input" type="password" autoComplete="current-password" placeholder={t("password")} value={password} onChange={(e) => setPassword(e.target.value)} required />
              <input className="input font-mono" inputMode="numeric" autoComplete="one-time-code" placeholder={t("codeOrRecovery")} value={code} onChange={(e) => setCode(e.target.value.replace(/\s/g, ""))} required />
            </div>
            <button className="btn-danger" disabled={busy}>
              {t("disable")}
            </button>
          </form>
        )}
        {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      </section>

      <section className="card space-y-3 p-5 text-sm text-muted">
        <h3 className="font-display text-2xl leading-none text-white">{t("whyTitle")}</h3>
        <p>{t("why1")}</p>
        <p>{t("why2")}</p>
        <p>{t("why3")}</p>
      </section>
    </div>
  );
}
