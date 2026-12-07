"use client";
import { AiOperationsPanel } from "@/components/ai-workflows";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect, useState } from "react";
import { CheckCircle2, Gift, UserCog } from "lucide-react";
import { api4, ds, type QueueItem, type QueueOutcome } from "@/lib/data";
import { useApp } from "@/components/providers";
import { Empty, Modal, PageTitle, Skeleton, TempBadge } from "@/components/ui";
import { QueryError, ReadOnlyNote, Stat, Pill } from "@/components/p2";
import { useErrText, useFmt, useHas } from "@/components/money-common";
import { usePlayerDrawer } from "@/components/shell";
import { NextBestAction } from "@/components/next-best-action";
import { NextBestActionApprovals } from "@/components/next-best-action-approvals";
import { dateTimeInZone } from "@/lib/format";
import { dayInZone } from "@/components/period-filter";

const OUTCOMES: QueueOutcome[] = ["contatado", "sem_resposta", "nao_quis", "depositou", "nao_contatar_hoje"];

export default function QueuePage() {
  const t = useTranslations("queue");
  const has = useHas();
  const { user, brandId, brand } = useApp();
  const fmt = useFmt();
  const manager = has("teams.manage");
  const [agentId, setAgentId] = useState("");
  const agents = useQuery({ queryKey: ["agents"], queryFn: () => ds.listAgents(), enabled: manager });
  const userId = agentId || user.id;
  const timezone = agents.data?.find((agent) => agent.id === userId)?.timezone ?? user.timezone ?? brand?.settings.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
  const [queueDay, setQueueDay] = useState(() => dayInZone(timezone));
  useEffect(() => setQueueDay(dayInZone(timezone)), [timezone]);
  const q = useQuery({ queryKey: ["queue", userId, queueDay], queryFn: () => api4.queue(agentId || undefined, queueDay) });
  const queuePlayerIds = [...new Set(q.data?.sections.flatMap((section) => section.items.map((item) => item.player.id)) ?? [])];
  const playerIdsKey = queuePlayerIds.join(",");
  const nba = useQuery({ queryKey: ["next-best-actions", brandId, playerIdsKey], queryFn: () => api4.nextBestActions(brandId, 200, queuePlayerIds), enabled: !!q.data && queuePlayerIds.length > 0 });
  const recommendations = new Map((nba.data?.items ?? []).map((entry) => [entry.playerId, entry.recommendation]));
  const [outcomeFor, setOutcomeFor] = useState<QueueItem | null>(null);
  const [reassignFor, setReassignFor] = useState<QueueItem | null>(null);
  const d = q.data;

  return (
    <div>
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        actions={
          manager && (
            <select className="input w-auto" value={agentId} onChange={(e) => setAgentId(e.target.value)} aria-label={t("agent")}>
              <option value="">{t("mine")}</option>
              {(agents.data ?? []).filter((a) => a.id !== user.id).map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-[11px] text-muted">{t("date")}<input className="input w-auto" type="date" value={queueDay} onChange={(event) => setQueueDay(event.target.value)} /></label>
        <button className="btn-ghost" type="button" onClick={() => setQueueDay(dayInZone(timezone))}>{t("today")}</button>
      </div>
      <ReadOnlyNote />
      {brandId && <div className="mb-5"><AiOperationsPanel key={brandId} brandId={brandId} /></div>}
      <NextBestActionApprovals />
      {q.isLoading && <Skeleton className="h-60" />}
      {q.error && <QueryError error={q.error} />}
      {nba.error && <QueryError error={nba.error} />}
      {d && (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Stat label={t("total")} value={d.total} sub={d.day} />
            <Stat label={t("treated")} value={d.treated} sub={t("treatedPct", { p: Math.round(d.treatedPct ?? 0) })} accent />
            <Stat label={t("atStake")} value={fmt.money(d.sections.reduce((s, x) => s + x.items.filter((i) => i.status === "aberto").reduce((a, i) => a + Number(i.valueAtStakeBase), 0), 0), true)} sub={t("atStakeSub")} className="col-span-2 lg:col-span-1" />
          </div>
          <div className="space-y-5">
            {d.sections.map((s) => (
              <section key={s.section} className="card">
                <header className="flex items-center justify-between gap-3 border-b border-line/60 px-5 py-3">
                  <h2 className="font-display text-2xl leading-none">
                    {s.section}. {t(`section.${s.section}`)}
                  </h2>
                  <Pill tone={s.open ? "orange" : "green"}>{t("openOf", { open: s.open, count: s.count })}</Pill>
                </header>
                {s.items.length === 0 ? (
                  <div className="p-4"><Empty>{t("emptySection")}</Empty></div>
                ) : (
                  <ul className="divide-y divide-line/40">
                    {s.items.map((it) => (
                      <ItemRow key={it.id} it={it} canReassign={manager} timezone={timezone} recommendation={recommendations.get(it.player.id)} onOutcome={() => setOutcomeFor(it)} onReassign={() => setReassignFor(it)} />
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </>
      )}
      <OutcomeModal item={outcomeFor} onClose={() => setOutcomeFor(null)} />
      <ReassignModal item={reassignFor} agents={agents.data ?? []} onClose={() => setReassignFor(null)} />
    </div>
  );
}

function reasonDetail(args: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof args.days === "number") parts.push(`${args.days}d`);
  if (typeof args.hoursLeft === "number") parts.push(`${args.hoursLeft}h`);
  if (typeof args.count === "number") parts.push(`×${args.count}`);
  if (typeof args.score === "number") parts.push(`${args.score}`);
  return parts.join(" · ");
}

function ItemRow({ it, canReassign, timezone, recommendation, onOutcome, onReassign }: { it: QueueItem; canReassign: boolean; timezone: string; recommendation?: import("@/lib/data").NextBestActionRecommendation; onOutcome: () => void; onReassign: () => void }) {
  const t = useTranslations("queue");
  const has = useHas();
  const fmt = useFmt();
  const { openPlayer } = usePlayerDrawer();
  const { locale } = useApp();
  const done = it.status !== "aberto";
  const detail = reasonDetail(it.reason.args);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3" data-tour="queue-item">
      <button className="min-w-[160px] text-left" data-tour="queue-player" onClick={() => openPlayer(it.player.id)}>
        <div className="flex items-center gap-2 font-medium">
          {it.player.name ?? it.player.externalId}
          {it.isNew && <Pill tone="blue">{t("new")}</Pill>}
        </div>
        <div className="text-xs text-muted">{it.player.externalId} {it.player.phoneMasked ?? ""}</div>
      </button>
      <div className="w-full text-[11px] leading-5 text-muted">
        {t("registeredAt")}: <span className="text-white/80">{dateTimeInZone(it.player.registeredAt, locale, timezone)}</span>
        <span className="mx-2">·</span>{t("firstDepositAt")}: <span className="text-white/80">{dateTimeInZone(it.player.firstDepositAt, locale, timezone)}</span>
        <span className="mx-2">·</span>{t("lastDepositAt")}: <span className="text-white/80">{dateTimeInZone(it.player.lastDepositAt, locale, timezone)}</span>
        {it.player.daysSinceLastDeposit !== null && <><span className="mx-2">·</span>{t("daysWithoutDeposit", { n: it.player.daysSinceLastDeposit })}</>}
      </div>
      <TempBadge t={it.player.temperature} />
      <div className="min-w-[180px] flex-1 text-sm">
        <span>{t.has(`reason.${it.reason.code}`) ? t(`reason.${it.reason.code}`) : it.reason.code}</span>
        {detail && <span className="ml-2 text-xs text-muted">{detail}</span>}
      </div>
      <div className="text-right text-sm">
        <div className="font-display text-xl leading-none text-accent">{fmt.money(it.valueAtStakeBase, true)}</div>
        <div className="text-[11px] text-muted">{t("atStakeShort")}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {done ? (
          <Pill tone="green"><CheckCircle2 size={12} /> {t(`outcome.${it.status}`)}</Pill>
        ) : (
          <button className="btn-primary px-3 py-1.5 text-xs" data-tour="queue-outcome" onClick={onOutcome} disabled={!has("queue.read")}>
            {t("registerOutcome")}
          </button>
        )}
        {it.offerAllowed && !done && (
          <Link href="/campaigns" className="btn-ghost px-3 py-1.5 text-xs">
            <Gift size={13} /> {t("offer")}
          </Link>
        )}
        {canReassign && (
          <button className="btn-ghost px-3 py-1.5 text-xs" data-tour="queue-reassign" onClick={onReassign}>
            <UserCog size={13} /> {t("reassign")}
          </button>
        )}
      </div>
      {recommendation && <div className="w-full"><NextBestAction playerId={it.player.id} recommendation={recommendation} compact /></div>}
    </li>
  );
}

function OutcomeModal({ item, onClose }: { item: QueueItem | null; onClose: () => void }) {
  const t = useTranslations("queue");
  const tc = useTranslations("common");
  const errText = useErrText();
  const qc = useQueryClient();
  const [status, setStatus] = useState<QueueOutcome>("contatado");
  const [note, setNote] = useState("");
  const m = useMutation({
    mutationFn: () => api4.queueOutcome(item!.id, status, note.trim()),
    onSuccess: () => {
      setNote("");
      void qc.invalidateQueries({ queryKey: ["queue"] });
      onClose();
    },
  });
  return (
    <Modal open={!!item} onClose={onClose} title={t("registerOutcome")}>
      <div className="space-y-3">
        <p className="text-sm text-muted">{item?.player.name ?? item?.player.externalId}</p>
        <div className="grid gap-2">
          {OUTCOMES.map((o) => (
            <label key={o} className="flex cursor-pointer items-center gap-2 rounded-xl border border-line px-3 py-2 text-sm has-[:checked]:border-accent">
              <input type="radio" name="outcome" checked={status === o} onChange={() => setStatus(o)} className="accent-[#FF6A00]" />
              {t(`outcome.${o}`)}
            </label>
          ))}
        </div>
        {status === "depositou" && <p className="text-xs text-muted">{t("depositHint")}</p>}
        <textarea className="input" rows={2} placeholder={t("note")} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        {m.error && <p className="text-sm text-red-300">{errText(m.error)}</p>}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>{tc("cancel")}</button>
          <button className="btn-primary" onClick={() => m.mutate()} disabled={m.isPending}>{tc("save")}</button>
        </div>
      </div>
    </Modal>
  );
}

function ReassignModal({ item, agents, onClose }: { item: QueueItem | null; agents: { id: string; name: string }[]; onClose: () => void }) {
  const t = useTranslations("queue");
  const tc = useTranslations("common");
  const errText = useErrText();
  const qc = useQueryClient();
  const [to, setTo] = useState("");
  const m = useMutation({
    mutationFn: () => api4.queueReassign(item!.id, to),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["queue"] });
      onClose();
    },
  });
  return (
    <Modal open={!!item} onClose={onClose} title={t("reassign")}>
      <div className="space-y-3">
        <p className="text-sm text-muted">{item?.player.name ?? item?.player.externalId}</p>
        <select className="input" value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">{t("chooseAgent")}</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
        {m.error && <p className="text-sm text-red-300">{errText(m.error)}</p>}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>{tc("cancel")}</button>
          <button className="btn-primary" onClick={() => m.mutate()} disabled={!to || m.isPending}>{tc("save")}</button>
        </div>
      </div>
    </Modal>
  );
}
