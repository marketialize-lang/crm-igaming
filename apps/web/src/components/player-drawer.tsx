"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { X, Eye, Plus, StickyNote, ArrowRightLeft, Wallet, UserPlus, Hourglass, MessagesSquare } from "lucide-react";
import Link from "next/link";
import { ChatThread } from "./chat-thread";
import { TEMPERATURE_COLORS, TEMPERATURE_ICONS, type PlayerDetail, type TimelineItem } from "@crm/shared/browser";
import { ds } from "@/lib/data";
import { useApp } from "./providers";
import { TempBadge, Skeleton } from "./ui";
import { SourceIcon, useUnits } from "./player-card";
import { PlayerWindows } from "./wa-economy";
import { money, duration, dateTime, sinceSeconds } from "@/lib/format";
import { cn } from "@/lib/cn";
import { NextBestAction } from "./next-best-action";

export function PlayerDrawer({ playerId, onClose }: { playerId: string | null; onClose: () => void }) {
  const t = useTranslations("player");
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["player", playerId], queryFn: () => ds.getPlayer(playerId!), enabled: !!playerId });

  useEffect(() => {
    if (!playerId) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    // atualiza a ficha aberta quando chega evento ao vivo desse jogador
    const live = (e: Event) => {
      const msg = (e as CustomEvent).detail;
      if (msg?.card?.id === playerId) qc.invalidateQueries({ queryKey: ["player", playerId] });
    };
    window.addEventListener("crm:player", live);
    return () => {
      window.removeEventListener("keydown", k);
      window.removeEventListener("crm:player", live);
    };
  }, [playerId, onClose, qc]);

  if (!playerId) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]" onClick={onClose}>
      <aside data-tour="player-drawer" className="h-full w-full max-w-xl overflow-y-auto border-l border-line bg-bg animate-slidein" onClick={(e) => e.stopPropagation()} aria-label={t("title")}>
        {!q.data ? (
          <div className="space-y-3 p-6">
            <Skeleton className="h-10 w-2/3" />
            <Skeleton className="h-28" />
            <Skeleton className="h-64" />
          </div>
        ) : (
          <Detail p={q.data} onClose={onClose} />
        )}
      </aside>
    </div>
  );
}

