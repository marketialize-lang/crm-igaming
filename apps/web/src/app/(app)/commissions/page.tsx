"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { CalendarCheck, Download, Lock, Receipt } from "lucide-react";
import { f3 } from "@/lib/data/fase3";
import { useApp } from "@/components/providers";
import { BrandTabs, useBrandForPage } from "@/components/brand-tabs";
import { Modal, PageTitle, Skeleton } from "@/components/ui";
import { QueryError, Stat } from "@/components/p2";
import { SealPill, StatementModal, StatusPill, useAdvanced, useErrText } from "@/components/influencers";
import { dateTime, money } from "@/lib/format";
import { cn } from "@/lib/cn";

/** Extratos de comissao por periodo: previa (aberto) ou guardados (fechado), com o fluxo pendente → aprovado → pago / contestado. */
export default function CommissionsPage() {
  const t = useTranslations("comm");
  const { locale, chinese, can } = useApp();
  const [brandId] = useBrandForPage();
  const advanced = useAdvanced();
  const err = useErrText();
  const qc = useQueryClient();
  const periods = useQuery({ queryKey: ["commission-periods", brandId], queryFn: () => f3.periods(brandId!), enabled: !!brandId });
  const [period, setPeriod] = useState<string | null>(null);
  const prev = (() => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - 1);
    return d.toISOString().slice(0, 7);
  })();
  const current = period ?? periods.data?.closed[0]?.period ?? periods.data?.open.period ?? null;
  const st = useQuery({ queryKey: ["period-statements", brandId, current], queryFn: () => f3.periodStatements(brandId!, current!), enabled: !!brandId && !!current });
  const [open, setOpen] = useState<{ id: string | null; influencerId: string } | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const closedSet = new Set(periods.data?.closed.map((c) => c.period));
  const options = [...new Set([periods.data?.open.period, prev, ...(periods.data?.closed.map((c) => c.period) ?? [])].filter(Boolean) as string[])].sort().reverse();
  const items = st.data?.items ?? [];
  const byCur = items.reduce<Record<string, number>>((m, x) => ((m[x.currency] = (m[x.currency] ?? 0) + Number(x.total)), m), {});
  const count = (s: string) => items.filter((x) => x.status === s).length;
  const isClosed = st.data?.status === "fechado";

  async function close() {
    setError(null);
    try {
      await f3.closePeriod(brandId!, current!);
      setConfirmClose(false);
      qc.invalidateQueries({ queryKey: ["commission-periods"] });
      qc.invalidateQueries({ queryKey: ["period-statements"] });
    } catch (e) {
      setError(err(e));
      setConfirmClose(false);
    }
  }

  return (
    <div>
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        actions={
          isClosed ? (
            <button className="btn-ghost" data-tour="commission-close" onClick={() => f3.payoutsCsv(brandId!, current!)} disabled={!can("influencers.pay") || count("aprovado") === 0}>
              <Download size={15} /> {t("payouts")}
            </button>
          ) : (
            <button className="btn-primary" data-tour="commission-close" onClick={() => setConfirmClose(true)} disabled={!can("influencers.approve") || !current || current === periods.data?.open.period}>
              <Lock size={15} /> {t("close", { p: current ?? "" })}
            </button>
          )
        }
      />
      <BrandTabs />
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {options.map((p) => (
          <button key={p} onClick={() => setPeriod(p)} className={cn("chip", current === p && "border-accent text-white")}>
            {closedSet.has(p) ? <Lock size={11} /> : <CalendarCheck size={11} />} {p}
          </button>
        ))}
        {periods.data && <span className="ml-2 text-[11px] text-muted">{t("autoClose", { p: periods.data.open.period, d: periods.data.open.autoCloseOn })}</span>}
      </div>
      {error && <p className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}

      {st.data && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label={t("kpi.total")} value={Object.entries(byCur).map(([c, v]) => money(v, c, locale, { chinese, compact: true })).join(" + ") || "—"} accent sub={isClosed ? t("kpi.closedAt", { d: dateTime(st.data.closedAt, locale) }) : t("kpi.preview")} />
          <Stat label={t("kpi.pending")} value={count("pendente") + count("previa")} />
          <Stat label={t("kpi.approved")} value={count("aprovado")} sub={t("kpi.approvedSub")} />
          <Stat label={t("kpi.paid")} value={count("pago")} sub={count("contestado") ? t("kpi.contested", { n: count("contestado") }) : undefined} />
        </div>
      )}
      {(periods.isLoading || st.isLoading) && <Skeleton className="h-60" />}
      {st.error && <QueryError error={st.error} />}
      {st.data && (
        <div className="card overflow-x-auto" data-tour="commission-statement">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">{t("col.influencer")}</th>
                <th className="px-2 py-3 font-medium">{t("col.number")}</th>
                <th className="px-2 py-3 text-right font-medium">NGR</th>
                <th className="px-2 py-3 text-right font-medium">FTD / {t("col.qualified")}</th>
                <th className="px-2 py-3 text-right font-medium">{t("col.adjust")}</th>
                <th className="px-2 py-3 text-right font-medium">{t("col.total")}</th>
                <th className="px-2 py-3 font-medium">{t("col.seal")}</th>
                <th className="px-5 py-3 font-medium">{t("col.status")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((x) => (
                <tr key={x.influencer.id} onClick={() => setOpen({ id: x.id, influencerId: x.influencer.id })} className="cursor-pointer border-b border-line/40 hover:bg-panel2/50">
                  <td className="px-5 py-3">
                    <div className="font-medium">{x.influencer.name}</div>
                    <div className="font-mono text-[11px] text-muted">{x.influencer.refId}</div>
                  </td>
                  <td className="px-2 py-3 font-mono text-xs text-muted">{x.number ?? "—"}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{money(x.resumo.ngr, x.currency, locale, { chinese, compact: true })}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{x.resumo.ftds} / {x.resumo.qualificados}</td>
                  <td className={cn("px-2 py-3 text-right tabular-nums", Number(x.resumo.ajustesNgr) !== 0 && "text-sky-300")}>{Number(x.resumo.ajustesNgr) !== 0 ? money(x.resumo.ajustesNgr, x.currency, locale, { chinese }) : "—"}</td>
                  <td className="px-2 py-3 text-right font-display text-xl tabular-nums text-accent">{money(x.total, x.currency, locale, { chinese })}</td>
                  <td className="px-2 py-3"><SealPill q={x.quality} locked={!advanced} /></td>
                  <td className="px-5 py-3"><StatusPill s={x.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {items.length === 0 && (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-muted">
              <Receipt size={22} />
              {t("empty")}
            </div>
          )}
        </div>
      )}
      <p className="mt-3 text-[11px] text-muted">{t("privacy")}</p>

      {open && current && <StatementModal id={open.id} influencerId={open.influencerId} period={current} onClose={() => setOpen(null)} />}
      <Modal open={confirmClose} onClose={() => setConfirmClose(false)} title={t("closeTitle", { p: current ?? "" })}>
        <p className="text-sm text-muted">{t("closeText")}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setConfirmClose(false)}>{t("cancel")}</button>
          <button className="btn-primary" onClick={close}><Lock size={14} /> {t("closeConfirm")}</button>
        </div>
      </Modal>
    </div>
  );
}
