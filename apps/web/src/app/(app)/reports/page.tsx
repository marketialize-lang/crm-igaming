"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import type { Locale } from "@crm/shared/browser";
import { api4, ds, type DailyReport, type Kpi, type ReportScope } from "@/lib/data";
import { useApp } from "@/components/providers";
import { CopyButton, Delta, Empty, PageTitle, Skeleton } from "@/components/ui";
import { Pill, QueryError, Stat } from "@/components/p2";
import { useErrText, useFmt } from "@/components/money-common";
import { dateDay, num } from "@/lib/format";

const SCOPES: ReportScope[] = ["all", "brand", "team", "agent"];
const LOCALES: Locale[] = ["pt-BR", "en", "zh-CN", "es"];

/** Seletor de escopo + id (casa, equipe ou atendente). */
function ScopePicker({ scope, scopeId, setScope, setScopeId }: { scope: ReportScope; scopeId: string; setScope: (s: ReportScope) => void; setScopeId: (s: string) => void }) {
  const t = useTranslations("reports");
  const { brands } = useApp();
  const teams = useQuery({ queryKey: ["teams-all"], queryFn: () => ds.listTeams(), enabled: scope === "team" });
  const agents = useQuery({ queryKey: ["agents"], queryFn: () => ds.listAgents(), enabled: scope === "agent" });
  const options = scope === "brand" ? brands.map((b) => ({ id: b.id, name: b.name })) : scope === "team" ? (teams.data ?? []).map((x) => ({ id: x.id, name: x.name })) : scope === "agent" ? (agents.data ?? []) : [];
  return (
    <>
      <select className="input w-auto" value={scope} onChange={(e) => { setScope(e.target.value as ReportScope); setScopeId(""); }} aria-label={t("scope")}>
        {SCOPES.map((s) => <option key={s} value={s}>{t(`scopes.${s}`)}</option>)}
      </select>
      {scope !== "all" && (
        <select className="input w-auto" value={scopeId} onChange={(e) => setScopeId(e.target.value)} aria-label={t("scopeId")}>
          <option value="">{scope === "agent" ? t("me") : t("choose")}</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      )}
    </>
  );
}

