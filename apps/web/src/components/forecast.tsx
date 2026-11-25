"use client";
/** Simulador de lucro antes do disparo (campanha e regua) e "prometido x entregue" (lucro incremental medido pelo holdout). */
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Calculator, Save } from "lucide-react";
import { forecastApi, type Band, type DeliveredItem, type DeliveryStatus, type ForecastOut, type SimulateInput } from "@/lib/data";
import { Empty, Skeleton } from "./ui";
import { Field, Pill, QueryError, type Tone } from "./p2";
import { useErrText, useFmt, useHas } from "./money-common";
import { useApp } from "./providers";
import { cn } from "@/lib/cn";

const STATUS_TONE: Record<DeliveryStatus, Tone> = { aprendendo: "gray", dentro_da_faixa: "green", acima: "green", abaixo: "red", sem_previsao: "gray" };

/** "R$ 120 a R$ 900" com o esperado embaixo. */
function RangeCell({ band, money, label, strong }: { band: Band; money: (v: number) => string; label: string; strong?: boolean }) {
  return (
    <div className="rounded-2xl border border-line p-3">
      <div className="text-[11px] uppercase tracking-wide text-muted">{label}</div>
      <div className={cn("mt-1 tabular-nums", strong ? "font-display text-xl" : "text-base font-medium", strong && (band.p50 < 0 ? "text-down" : "text-up"))}>{money(band.p50)}</div>
      <div className="text-[11px] text-muted tabular-nums">{money(band.p10)} … {money(band.p90)}</div>
    </div>
  );
}

