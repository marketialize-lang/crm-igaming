"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { f3, type TenantSettings } from "@/lib/data/fase3";
import { Toggle } from "./ui";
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
  const { user, can } = useApp();
  const [required, setRequired] = useState(false);
  useEffect(() => setRequired(new URLSearchParams(window.location.search).get("required") === "1"), []);
  const qc = useQueryClient();
  const enabled = !!user.twoFactorEnabled;
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");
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
    <div className="space-y-5">
    {required && !enabled && <p className="rounded-xl border border-accent/50 bg-accent/10 px-4 py-3 text-sm text-[#ffd2b0]">{t("requiredBanner")}</p>}
    <div className="grid gap-5 xl:grid-cols-[1.2fr_1fr]">
      <section className="card space-y-5 p-5" data-tour="security-2fa">
        <form className="space-y-3 rounded-2xl border border-line p-4" onSubmit={(e) => {
          e.preventDefault();
          if (newPassword !== confirmPassword) { setError(t("password.mismatch")); return; }
          run(async () => {
            await ds.changePassword(currentPassword, newPassword);
            setCurrentPassword(""); setNewPassword(""); setConfirmPassword("");
            setPasswordMessage(t("password.changed"));
          });
        }}>
          <div><h3 className="font-semibold">{t("password.title")}</h3><p className="mt-1 text-xs text-muted">{t("password.text")}</p></div>
          <div className="grid gap-2 sm:grid-cols-3">
            <input className="input" type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder={t("password.current")} required />
            <input className="input" type="password" autoComplete="new-password" minLength={10} maxLength={200} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder={t("password.next")} required />
            <input className="input" type="password" autoComplete="new-password" minLength={10} maxLength={200} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder={t("password.confirm")} required />
          </div>
          <div className="flex flex-wrap items-center gap-3"><button className="btn-ghost" disabled={busy}>{t("password.save")}</button>{passwordMessage && <span role="status" className="text-xs text-emerald-300">{passwordMessage}</span>}</div>
        </form>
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
    {can("users.manage") && <GroupPolicy myTwoFactor={enabled} />}
    </div>
  );
}

/** Politica do grupo (GET/PATCH /tenant/settings): 2FA obrigatorio para dono/admin e limite de mensagens por pessoa. */
function GroupPolicy({ myTwoFactor }: { myTwoFactor: boolean }) {
  const t = useTranslations("security.policy");
  const te = useTranslations("security");
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["tenant-settings"], queryFn: () => f3.tenantSettings(), retry: false });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save(patch: Parameters<typeof f3.saveTenantSettings>[0]) {
    setMsg(null);
    try {
      const r = await f3.saveTenantSettings(patch);
      qc.setQueryData<TenantSettings>(["tenant-settings"], r);
      setMsg({ ok: true, text: t("saved") });
    } catch (e) {
      const code = e instanceof ApiRequestError ? e.code : "";
      setMsg({ ok: false, text: te.has(`errors.${code}`) ? te(`errors.${code}`) : e instanceof Error ? e.message : String(e) });
    }
  }
  if (q.isError) return null;
  const s = q.data;
  return (
    <section className="card space-y-4 p-5">
      <div>
        <h3 className="font-display text-2xl leading-none">{t("title")}</h3>
        <p className="mt-1 text-xs text-muted">{t("text")}</p>
      </div>
      {s && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-line p-4">
            <Toggle checked={s.security.require2faForAdmins} onChange={(v) => save({ security: { require2faForAdmins: v } })} label={<span className="text-sm font-semibold">{t("require2fa")}</span>} />
            <p className="mt-2 text-[11px] text-muted">{t("require2faHint")}</p>
            {!myTwoFactor && !s.security.require2faForAdmins && <p className="mt-2 text-[11px] text-yellow-200">{t("enableYoursFirst")}</p>}
          </div>
          <div className="rounded-2xl border border-line p-4">
            <span className="label">{t("dailyLimit")}</span>
            <div className="flex gap-1.5">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" onClick={() => save({ messaging: { dailyLimitPerPerson: n } })} className={cn("chip", s.messaging.dailyLimitPerPerson === n && "border-accent text-white")}>
                  {n}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11px] text-muted">{t("dailyLimitHint")}</p>
          </div>
        </div>
      )}
      {msg && <p className={cn("rounded-lg border px-3 py-2 text-sm", msg.ok ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" : "border-red-500/30 bg-red-500/10 text-red-300")}>{msg.text}</p>}
    </section>
  );
}