export default function ReportsPage() {
  const t = useTranslations("reports");
  const { locale: appLocale } = useApp();
  const [scope, setScope] = useState<ReportScope>("all");
  const [scopeId, setScopeId] = useState("");
  const [date, setDate] = useState("");
  const [reportLocale, setReportLocale] = useState<Locale>(appLocale);
  const ready = scope === "all" || scope === "agent" || !!scopeId;
  const q = useQuery({
    queryKey: ["report-daily", scope, scopeId, date, reportLocale],
    queryFn: () => api4.dailyReport(scope, scopeId || undefined, date || undefined, reportLocale),
    enabled: ready,
  });
  const [shown, setShown] = useState<DailyReport | null>(null);
  const report = shown ?? q.data ?? null;

  return (
    <div>
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        actions={
          <>
            <ScopePicker scope={scope} scopeId={scopeId} setScope={(s) => { setShown(null); setScope(s); }} setScopeId={(s) => { setShown(null); setScopeId(s); }} />
            <input type="date" className="input w-auto" value={date} onChange={(e) => { setShown(null); setDate(e.target.value); }} aria-label={t("date")} />
            <select className="input w-auto" value={reportLocale} onChange={(e) => { setShown(null); setReportLocale(e.target.value as Locale); }} aria-label={t("language")}>
              {LOCALES.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </>
        }
      />
      {!ready && <Empty>{t("pickScope")}</Empty>}
      {ready && q.isLoading && <Skeleton className="h-60" />}
      {ready && q.error && <QueryError error={q.error} />}
      {report && <ReportView r={report} onBack={shown ? () => setShown(null) : undefined} />}
      <div className="mt-6 grid gap-5 xl:grid-cols-2">
        <History onOpen={setShown} />
        <Subscriptions />
      </div>
    </div>
  );
}

function KpiCard({ label, k, money }: { label: string; k: Kpi; money?: boolean }) {
  const t = useTranslations("reports");
  const fmt = useFmt();
  const { locale, chinese } = useApp();
  const v = k.value === null ? "—" : money ? fmt.money(k.value, true) : num(Number(k.value), locale, chinese);
  return (
    <Stat
      label={label}
      value={v}
      sub={
        <span className="flex flex-wrap items-center gap-1.5">
          <Delta value={k.vsYesterdayPct === null ? null : Number(k.vsYesterdayPct)} /> {t("vsYesterday")}
          <Delta value={k.vsLastWeekPct === null ? null : Number(k.vsLastWeekPct)} /> {t("vsLastWeek")}
        </span>
      }
    />
  );
}

function ReportView({ r, onBack }: { r: DailyReport; onBack?: () => void }) {
  const t = useTranslations("reports");
  const fmt = useFmt();
  const { locale, brands } = useApp();
  const k = r.kpis;
  const scopeName = r.scopeLabel || (r.scope === "brand" ? brands.find((b) => b.id === r.scopeId)?.name : null) || t(`scopes.${r.scope}`);
  return (
    <div className="space-y-5" data-tour="report-body">
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
        <Pill tone="orange">{dateDay(r.date, locale)}</Pill>
        <Pill tone="gray">{scopeName}</Pill>
        <span>{r.timezone} · {r.currency}</span>
        {onBack && <button className="btn-ghost px-3 py-1 text-xs" onClick={onBack}>{t("backToToday")}</button>}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label={t("kpi.deposits")} k={k.deposits} money />
        <KpiCard label={t("kpi.depositCount")} k={k.depositCount} />
        <KpiCard label={t("kpi.ftd")} k={k.ftd} />
        <KpiCard label={t("kpi.secondDeposits")} k={k.secondDeposits} />
        <KpiCard label={t("kpi.withdrawals")} k={k.withdrawals} money />
        <KpiCard label={t("kpi.ngr")} k={k.ngr} money />
        <KpiCard label={t("kpi.registrations")} k={k.registrations} />
        <Stat label={t("kpi.atRisk")} value={fmt.money(r.revenueAtRiskBase, true)} accent />
      </div>
      <div className="card p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="font-display text-xl">{t("readyText")}</h3>
          <CopyButton text={r.text} />
        </div>
        <pre className="whitespace-pre-wrap rounded-xl bg-[#101013] p-3 text-sm leading-relaxed text-[#ECECEF]">{r.text}</pre>
      </div>
      {r.agents.length > 0 && (
        <div className="card p-4">
          <h3 className="mb-2 font-display text-xl">{t("agents")}</h3>
          <ul className="divide-y divide-line/40 text-sm">
            {r.agents.map((a) => (
              <li key={a.agent.id} className="flex justify-between py-2"><span>{a.agent.name ?? "—"}</span><span>{a.attributedDeposits} · {fmt.money(a.attributedBase)}</span></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function History({ onOpen }: { onOpen: (r: DailyReport) => void }) {
  const t = useTranslations("reports");
  const { locale } = useApp();
  const q = useQuery({ queryKey: ["report-history"], queryFn: () => api4.reportHistory() });
  return (
    <div className="card p-4" data-tour="report-history">
      <h3 className="mb-2 font-display text-xl">{t("history")}</h3>
      {q.isLoading ? <Skeleton className="h-24" /> : q.error ? <QueryError error={q.error} /> : (q.data?.items.length ?? 0) === 0 ? <Empty>{t("noHistory")}</Empty> : (
        <ul className="max-h-80 divide-y divide-line/40 overflow-auto text-sm">
          {q.data!.items.map((h) => (
            <li key={h.id}>
              <button className="flex w-full items-center justify-between gap-2 py-2 text-left hover:text-accent" onClick={() => onOpen(h.content)}>
                <span>{dateDay(h.date, locale)}</span>
                <span className="text-xs text-muted">{t(`scopes.${h.scope}`)} · {h.locale}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Subscriptions() {
  const t = useTranslations("reports");
  const errText = useErrText();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["report-subs"], queryFn: () => api4.subscriptions() });
  const [scope, setScope] = useState<ReportScope>("all");
  const [scopeId, setScopeId] = useState("");
  const [hour, setHour] = useState(9);
  const [loc, setLoc] = useState<"" | Locale>("");
  const refresh = () => void qc.invalidateQueries({ queryKey: ["report-subs"] });
  const add = useMutation({
    mutationFn: () => api4.subscribe({ scope, scopeId: scopeId || null, hour, locale: loc || null }),
    onSuccess: refresh,
  });
  const del = useMutation({ mutationFn: (id: string) => api4.unsubscribe(id), onSuccess: refresh });
  const canAdd = scope === "all" || scope === "agent" || !!scopeId;
  return (
    <div className="card p-4" data-tour="report-subs">
      <h3 className="mb-1 font-display text-xl">{t("subs")}</h3>
      <p className="mb-3 text-xs text-muted">{t("subsHint")}</p>
      {q.error ? <QueryError error={q.error} /> : (q.data ?? []).length === 0 ? <Empty>{t("noSubs")}</Empty> : (
        <ul className="mb-3 divide-y divide-line/40 text-sm">
          {(q.data ?? []).map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2 py-2">
              <span>{t(`scopes.${s.scope}`)} · {String(s.hour).padStart(2, "0")}:00 · {s.locale ?? t("userLanguage")}</span>
              <button className="rounded-lg p-1.5 text-muted hover:bg-panel2 hover:text-red-300" onClick={() => del.mutate(s.id)} aria-label={t("remove")}><Trash2 size={15} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-line/60 pt-3">
        <ScopePicker scope={scope} scopeId={scopeId} setScope={setScope} setScopeId={setScopeId} />
        <select className="input w-auto" value={hour} onChange={(e) => setHour(Number(e.target.value))} aria-label={t("hour")}>
          {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
        </select>
        <select className="input w-auto" value={loc} onChange={(e) => setLoc(e.target.value as "" | Locale)} aria-label={t("language")}>
          <option value="">{t("userLanguage")}</option>
          {LOCALES.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        <button className="btn-primary" disabled={!canAdd || add.isPending} onClick={() => add.mutate()}>{t("subscribe")}</button>
      </div>
      {(add.error || del.error) && <p className="mt-2 text-sm text-red-300">{errText(add.error ?? del.error)}</p>}
    </div>
  );
}