function Detail({ p, onClose }: { p: PlayerDetail; onClose: () => void }) {
  const t = useTranslations("player");
  const tc = useTranslations("card");
  const ts = useTranslations("source");
  const { locale, chinese, brands, can, baseCurrency } = useApp();
  const qc = useQueryClient();
  const units = useUnits();
  const [phone, setPhone] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [tag, setTag] = useState("");
  const [tab, setTab] = useState<"profile" | "chat">("profile");
  const cur = p.totalDeposited.currency;
  const brand = brands.find((b) => b.id === p.brandId);
  const color = TEMPERATURE_COLORS[p.temperature];

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["player", p.id] });
  };

  async function reveal() {
    try {
      setPhone((await ds.revealPhone(p.id)).phone);
    } catch {
      setPhone(t("noPermission"));
    }
  }
  async function saveNote() {
    if (!note.trim()) return;
    await ds.addNote(p.id, note.trim());
    setNote("");
    refresh();
  }
  async function addTag() {
    const v = tag.trim();
    if (!v || p.tags.includes(v)) return;
    await ds.patchPlayer(p.id, { tags: [...p.tags, v] });
    setTag("");
    refresh();
  }
  async function removeTag(v: string) {
    await ds.patchPlayer(p.id, { tags: p.tags.filter((x) => x !== v) });
    refresh();
  }

  const rhythmState = p.avgIntervalDays === null ? null : (p.overdueDays ?? 0) > 0.5 ? "late" : "ok";

  return (
    <div>
      <div className="relative border-b border-line/60 p-5" style={{ background: `linear-gradient(180deg, ${color}2e, transparent)` }}>
        <button onClick={onClose} className="absolute right-4 top-4 rounded-lg p-1.5 text-muted hover:bg-panel2 hover:text-white" aria-label="close">
          <X size={18} />
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <TempBadge t={p.temperature} size="md" />
          {p.locked && <span className="pill bg-accent/15 text-accent">{tc("locked")}</span>}
          {p.selfExcluded && <span className="pill bg-red-500/15 text-red-300">{tc("selfExcluded")}</span>}
          {p.incomplete && <span className="pill bg-yellow-500/15 text-yellow-300">{tc("incomplete")}</span>}
          <span className="text-xs text-muted">{t("inColumnFor", { v: duration(sinceSeconds(p.temperatureSince), units) })}</span>
        </div>
        <h2 className="mt-3 font-display text-4xl leading-none">{p.name ?? p.externalId}</h2>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span>{brand?.name}</span>
          <span>ID {p.externalId}</span>
          <span className="flex items-center gap-1">
            {phone ?? p.phoneMasked ?? "—"}
            {!phone && p.phoneMasked && can("players.read_full_phone") && (
              <button data-tour="player-reveal" onClick={reveal} className="ml-1 inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 text-[10px] hover:text-white" title={t("revealHelp")}>
                <Eye size={11} /> {t("revealPhone")}
              </button>
            )}
          </span>
        </div>
      </div>

      <div className="flex gap-1 border-b border-line/60 px-5 pt-3" role="tablist">
        {(["profile", "chat"] as const).map((k) => (
          <button key={k} role="tab" data-tour={`player-tab-${k}`} aria-selected={tab === k} onClick={() => setTab(k)} className={cn("-mb-px flex items-center gap-1.5 border-b-2 px-3 pb-2 text-sm", tab === k ? "border-accent text-white" : "border-transparent text-muted hover:text-white")}>
            {k === "chat" && <MessagesSquare size={14} />}
            {t(`tabs.${k}`)}
          </button>
        ))}
      </div>
      {tab === "chat" ? (
        <PlayerChat playerId={p.id} />
      ) : (
      <div className="space-y-5 p-5">
        {/* 4 numeros grandes */}
        <div className="grid grid-cols-2 gap-3" data-tour="player-stats">
          <Big label={t("totalDeposited")} value={money(p.totalDeposited.amount, cur, locale, { chinese })} accent />
          <Big label={t("depositCount")} value={String(p.depositCount)} />
          <Big label={t("ttfd")} value={duration(p.timeToFirstDepositSec, units)} />
          <Big label={t("daysWithout")} value={p.daysSinceLastDeposit === null ? "—" : String(p.daysSinceLastDeposit)} />
        </div>

        <NextBestAction playerId={p.id} />

        {/* Motor 1: lucro real do jogador (so quem tem permissao recebe o campo) */}
        {p.profit && p.profit.currency && (
          <div data-tour="player-profit" className="rounded-2xl border border-line bg-panel p-4">
            <div className="text-[11px] uppercase tracking-wide text-muted">{t("realProfit")}</div>
            <div className="mt-1 flex items-baseline gap-3">
              <span className={cn("font-display text-3xl leading-none", Number(p.profit.net30d) < 0 ? "text-red-300" : "text-up")}>{money(p.profit.net30d, p.profit.currency, locale, { chinese })}</span>
              <span className="text-xs text-muted">{t("realProfit30d")} · {t("realProfitTotal")} {money(p.profit.netTotal, p.profit.currency, locale, { chinese })}</span>
            </div>
          </div>
        )}

        {/* ritmo pessoal */}
        <div data-tour="player-rhythm" className={cn("rounded-2xl border p-4", rhythmState === "late" ? "border-accent/40 bg-accent/10" : "border-line bg-panel")}>
          <div className="text-xs uppercase tracking-wide text-muted">{t("rhythm")}</div>
          {p.avgIntervalDays === null ? (
            <p className="mt-1 text-sm">{t("rhythmUnknown")}</p>
          ) : (
            <p className="mt-1 text-sm">
              {t("rhythmValue", { days: p.avgIntervalDays })}{" "}
              {rhythmState === "late" ? <b className="text-accent">{t("overdueBy", { days: Math.round(p.overdueDays ?? 0) })}</b> : <b className="text-up">{t("onTime")}</b>}
            </p>
          )}
          <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
            <Mini label={t("risk")} value={`${p.riskScore}/100`} />
            <Mini label={t("revenueAtRisk")} value={money(p.revenueAtRiskBase, baseCurrency, locale, { chinese, compact: true })} />
            <Mini label={t("pendingDeposits")} value={String(p.pendingDeposits)} />
          </div>
        </div>

        {/* janelas de WhatsApp abertas (atendimento 24h / gratis 72h) e origem do anuncio */}
        <PlayerWindows playerId={p.id} />

        {/* historico de temperatura */}
        <div>
          <h3 className="mb-2 font-display text-xl leading-none">{t("temperatureHistory")}</h3>
          <TempStrip history={p.temperatureHistory} />
        </div>

        {/* dados */}
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-2xl border border-line bg-panel p-4 text-xs">
          <Row k={t("registeredAt")} v={dateTime(p.registeredAt, locale)} />
          <Row k={t("firstDeposit")} v={dateTime(p.firstDepositAt, locale)} />
          <Row k={t("lastDeposit")} v={dateTime(p.lastDepositAt, locale)} />
          <Row k={t("avgDeposit")} v={p.avgDeposit ? money(p.avgDeposit.amount, cur, locale, { chinese }) : "—"} />
          <Row k={t("totalWithdrawn")} v={money(p.totalWithdrawn.amount, cur, locale, { chinese })} />
          <Row k={t("deposits730")} v={`${p.deposits7d} / ${p.deposits30d}`} />
          <Row k={t("country")} v={`${p.country ?? "—"} · ${p.language ?? "—"}`} />
          <Row k={t("email")} v={p.email ? p.email.replace(/^(.).+(@.+)$/, "$1•••$2") : "—"} />
          <Row
            k={t("source")}
            v={
              <span className="flex items-center gap-1">
                <SourceIcon type={p.source.type} /> {p.source.label ?? ts(p.source.type)}
              </span>
            }
          />
          <Row k={t("consent")} v={p.marketingConsent.whatsapp ? "WhatsApp ✓" : "WhatsApp ✗"} />
          <Row k={t("assignee")} v={p.assignee?.name ?? "—"} />
          {Object.keys(p.utm).length > 0 && <Row k="UTM" v={Object.entries(p.utm).map(([k, v]) => `${k}=${v}`).join(" · ")} />}
        </div>

        {/* tags */}
        <div>
          <h3 className="mb-2 font-display text-xl leading-none">{t("tags")}</h3>
          <div className="flex flex-wrap items-center gap-1.5">
            {p.tags.map((x) => (
              <button key={x} className="chip hover:border-down/60 hover:text-down" onClick={() => removeTag(x)} title={t("removeTag")}>
                {x} <X size={10} />
              </button>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                addTag();
              }}
              className="flex items-center gap-1"
            >
              <input className="input w-28 py-1 text-xs" placeholder={t("addTag")} value={tag} onChange={(e) => setTag(e.target.value)} />
              <button className="btn-ghost px-2 py-1" aria-label={t("addTag")}>
                <Plus size={13} />
              </button>
            </form>
          </div>
        </div>

        {/* notas */}
        <div>
          <h3 className="mb-2 font-display text-xl leading-none">{t("notes")}</h3>
          <div className="flex gap-2">
            <input className="input" placeholder={t("notePlaceholder")} value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveNote()} />
            <button className="btn-primary" onClick={saveNote}>
              {t("addNote")}
            </button>
          </div>
        </div>

        {/* linha do tempo */}
        <div>
          <h3 data-tour="player-timeline" className="mb-3 font-display text-xl leading-none">{t("timeline")}</h3>
          <Timeline items={p.timeline} currency={cur} />
        </div>
      </div>
      )}
    </div>
  );
}