export function ForecastPanel({ brandId, kind = "campaign", automationId, filters, controlPct, bonusId, channel, askAudience }: {
  brandId: string; kind?: "campaign" | "journey"; automationId?: string | null; filters?: Record<string, unknown>; controlPct?: number; bonusId?: string | null; channel?: string;
  /** Regua nova (sem historico de entradas): pede o publico mensal esperado. */
  askAudience?: boolean;
}) {
  const t = useTranslations("forecast");
  const err = useErrText();
  const fmt = useFmt();
  const { locale } = useApp();
  const [bonusCost, setBonusCost] = useState("");
  const [msgCost, setMsgCost] = useState("");
  const [aud, setAud] = useState("");
  const [saved, setSaved] = useState(false);
  const n = (v: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(v);
  const body = (save: boolean): SimulateInput => ({
    ...(automationId ? { automationId } : { brandId }), kind, ...(filters ? { filters } : {}), ...(controlPct !== undefined ? { controlPct } : {}), bonusId: bonusId || null, ...(channel ? { channel } : {}),
    ...(bonusCost !== "" ? { bonusCostPerPlayer: Number(bonusCost) } : {}), ...(msgCost !== "" ? { messageCost: Number(msgCost) } : {}), ...(aud !== "" ? { audienceOverride: Math.round(Number(aud)) } : {}), ...(save ? { save: true } : {}),
  });
  const sim = useMutation({ mutationFn: (save: boolean) => forecastApi.simulate(body(save)), onSuccess: (_d, save) => setSaved(save) });
  const f: ForecastOut | undefined = sim.data;
  const has = useHas();
  const money = (v: number) => fmt.money(v);
  const basisTone = (b: string): Tone => (b === "prior" ? "yellow" : "green");

  return (
    <div className="rounded-2xl border border-line p-3" data-tour="forecast-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-display text-base">{t("title")}</div>
          <p className="text-[11px] text-muted">{t("subtitle")}</p>
        </div>
        <button type="button" className="btn-ghost" data-tour="forecast-run" onClick={() => sim.mutate(false)} disabled={sim.isPending || !has("profit.read")}>
          <Calculator size={14} /> {sim.isPending ? "…" : t("run")}
        </button>
      </div>

      <details className="mt-2 text-xs" data-tour="forecast-adjust">
        <summary className="cursor-pointer text-muted">{t("adjust")}</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <Field label={t("bonusCostOverride")} hint={t("bonusCostHint")}>
            <input className="input" type="number" min={0} step="0.01" value={bonusCost} onChange={(e) => setBonusCost(e.target.value)} placeholder={t("auto")} />
          </Field>
          <Field label={t("messageCostOverride")} hint={t("messageCostHint")}>
            <input className="input" type="number" min={0} step="0.01" value={msgCost} onChange={(e) => setMsgCost(e.target.value)} placeholder={t("auto")} />
          </Field>
          {(askAudience || (kind === "journey" && !automationId)) && (
            <Field label={t("audienceOverride")} hint={t("audienceHint")}>
              <input className="input" type="number" min={0} value={aud} onChange={(e) => setAud(e.target.value)} placeholder={t("auto")} />
            </Field>
          )}
        </div>
      </details>

      {sim.isError && <p className="mt-2 text-xs text-red-300">{err(sim.error)}</p>}
      {sim.isPending && <Skeleton className="mt-3 h-24" />}
      {f && !sim.isPending && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {f.weak ? <Pill tone="yellow">{t("weak")}</Pill> : <Pill tone="green">{t("fromHistory", { pct: f.result.coveragePct })}</Pill>}
            <span className="text-[11px] text-muted">{f.weak ? t("weakHint") : t("fromHistoryHint", { days: f.history.windowDays })}</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-2xl border border-line p-3">
              <div className="text-[11px] uppercase tracking-wide text-muted">{t("audience")}</div>
              <div className="mt-1 text-base font-medium tabular-nums">{t("treatedN", { n: n(f.audience.treated) })}</div>
              <div className="text-[11px] text-muted">{t("audienceDetail", { eligible: n(f.audience.eligible), control: f.audience.controlPct })}</div>
              <div className="text-[11px] text-yellow-200">{t("excluded", { n: n(f.audience.excluded) })}</div>
            </div>
            <RangeCell band={f.result.returners} money={n} label={t("returners")} />
            <RangeCell band={f.result.incrementalReturners} money={n} label={t("incReturners")} />
            <RangeCell band={f.result.deposits.value} money={money} label={t("deposits")} />
            <div className="rounded-2xl border border-line p-3">
              <div className="text-[11px] uppercase tracking-wide text-muted">{t("bonusCost")}</div>
              <div className="mt-1 text-base font-medium tabular-nums">{money(f.result.bonusCost.p50)}</div>
              <div className="text-[11px] text-muted">{f.offer.costPerPlayer === null ? t("offerCost.estimado") : t(`offerCost.${f.offer.costSource}`, { v: money(f.offer.costPerPlayer) })}</div>
              {f.offer.rtpAssumed && <div className="text-[11px] text-yellow-200">{t("rtpAssumed")}</div>}
            </div>
            <div className="rounded-2xl border border-line p-3">
              <div className="text-[11px] uppercase tracking-wide text-muted">{t("messageCost")}</div>
              <div className="mt-1 text-base font-medium tabular-nums">{money(f.result.messageCost)}</div>
              {f.messages.missing && <div className="text-[11px] text-yellow-200">{t("messageMissing")}</div>}
            </div>
          </div>
          <RangeCell band={f.result.netIncremental} money={money} label={t("netIncremental")} strong />
          <p className="text-[11px] text-muted">{t("rangeNote")}</p>

          {f.result.segments.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-xs">
                <thead>
                  <tr className="border-b border-line/60 text-[11px] uppercase tracking-wide text-muted">
                    <th className="py-2 text-left font-medium">{t("th.segment")}</th>
                    <th className="py-2 text-right font-medium">{t("th.audience")}</th>
                    <th className="py-2 text-left font-medium pl-3">{t("th.basis")}</th>
                    <th className="py-2 text-right font-medium">{t("th.net")}</th>
                  </tr>
                </thead>
                <tbody>
                  {f.result.segments.map((s) => (
                    <tr key={s.key} className="border-b border-line/30">
                      <td className="py-1.5">{s.key}</td>
                      <td className="py-1.5 text-right tabular-nums">{n(s.audience)}</td>
                      <td className="py-1.5 pl-3"><Pill tone={basisTone(s.basis)}>{t(`basis.${s.basis}`)}</Pill></td>
                      <td className="py-1.5 text-right tabular-nums">{money(s.p50)} <span className="text-muted">({money(s.p10)} … {money(s.p90)})</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {f.notes.length > 0 && <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-muted">{f.notes.map((x) => <li key={x}>{x}</li>)}</ul>}
          {automationId && (
            <div className="flex items-center gap-2">
              <button type="button" className="btn-ghost" onClick={() => sim.mutate(true)} disabled={sim.isPending || !has("profit.manage")}>
                <Save size={14} /> {t("saveAsPromise")}
              </button>
              {saved && <span className="text-[11px] text-up">{t("saved")}</span>}
              <span className="text-[11px] text-muted">{t("saveHint")}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Tabela "prometido x entregue": a previsao congelada contra o lucro incremental medido pelo holdout. */
export function DeliveredView({ brandId, automationId }: { brandId?: string; automationId?: string }) {
  const t = useTranslations("forecast.delivered");
  const fmt = useFmt();
  const q = useQuery({ queryKey: ["forecast-delivered", brandId, automationId], queryFn: () => forecastApi.delivered({ brandId, automationId }) });
  if (q.isError) return <QueryError error={q.error} />;
  if (q.isLoading) return <Skeleton className="h-24" />;
  const items: DeliveredItem[] = q.data?.items ?? [];
  if (!items.length) return <Empty>{t("empty")}</Empty>;
  return (
    <div className="card overflow-x-auto" data-tour="forecast-delivered">
      <table className="w-full text-sm" style={{ minWidth: 640 }}>
        <thead>
          <tr className="border-b border-line/60 text-[11px] uppercase tracking-wide text-muted">
            <th className="px-3 py-3 text-left font-medium">{t("name")}</th>
            <th className="px-3 py-3 text-right font-medium">{t("promised")}</th>
            <th className="px-3 py-3 text-right font-medium">{t("deliveredCol")}</th>
            <th className="px-3 py-3 text-right font-medium">{t("gap")}</th>
            <th className="px-3 py-3 text-left font-medium">{t("status")}</th>
          </tr>
        </thead>
        <tbody className="[&>tr]:border-b [&>tr]:border-line/40">
          {items.map((i) => (
            <tr key={i.automationId}>
              <td className="px-3 py-2.5">{i.name ?? i.automationId.slice(0, 8)} {i.weak && <Pill tone="yellow">{t("weak")}</Pill>}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{i.promised ? <>{fmt.money(i.promised.p50)} <span className="text-[11px] text-muted">({fmt.money(i.promised.p10)} … {fmt.money(i.promised.p90)})</span></> : "—"}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{i.delivered === null ? "—" : fmt.money(i.delivered)}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{i.gap === null ? "—" : fmt.money(i.gap)}</td>
              <td className="px-3 py-2.5"><Pill tone={STATUS_TONE[i.status]}>{t(`st.${i.status}`)}</Pill></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-3 pb-3 text-[11px] text-muted">{t("note")}</p>
    </div>
  );
}
