"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { AlertTriangle, ArrowUpCircle, BadgeCheck, BookOpen, Building2, CalendarClock, Clock, FileKey2, Fingerprint, MessageCircle, Package, RefreshCw, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { CopyButton } from "./ui";
import { ds } from "@/lib/data";
import { useApp } from "./providers";
import { salesHref } from "./trial-banner";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/cn";

/** Aba Licenca (Configuracoes): plano, casas usadas/limite, modulos, validade e upload do arquivo de licenca. */
export function LicensePanel() {
  const t = useTranslations("license");
  const tm = useTranslations("license.modules");
  const { license, locale, user } = useApp();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pasted, setPasted] = useState("");
  const canUpload = user.role === "owner" || user.role === "admin";

  if (!license) return <div className="card p-6 text-sm text-muted">{t("unavailable")}</div>;
  const contact = salesHref(license.sales);
  const pct = license.brandsLimit ? Math.min(100, Math.round((license.brandsUsed / license.brandsLimit) * 100)) : 0;

  async function onFile(f: File | undefined) {
    if (!f) return;
    setMsg(null);
    if (f.size > 64 * 1024) return setMsg({ ok: false, text: t("tooBig") });
    await install(await f.text());
  }
  async function install(content: string) {
    setMsg(null);
    if (!content.trim()) return;
    setBusy(true);
    try {
      await ds.uploadLicense(content);
      setPasted("");
      await qc.invalidateQueries({ queryKey: ["license"] });
      setMsg({ ok: true, text: t("uploaded") });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const planTone = license.plan === "licensed" ? "text-emerald-400" : license.plan === "expired" ? "text-red-300" : "text-accent";
  return (
    <div className="grid gap-5 xl:grid-cols-[1.2fr_1fr]">
      <section className="card space-y-5 p-5" data-tour="license-status">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-xs uppercase tracking-wide text-muted">{t("plan")}</div>
            <div className={cn("font-display text-4xl leading-none", planTone)}>{t(`planName.${license.plan}`)}</div>
            {license.licensee && <div className="mt-1 text-sm text-muted">{license.licensee}</div>}
          </div>
          {license.plan === "trial" && license.daysLeft !== null && (
            <div className="rounded-2xl border border-accent/40 bg-accent/10 px-4 py-2 text-center">
              <div className="font-display text-4xl leading-none text-accent">{license.daysLeft}</div>
              <div className="text-[11px] text-muted">{t("daysLeftShort")}</div>
            </div>
          )}
        </div>
        {license.licenseError && (
          <p className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {t("licenseError")}: {license.licenseError}
          </p>
        )}
        {license.purgeAt && (
          <p className="flex items-start gap-2 rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-xs text-yellow-100">
            <Trash2 size={14} className="mt-0.5 shrink-0" /> {t("purgeAt", { date: dateTime(license.purgeAt, locale) })}
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <Info icon={Building2} label={t("brands")}>
            <div className="flex items-baseline gap-1">
              <span className="font-display text-3xl leading-none">{license.brandsUsed}</span>
              <span className="text-sm text-muted">/ {license.brandsLimit ?? t("unlimited")}</span>
            </div>
            {license.brandsLimit && (
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                <div className={cn("h-full rounded-full", pct >= 100 ? "bg-red-400" : "bg-accent")} style={{ width: `${pct}%` }} />
              </div>
            )}
          </Info>
          <Info icon={CalendarClock} label={t("validity")}>
            <div className="text-sm font-semibold">{license.validUntil === null ? t("perpetual") : dateTime(license.validUntil, locale)}</div>
            {license.plan === "trial" && license.trialEndsAt && <div className="text-xs text-muted">{t("trialEnds", { date: dateTime(license.trialEndsAt, locale) })}</div>}
          </Info>
          <Info icon={RefreshCw} label={t("updates")}>
            <div className="text-sm font-semibold">{license.updatesUntil ? dateTime(license.updatesUntil, locale) : "—"}</div>
          </Info>
          <Info icon={FileKey2} label={t("licenseId")}>
            <div className="font-mono text-sm">{license.licenseId ?? "—"}</div>
          </Info>
        </div>

        <div>
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <Package size={16} className="text-accent" /> {t("modulesTitle")}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="flex items-center gap-2 rounded-xl border border-accent/40 bg-accent/5 px-3 py-2 text-sm sm:col-span-2">
              <BadgeCheck size={15} className="text-accent" />
              <span className="flex-1">{tm("core")}</span>
              <span className="text-[10px] uppercase tracking-wide text-muted">{t("included")}</span>
            </div>
            {license.modules.map((m) => (
              <div key={m.key} className={cn("flex items-center gap-2 rounded-xl border px-3 py-2 text-sm", m.active ? "border-line" : "border-dashed border-line/70 text-muted")}>
                {m.active ? <BadgeCheck size={15} className="text-emerald-400" /> : <Clock size={15} />}
                <span className="flex-1">{tm.has(m.key) ? tm(m.key) : m.key}</span>
                <span className="text-[10px] uppercase tracking-wide text-muted">{m.active ? t("active") : t("notIncluded")}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="space-y-5">
        <div className="card space-y-3 p-5">
          <h3 className="font-display text-2xl leading-none">
            {t("buyTitleA")} <span className="text-accent">{t("buyTitleB")}</span>
          </h3>
          <p className="text-sm text-muted">{t("buyText")}</p>
          <ul className="space-y-1.5 text-sm">
            {(["p1", "p2", "p3"] as const).map((k) => (
              <li key={k} className="flex gap-2">
                <BadgeCheck size={15} className="mt-0.5 shrink-0 text-accent" /> {t(`points.${k}`)}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2 pt-1">
            {license.sales.url && (
              <a href={license.sales.url} target="_blank" rel="noopener noreferrer" className="btn-primary">
                {t("buy")}
              </a>
            )}
            {contact && (
              <a href={contact} target="_blank" rel="noopener noreferrer" className="btn-ghost">
                <MessageCircle size={15} /> {t("talkToSales")}
              </a>
            )}
          </div>
        </div>

        <div className="card space-y-3 p-5" data-tour="license-upload">
          <div className="flex items-center gap-2 font-semibold">
            <Upload size={16} className="text-accent" /> {t("uploadTitle")}
          </div>
          <p className="text-xs text-muted">{t("uploadText")}</p>
          <input ref={fileRef} type="file" accept=".lic,.json,.txt,application/json,text/plain" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
          <button className="btn-ghost w-full justify-center py-3" onClick={() => fileRef.current?.click()} disabled={!canUpload || busy}>
            <FileKey2 size={16} /> {busy ? "…" : t("chooseFile")}
          </button>
          <textarea className="input min-h-[70px] font-mono text-[11px]" placeholder={t("pastePh")} value={pasted} onChange={(e) => setPasted(e.target.value)} disabled={!canUpload || busy} />
          <button className="btn-primary w-full" onClick={() => install(pasted)} disabled={!canUpload || busy || pasted.trim().length < 20}>
            {t("activate")}
          </button>
          {!canUpload && <p className="text-[11px] text-muted">{t("ownerOnly")}</p>}
          {license.installationId && (
            <div className="rounded-xl border border-line p-3">
              <div className="mb-1 flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-muted">
                <Fingerprint size={13} /> {t("installationId")}
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate font-mono text-xs">{license.installationId}</code>
                <CopyButton text={license.installationId} />
              </div>
              <p className="mt-1 text-[11px] text-muted">{t("installationHint")}</p>
            </div>
          )}
          {msg && <p className={cn("rounded-lg border px-3 py-2 text-sm", msg.ok ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" : "border-red-500/30 bg-red-500/10 text-red-300")}>{msg.text}</p>}
        </div>

        <div className="card space-y-3 p-5">
          <div className="flex items-center gap-2 font-semibold">
            <ArrowUpCircle size={16} className="text-accent" /> {t("updateTitle")}
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-xs uppercase tracking-wide text-muted">{t("installedVersion")}</span>
            <span className="font-mono text-2xl leading-none" data-testid="app-version">{license.version ? `v${license.version}` : "—"}</span>
          </div>
          <p className="text-xs text-muted">{t("updateText")}</p>
          {(["update", "rollback"] as const).map((k) => (
            <div key={k} className="rounded-xl border border-line p-3">
              <div className="mb-1 text-[11px] uppercase tracking-wide text-muted">{t(`cmd.${k}`)}</div>
              <div className="flex items-center gap-2">
                <code className="flex-1 break-all font-mono text-xs">{k === "update" ? "./infra/update.sh pacote.tar.gz" : "./infra/update.sh --rollback"}</code>
                <CopyButton text={k === "update" ? "./infra/update.sh pacote.tar.gz" : "./infra/update.sh --rollback"} />
              </div>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <a className="btn-ghost" href={`/docs/update.${locale}.md`} target="_blank" rel="noopener noreferrer">
              <BookOpen size={15} /> {t("updateGuide")}
            </a>
            <Link className="btn-ghost" href="/tutorials?open=license-updates">
              {t("updateTutorial")}
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

function Info({ icon: Icon, label, children }: { icon: typeof Clock; label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-panel2/50 p-4">
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-muted">
        <Icon size={13} /> {label}
      </div>
      {children}
    </div>
  );
}
