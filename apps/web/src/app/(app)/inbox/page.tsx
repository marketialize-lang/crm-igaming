"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { ArrowLeft, ExternalLink, Inbox as InboxIcon, LogOut, UserRound } from "lucide-react";
import { ds, type Conversation, type TeamKind } from "@/lib/data";
import { useApp } from "@/components/providers";
import { usePlayerDrawer } from "@/components/shell";
import { PageTitle, Skeleton, TempBadge } from "@/components/ui";
import { Pill, QueryError, ReadOnlyNote, useBrandFilter } from "@/components/p2";
import { ChatThread, looksLikeOptOut, windowOpen } from "@/components/chat-thread";
import { dateTimeInZone, money } from "@/lib/format";
import { cn } from "@/lib/cn";
import { PeriodFilter, usePeriodSelection, zonedEnd, zonedStart } from "@/components/period-filter";

type Scope = "all" | "mine" | "unassigned";

export default function InboxPage() {
  const t = useTranslations("inbox");
  const { user, locale, brand } = useApp();
  const brandId = useBrandFilter();
  const period = usePeriodSelection(brand?.settings.timezone ?? user.timezone);
  const [periodEnabled, setPeriodEnabled] = useState(false);
  const [scope, setScope] = useState<Scope>("all");
  const [team, setTeam] = useState<TeamKind | "">("");
  const [status, setStatus] = useState<"open" | "closed">("open");
  const [selected, setSelected] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["conversations", brandId, team, status, scope, periodEnabled, period.value.from, period.value.to, period.value.timezone],
    queryFn: () => ds.listConversations({
      brandId, team: team || undefined, status, mine: scope === "mine",
      ...(periodEnabled ? { from: zonedStart(period.value.from, period.value.timezone), to: zonedEnd(period.value.to, period.value.timezone) } : {}),
    }),
    refetchInterval: 10_000,
  });
  const list = useMemo(() => (q.data ?? []).filter((c) => scope !== "unassigned" || !c.assignee), [q.data, scope]);
  const current = list.find((c) => c.id === selected) ?? null;
  const unread = list.reduce((s, c) => s + c.unread, 0);

  return (
    <div>
      <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle", { n: unread })} />
      <ReadOnlyNote />
      <div className="mb-3 space-y-2">
        <label className="flex w-fit items-center gap-2 text-xs text-muted"><input type="checkbox" checked={periodEnabled} onChange={(event) => setPeriodEnabled(event.target.checked)} />{t("filterByLastMessagePeriod")}</label>
        {periodEnabled && <PeriodFilter value={period.value} onPreset={period.setPreset} onFrom={period.setFrom} onTo={period.setTo} onTimezone={period.setTimezone} onGrain={period.setGrain} showGrain={false} compact />}
      </div>
      <div className="card grid h-[calc(100vh-230px)] min-h-[520px] overflow-hidden md:grid-cols-[320px_1fr] xl:grid-cols-[340px_1fr_280px]">
        {/* lista */}
        <div className={cn("flex min-h-0 flex-col border-r border-line/60", current && "hidden md:flex")}>
          <div className="space-y-2 border-b border-line/60 p-3">
            <div className="flex gap-1">
              {(["all", "mine", "unassigned"] as const).map((k) => (
                <button key={k} onClick={() => setScope(k)} className={cn("flex-1 rounded-lg px-2 py-1.5 text-xs", scope === k ? "bg-white text-black" : "text-muted hover:bg-panel2 hover:text-white")}>
                  {t(`scope.${k}`)}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5">
              <select className="input py-1 text-xs" value={team} onChange={(e) => setTeam(e.target.value as TeamKind | "")}>
                <option value="">{t("allTeams")}</option>
                <option value="conversion">{t("team.conversion")}</option>
                <option value="retention">{t("team.retention")}</option>
              </select>
              <select className="input py-1 text-xs" value={status} onChange={(e) => setStatus(e.target.value as "open" | "closed")}>
                <option value="open">{t("status.open")}</option>
                <option value="closed">{t("status.closed")}</option>
              </select>
            </div>
            <div className="pt-1 text-[10px] text-muted">{t("visibleConversations", { n: list.length })}</div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {q.isLoading && <Skeleton className="m-3 h-40" />}
            {q.error && (
              <div className="p-3">
                <QueryError error={q.error} />
              </div>
            )}
            {list.map((c) => (
              <button key={c.id} onClick={() => setSelected(c.id)} className={cn("flex w-full gap-3 border-b border-line/40 px-3 py-3 text-left hover:bg-panel2/60", current?.id === c.id && "bg-accent/10")}>
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-panel2 text-xs font-bold">{(c.playerName ?? "?").slice(0, 1)}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{c.playerName ?? c.phoneMasked}</span>
                    <span className="ml-auto shrink-0 text-right text-[10px] text-muted">{dateTimeInZone(c.lastMessageAt, locale, period.value.timezone)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={cn("truncate text-xs", c.unread ? "text-white" : "text-muted")}>{c.lastText ?? c.phoneMasked ?? ""}</span>
                    {c.unread > 0 && <span className="ml-auto flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-accent px-1.5 text-[10px] font-bold text-black">{c.unread}</span>}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {c.temperature && <TempBadge t={c.temperature} />}
                    <span className="text-[10px] text-muted">{c.assignee?.name ?? t("noAssignee")}</span>
                    {(c.optOut || looksLikeOptOut(c.lastText ?? "")) && (
                      <Pill tone="red">
                        <LogOut size={10} /> {t("optOut")}
                      </Pill>
                    )}
                  </div>
                </div>
              </button>
            ))}
            {q.data && list.length === 0 && <div className="p-6 text-center text-sm text-muted">{t("empty")}</div>}
          </div>
        </div>

        {/* conversa */}
        {current ? (
          <div className="flex min-h-0 flex-col">
            <div className="flex items-center gap-3 border-b border-line/60 px-4 py-3">
              <button className="rounded-lg p-1 text-muted hover:text-white md:hidden" onClick={() => setSelected(null)} aria-label={t("back")}>
                <ArrowLeft size={18} />
              </button>
              <div className="min-w-0">
                <div className="truncate font-semibold">{current.playerName ?? current.phoneMasked}</div>
                <div className="text-[11px] text-muted">
                  {[current.phoneMasked, current.accountLabel, t(`team.${current.team}`)].filter(Boolean).join(" · ")}
                </div>
              </div>
              <Pill tone={windowOpen(current) ? "green" : "yellow"}>{windowOpen(current) ? t("window.open") : t("window.closed")}</Pill>
            </div>
            <ChatThread key={current.id} conversation={current} className="min-h-0 flex-1" />
          </div>
        ) : (
          <div className="hidden flex-col items-center justify-center gap-2 text-sm text-muted md:flex">
            <InboxIcon size={28} />
            {t("pick")}
          </div>
        )}

        {/* jogador */}
        <div className="hidden min-h-0 overflow-y-auto border-l border-line/60 xl:block">{current && <PlayerSide c={current} />}</div>
      </div>
    </div>
  );
}

function PlayerSide({ c }: { c: Conversation }) {
  const t = useTranslations("inbox");
  const tp = useTranslations("player");
  const { locale, chinese, user, can } = useApp();
  const { openPlayer } = usePlayerDrawer();
  const qc = useQueryClient();
  const p = useQuery({ queryKey: ["player", c.playerId], queryFn: () => ds.getPlayer(c.playerId!), enabled: !!c.playerId });
  const agentsQ = useQuery({ queryKey: ["agents"], queryFn: () => ds.listAgents() });
  const agents = useMemo(() => {
    const m = new Map<string, string>([[user.id, user.name]]);
    agentsQ.data?.forEach((x) => m.set(x.id, x.name));
    return [...m.entries()];
  }, [agentsQ.data, user]);

  async function assign(id: string) {
    await ds.assignConversation(c.id, id || null);
    qc.invalidateQueries({ queryKey: ["conversations"] });
  }

  return (
    <div className="space-y-4 p-4">
      <div>
        {c.temperature && <TempBadge t={c.temperature} size="md" />}
        <div className="mt-2 font-display text-2xl leading-none">{c.playerName ?? "—"}</div>
      </div>
      {p.data && (
        <div className="grid grid-cols-2 gap-2 text-center">
          <div className="rounded-xl bg-panel2/60 p-2">
            <div className="font-display text-lg leading-none text-accent">{money(p.data.totalDeposited.amount, p.data.totalDeposited.currency, locale, { chinese, compact: true })}</div>
            <div className="text-[10px] uppercase text-muted">{tp("totalDeposited")}</div>
          </div>
          <div className="rounded-xl bg-panel2/60 p-2">
            <div className="font-display text-lg leading-none">{p.data.depositCount}</div>
            <div className="text-[10px] uppercase text-muted">{tp("depositCount")}</div>
          </div>
          <div className="col-span-2 rounded-xl bg-panel2/60 p-2 text-xs text-muted">
            {tp("daysWithout")}: <b className="text-white">{p.data.daysSinceLastDeposit ?? "—"}</b>
          </div>
        </div>
      )}
      <div>
        <span className="label">
          <UserRound size={11} className="mr-1 inline" />
          {t("assignee")}
        </span>
        <select className="input" value={c.assignee?.id ?? ""} onChange={(e) => assign(e.target.value)} disabled={!can("players.write")}>
          <option value="">{t("noAssignee")}</option>
          {agents.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <button className="btn-ghost w-full" onClick={() => c.playerId && openPlayer(c.playerId)} disabled={!c.playerId}>
        <ExternalLink size={14} /> {t("openPlayer")}
      </button>
      <p className="text-[11px] text-muted">{t("privacy")}</p>
    </div>
  );
}