/** Aba Conversa da ficha: o mesmo historico da caixa de entrada (WhatsApp). */
function PlayerChat({ playerId }: { playerId: string }) {
  const t = useTranslations("player");
  const q = useQuery({ queryKey: ["player-conversation", playerId], queryFn: () => ds.playerConversation(playerId) });
  if (q.isLoading) return <Skeleton className="m-5 h-60" />;
  if (!q.data?.conversation)
    return (
      <div className="m-5 flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">
        <MessagesSquare size={22} />
        {t("noConversation")}
      </div>
    );
  return (
    <div className="flex h-[calc(100vh-230px)] flex-col">
      <ChatThread conversation={q.data.conversation} className="min-h-0 flex-1" />
      <Link href="/inbox" className="border-t border-line/60 px-5 py-2.5 text-center text-xs text-accent hover:underline">
        {t("openInbox")}
      </Link>
    </div>
  );
}

function Big({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-2xl border border-line bg-panel p-4">
      <div className="text-[11px] uppercase tracking-wide text-muted">{label}</div>
      <div className={cn("mt-1 font-display text-3xl leading-none", accent && "text-accent")}>{value}</div>
    </div>
  );
}
function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-black/25 px-2 py-2">
      <div className="text-[10px] text-muted">{label}</div>
      <div className="font-semibold">{value}</div>
    </div>
  );
}
function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] uppercase tracking-wide text-muted">{k}</div>
      <div className="truncate text-[#E4E4E8]">{v}</div>
    </div>
  );
}

