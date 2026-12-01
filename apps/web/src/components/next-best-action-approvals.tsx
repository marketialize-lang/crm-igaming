"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Check, Clock3, X } from "lucide-react";
import type { Locale } from "@crm/shared/browser";
import { api4, type NextBestActionApproval } from "@/lib/data";
import { useApp } from "./providers";
import { useErrText, useHas } from "./money-common";
import { money } from "@/lib/format";
import { Empty } from "./ui";
import { usePlayerDrawer } from "./shell";

export function NextBestActionApprovals() {
  const t = useTranslations("nextBestAction.approval");
  const { locale, chinese, baseCurrency, user } = useApp();
  const can = useHas();
  const qc = useQueryClient();
  const errText = useErrText();
  const q = useQuery({ queryKey: ["next-best-action-approvals", "pending"], queryFn: () => api4.nextBestActionApprovals() });
  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "approved" | "rejected" }) => api4.decideNextBestActionApproval(id, decision),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["next-best-action-approvals"] });
    },
  });
  if (!can("queue.read")) return null;
  const items = q.data?.items ?? [];
  return (
    <section className="card mb-5 p-4" data-tour="next-best-action-approvals">
      <div className="flex items-center gap-2 font-display text-xl"><Clock3 size={17} className="text-accent" />{t("title")}</div>
      <p className="mt-1 text-xs text-muted">{t("hint")}</p>
      {q.error && <p role="alert" className="mt-3 text-sm text-red-300">{errText(q.error)}</p>}
      {decide.error && <p role="alert" className="mt-3 text-sm text-red-300">{errText(decide.error)}</p>}
      {q.isLoading ? <div className="mt-3 h-16 animate-pulse rounded-xl bg-panel" /> : items.length === 0 ? <div className="mt-3"><Empty>{t("empty")}</Empty></div> : (
        <ul className="mt-3 divide-y divide-line/50">
          {items.map((item) => <ApprovalRow key={item.id} item={item} locale={locale} chinese={chinese} baseCurrency={baseCurrency} canDecide={can("players.write")} isCreator={item.createdBy === user.id} busy={decide.isPending} onDecision={(decision) => decide.mutate({ id: item.id, decision })} />)}
        </ul>
      )}
    </section>
  );
}

function ApprovalRow({ item, locale, chinese, baseCurrency, canDecide, isCreator, busy, onDecision }: {
  item: NextBestActionApproval;
  locale: Locale;
  chinese: boolean;
  baseCurrency: string;
  canDecide: boolean;
  isCreator: boolean;
  busy: boolean;
  onDecision: (decision: "approved" | "rejected") => void;
}) {
  const t = useTranslations("nextBestAction.approval");
  const nt = useTranslations("nextBestAction");
  const actionT = useTranslations("nextBestAction.action");
  const { openPlayer } = usePlayerDrawer();
  const currency = item.currency || baseCurrency;
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-[180px] flex-1">
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <button type="button" className="text-left hover:text-accent" onClick={() => openPlayer(item.playerId)}>{item.playerName ?? t("player")}</button>
          <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[10px] text-accent">{actionT(item.action)}</span>
        </div>
        <p className="mt-1 text-xs text-muted">{t("summary", { expected: money(item.expectedIncrementalProfit, currency, locale, { chinese }), cost: money(item.cost, currency, locale, { chinese }) })}</p>
        {item.evidence && <p className="mt-1 text-[10px] text-muted">{nt("evidence", { treated: item.evidence.treated, control: item.evidence.control, days: item.evidence.daysObserved, date: item.evidence.computedDay ?? "—" })}</p>}
        <p className="mt-1 text-[10px] text-muted">{new Date(item.createdAt).toLocaleString(locale)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {isCreator && <span className="text-[10px] text-muted">{t("cannotApproveOwn")}</span>}
        <button type="button" className="btn-ghost px-2.5 py-1.5 text-xs" disabled={!canDecide || busy} onClick={() => onDecision("rejected")}><X size={13} /> {t("reject")}</button>
        <button type="button" className="btn-primary px-2.5 py-1.5 text-xs" disabled={!canDecide || isCreator || busy} onClick={() => onDecision("approved")}><Check size={13} /> {t("approve")}</button>
      </div>
    </li>
  );
}
