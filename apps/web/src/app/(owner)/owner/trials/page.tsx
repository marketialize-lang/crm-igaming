"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import type { Locale } from "@crm/shared/browser";
import { useState } from "react";
import { CalendarPlus, Database, Download, Plug, Trash2 } from "lucide-react";
import { ds, type VendorTrial } from "@/lib/data";
import { Modal, PageTitle, Skeleton } from "@/components/ui";
import { Pill, QueryError, Stat } from "@/components/p2";
import { dateTime, num } from "@/lib/format";
import { cn } from "@/lib/cn";

/** Painel do vendedor (instancia de teste hospedada): quem esta testando, quem ligou a casa de verdade, estender ou apagar. */
export default function TrialsPage() {
  const t = useTranslations("trials");
  const locale = useLocale() as Locale;
  const chinese = locale === "zh-CN";
  const q = useQuery({ queryKey: ["vendor-trials"], queryFn: () => ds.vendorTrials(), retry: false });
  const [extend, setExtend] = useState<VendorTrial | null>(null);
  const [purge, setPurge] = useState<VendorTrial | null>(null);
  const [filter, setFilter] = useState<"all" | "active" | "expired" | "real">("all");
  const list = (q.data ?? []).filter((x) => filter === "all" || (filter === "real" ? x.realBrandConnected : x.status === filter));
  const all = q.data ?? [];
  const active = all.filter((x) => x.status === "active");

  return (
    <div>
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        actions={
          <button className="btn-ghost" onClick={() => ds.vendorLeadsCsv()}>
            <Download size={15} /> {t("leadsCsv")}
          </button>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("kpi.active")} value={active.length} sub={t("kpi.total", { n: all.length })} accent />
        <Stat label={t("kpi.ending")} value={active.filter((x) => x.daysLeft <= 2).length} sub={t("kpi.endingSub")} />
        <Stat label={t("kpi.real")} value={all.filter((x) => x.realBrandConnected).length} sub={t("kpi.realSub")} />
        <Stat label={t("kpi.players")} value={num(all.reduce((s, x) => s + x.players, 0), locale, chinese)} sub={t("kpi.playersSub")} />
      </div>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {(["all", "active", "expired", "real"] as const).map((k) => (
          <button key={k} onClick={() => setFilter(k)} className={cn("chip", filter === k && "border-accent text-white")}>
            {t(`filter.${k}`)}
          </button>
        ))}
      </div>
      {q.isLoading && <Skeleton className="h-60" />}
      {q.error && <QueryError error={q.error} />}
      {q.data && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[880px] text-sm">
            <thead>
              <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">{t("col.company")}</th>
                <th className="px-2 py-3 font-medium">{t("col.start")}</th>
                <th className="px-2 py-3 font-medium">{t("col.ends")}</th>
                <th className="px-2 py-3 text-right font-medium">{t("col.players")}</th>
                <th className="px-2 py-3 font-medium">{t("col.status")}</th>
                <th className="px-5 py-3 text-right font-medium">{t("col.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((x) => (
                <tr key={x.tenantId} className="border-b border-line/40">
                  <td className="px-5 py-3">
                    <div className="font-medium">{x.company}</div>
                    <div className="text-[11px] text-muted">{[x.contactName, x.email, x.country, x.locale].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td className="px-2 py-3 text-xs">
                    <span className="flex items-center gap-1">
                      {x.starter === "connect" ? <Plug size={12} className="text-accent" /> : <Database size={12} className="text-muted" />}
                      {x.starter ? t(`starter.${x.starter}`) : "—"}
                    </span>
                    <div className="text-[11px] text-muted">{dateTime(x.createdAt, locale)}</div>
                  </td>
                  <td className="px-2 py-3 text-xs">
                    {dateTime(x.trialEndsAt, locale)}
                    <div className={cn("text-[11px]", x.status === "active" && x.daysLeft <= 2 ? "text-accent" : "text-muted")}>
                      {x.status === "active" ? t("daysLeft", { n: x.daysLeft }) : t("purgeOn", { date: dateTime(x.purgeAfter, locale) })}
                      {x.extendedDays > 0 && ` · ${t("extended", { n: x.extendedDays })}`}
                    </div>
                  </td>
                  <td className="px-2 py-3 text-right tabular-nums">{num(x.players, locale, chinese)}</td>
                  <td className="px-2 py-3">
                    <div className="flex flex-wrap gap-1">
                      <Pill tone={x.status === "active" ? "green" : "red"}>{t(`status.${x.status}`)}</Pill>
                      {x.realBrandConnected && <Pill tone="orange">{t("realBadge")}</Pill>}
                    </div>
                  </td>
                  <td className="px-5 py-3">
                    <div className="flex justify-end gap-1.5">
                      <button className="btn-ghost px-2.5 py-1 text-xs" onClick={() => setExtend(x)}>
                        <CalendarPlus size={13} /> {t("extend")}
                      </button>
                      <button className="btn-danger px-2.5 py-1 text-xs" onClick={() => setPurge(x)} aria-label={t("purge")}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.length === 0 && <div className="px-4 py-10 text-center text-sm text-muted">{t("empty")}</div>}
        </div>
      )}
      <p className="mt-3 text-[11px] text-muted">{t("privacy")}</p>
      {extend && <ExtendModal trial={extend} onClose={() => setExtend(null)} />}
      {purge && <PurgeModal trial={purge} onClose={() => setPurge(null)} />}
    </div>
  );
}

function ExtendModal({ trial, onClose }: { trial: VendorTrial; onClose: () => void }) {
  const t = useTranslations("trials");
  const tc = useTranslations("common");
  const qc = useQueryClient();
  const [days, setDays] = useState(7);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setError(null);
    if (!Number.isInteger(days) || days < 1 || days > 60) {
      setError(t("daysRange"));
      return;
    }
    try {
      await ds.vendorExtendTrial(trial.tenantId, days);
      qc.invalidateQueries({ queryKey: ["vendor-trials"] });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <Modal open onClose={onClose} title={t("extendTitle", { company: trial.company })}>
      <div className="space-y-3">
        <p className="text-xs text-muted">{t("extendText")}</p>
        <div className="flex flex-wrap gap-1.5">
          {[3, 7, 14, 30].map((d) => (
            <button key={d} onClick={() => setDays(d)} className={cn("chip", days === d && "border-accent text-white")}>
              +{t("days", { n: d })}
            </button>
          ))}
        </div>
        <label className="grid gap-1 text-xs text-muted">{t("customDays")}<input className="input w-36" type="number" inputMode="numeric" min={1} max={60} step={1} value={days} onChange={(event) => setDays(event.target.value === "" ? 0 : Number(event.target.value))} /></label>
        {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button className="btn-primary" onClick={submit}>
            <CalendarPlus size={14} /> {t("extend")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function PurgeModal({ trial, onClose }: { trial: VendorTrial; onClose: () => void }) {
  const t = useTranslations("trials");
  const tc = useTranslations("common");
  const qc = useQueryClient();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setError(null);
    try {
      await ds.vendorPurgeTrial(trial.tenantId);
      qc.invalidateQueries({ queryKey: ["vendor-trials"] });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <Modal open onClose={onClose} title={t("purgeTitle")}>
      <div className="space-y-3">
        <p className="text-sm text-muted">{t("purgeText", { company: trial.company })}</p>
        <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={trial.company} />
        {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button className="btn-danger" onClick={submit} disabled={typed.trim() !== trial.company}>
            <Trash2 size={14} /> {t("purge")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
