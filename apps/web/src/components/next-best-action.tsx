"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ArrowUpRight, ShieldAlert, Sparkles } from "lucide-react";
import { api4, type NextBestActionRecommendation } from "@/lib/data";
import { useApp } from "./providers";
import { useErrText, useHas } from "./money-common";
import { money } from "@/lib/format";
import { cn } from "@/lib/cn";

/** Uma proposta informativa; a ação sempre passa por aprovação humana e nunca envia diretamente. */
export function NextBestAction({ playerId, recommendation, compact = false }: {
  playerId: string;
  recommendation?: NextBestActionRecommendation;
  compact?: boolean;
}) {
  const t = useTranslations("nextBestAction");
  const { locale, chinese, baseCurrency } = useApp();
  const can = useHas();
  const queryClient = useQueryClient();
  const errText = useErrText();
  const q = useQuery({
    queryKey: ["next-best-action", playerId],
    queryFn: () => api4.nextBestAction(playerId),
    enabled: !recommendation,
  });
  const [result, setResult] = useState<"pending" | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const submit = useMutation({
    mutationFn: () => api4.nextBestActionApproval(playerId),
    onSuccess: () => {
      setResult("pending");
      setSubmitError(null);
      void queryClient.invalidateQueries({ queryKey: ["next-best-action-approvals"] });
    },
    onError: (error) => setSubmitError(errText(error)),
  });
  const data = recommendation ?? q.data?.recommendation;

  if (!recommendation && q.isLoading) return <div className="h-20 animate-pulse rounded-xl border border-line/60 bg-panel/50" aria-label={t("loading")} />;
  if (!recommendation && q.isError) return <div className="rounded-xl border border-line bg-panel px-3 py-2 text-xs text-muted">{t("unavailable")}</div>;
  if (!data) return null;

  const currency = data.currency || baseCurrency;
  const profitableAction = data.action === "message" || data.action === "offer";
  const canSubmit = data.reasonCode === "positive_proof" && profitableAction && can("players.write");
  const blocked = !!data.blockedReason;
  const expected = money(data.expectedIncrementalProfit, currency, locale, { chinese });
  const cost = money(data.cost, currency, locale, { chinese });
  return (
    <section className={cn("rounded-xl border p-3", blocked ? "border-yellow-500/30 bg-yellow-500/5" : "border-line bg-panel", compact && "text-xs")} aria-label={t("title")} data-tour="next-best-action">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {blocked ? <ShieldAlert size={15} className="shrink-0 text-yellow-300" /> : <Sparkles size={15} className="shrink-0 text-accent" />}
          <h3 className="font-medium">{t("title")}</h3>
        </div>
        <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", data.action === "none" ? "bg-panel2 text-muted" : blocked ? "bg-yellow-500/10 text-yellow-200" : "bg-accent/10 text-accent")}>
          {t(`action.${data.action}`)}
        </span>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">{blocked ? t(`blocked.${data.blockedReason}`) : t(`reason.${data.reasonCode}`)}</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-lg bg-bg/70 px-2.5 py-2">
          <div className="text-[10px] text-muted">{t("incremental")}</div>
          <div className={cn("mt-0.5 font-display text-lg tabular-nums", Number(data.expectedIncrementalProfit) > 0 ? "text-up" : Number(data.expectedIncrementalProfit) < 0 ? "text-red-300" : "text-muted")}>
            {expected}
          </div>
        </div>
        <div className="rounded-lg bg-bg/70 px-2.5 py-2">
          <div className="text-[10px] text-muted">{t("cost")}</div>
          <div className="mt-0.5 font-display text-lg tabular-nums">{cost}</div>
        </div>
      </div>
      {data.evidence && (
        <p className="mt-2 text-[10px] leading-relaxed text-muted">
          {t("evidence", { treated: data.evidence.treated, control: data.evidence.control, days: data.evidence.daysObserved, date: data.evidence.computedDay ?? "—" })}
        </p>
      )}
      {data.reasonCode === "positive_proof" && !blocked && data.action === "vip_call" && <p className="mt-2 text-[10px] text-muted">{t("callUnavailable")}</p>}
      {canSubmit && !result && (
        <button type="button" className="btn-ghost mt-3 w-full justify-center px-3 py-2 text-xs" disabled={submit.isPending} onClick={() => { setSubmitError(null); submit.mutate(); }}>
          <ArrowUpRight size={13} /> {submit.isPending ? t("submitting") : t("submit")}
        </button>
      )}
      {result && <p role="status" className="mt-3 rounded-lg border border-up/25 bg-up/5 px-2.5 py-2 text-xs text-up">{t("submitted")}</p>}
      {submitError && <p role="alert" className="mt-2 text-xs text-red-300">{submitError}</p>}
      {data.reasonCode === "positive_proof" && profitableAction && !can("players.write") && <p className="mt-2 text-[10px] text-muted">{t("readOnly")}</p>}
    </section>
  );
}