function TempStrip({ history }: { history: PlayerDetail["temperatureHistory"] }) {
  const tt = useTranslations("temp");
  const { locale } = useApp();
  if (!history.length) return null;
  const start = new Date(history[0]!.at).getTime();
  const end = Date.now();
  const span = Math.max(1, end - start);
  return (
    <div>
      <div className="flex h-5 w-full overflow-hidden rounded-full border border-line">
        {history.map((h, i) => {
          const a = new Date(h.at).getTime();
          const b = i + 1 < history.length ? new Date(history[i + 1]!.at).getTime() : end;
          return <div key={i} title={`${tt(h.temperature)} · ${dateTime(h.at, locale)}`} style={{ width: `${Math.max(1.5, ((b - a) / span) * 100)}%`, background: TEMPERATURE_COLORS[h.temperature] }} />;
        })}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-muted">
        <span>{dateTime(history[0]!.at, locale)}</span>
        <span>{history.length > 1 ? history.slice(-4).map((h) => TEMPERATURE_ICONS[h.temperature]).join(" → ") : TEMPERATURE_ICONS[history[0]!.temperature]}</span>
      </div>
    </div>
  );
}

function Timeline({ items, currency }: { items: TimelineItem[]; currency: string }) {
  const t = useTranslations("timeline");
  const tt = useTranslations("temp");
  const { locale, chinese } = useApp();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 12);
  return (
    <ol className="relative space-y-3 border-l border-line pl-5">
      {shown.map((it, i) => {
        let icon = <Wallet size={13} />;
        let text: React.ReactNode = "";
        let color = "#5B8CFF";
        if (it.kind === "event") {
          if (it.type === "cadastro") {
            icon = <UserPlus size={13} />;
            text = `${t("cadastro")} ${it.summary}`;
            color = "#8A8F98";
          } else if (it.type === "deposito_iniciado") {
            icon = <Hourglass size={13} />;
            text = t("pending");
            color = "#FFC93C";
          } else {
            text = `${t(it.type === "deposito" ? "deposito" : "other")} · ${it.summary}`;
            color = "#22C55E";
          }
        } else if (it.kind === "temperature") {
          icon = <ArrowRightLeft size={13} />;
          text = it.from ? `${tt(it.from)} → ${tt(it.to)}${it.manual ? ` (${t("manual")})` : ""}` : tt(it.to);
          color = TEMPERATURE_COLORS[it.to];
        } else {
          icon = <StickyNote size={13} />;
          text = `${it.author}: ${it.text}`;
          color = "#FF6A00";
        }
        return (
          <li key={i} className="relative">
            <span className="absolute -left-[27px] top-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-line bg-panel" style={{ color }}>
              {icon}
            </span>
            <div className="flex items-start gap-2 text-xs">
              <span className="min-w-0 flex-1 text-[#E4E4E8]">{text}</span>
              {it.kind === "event" && it.amount && <span className="font-semibold">{money(it.amount.amount, it.amount.currency ?? currency, locale, { chinese })}</span>}
            </div>
            <div className="text-[10px] text-muted">{dateTime(it.at, locale)}</div>
          </li>
        );
      })}
      {items.length > 12 && !all && (
        <li>
          <button className="text-xs text-accent hover:underline" onClick={() => setAll(true)}>
            {t("showAll", { n: items.length })}
          </button>
        </li>
      )}
    </ol>
  );
}
