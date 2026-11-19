"use client";
import { useTranslations } from "next-intl";
import { Lock, MoreHorizontal, Megaphone, UserRound, Leaf, HelpCircle, ShieldOff } from "lucide-react";
import { useState } from "react";
import { BOARD_ORDER, TEMPERATURE_COLORS, TEMPERATURE_ICONS, type PlayerCard as Card, type Temperature } from "@crm/shared/browser";
import { useApp } from "./providers";
import { money, duration, sinceSeconds } from "@/lib/format";
import { cn } from "@/lib/cn";

const TIER: Record<NonNullable<Card["valueTier"]>, string> = {
  bronze: "bg-[#8C5A2B]/30 text-[#E0A06A]",
  prata: "bg-white/10 text-[#D7DAE0]",
  ouro: "bg-[#E8B54A]/20 text-[#F5C95C]",
  diamante: "bg-[#5BC0FF]/20 text-[#8FD6FF]",
};

export function SourceIcon({ type, size = 12 }: { type: Card["source"]["type"]; size?: number }) {
  if (type === "influencer") return <UserRound size={size} />;
  if (type === "ad") return <Megaphone size={size} />;
  if (type === "organic") return <Leaf size={size} />;
  return <HelpCircle size={size} />;
}

export function useUnits() {
  const tu = useTranslations("units");
  return { d: tu("d"), h: tu("h"), min: tu("min"), s: tu("s") };
}

export function PlayerCardView({
  card,
  onOpen,
  onMove,
  flash,
  dragging,
}: {
  card: Card;
  onOpen: () => void;
  onMove: (to: Temperature, lock: boolean) => void;
  flash?: boolean;
  dragging?: boolean;
}) {
  const t = useTranslations("card");
  const tt = useTranslations("temp");
  const ttier = useTranslations("tier");
  const ts = useTranslations("source");
  const { locale, chinese } = useApp();
  const units = useUnits();
  const [menu, setMenu] = useState(false);
  const color = TEMPERATURE_COLORS[card.temperature];
  const fire = card.temperature === "pegando_fogo";

  return (
    <div
      className={cn(
        "group relative overflow-hidden rounded-2xl border border-line/70 bg-panel2 text-left transition hover:border-[#3a3a44]",
        flash && "animate-flash",
        fire && "animate-fire",
        dragging && "rotate-2 opacity-90 shadow-2xl",
        card.selfExcluded && "opacity-60",
      )}
      style={{ ["--flash" as string]: color }}
    >
      <div className="h-1 w-full" style={{ background: color }} />
      <div className="p-3" role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()}>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-semibold text-white">{card.name ?? card.externalId}</span>
              {card.locked && <Lock size={12} className="shrink-0 text-accent" aria-label={t("locked")} />}
            </div>
            <div className="truncate text-[11px] text-muted">
              {card.phoneMasked ?? "—"} · {card.externalId}
            </div>
          </div>
          {card.valueTier && <span className={cn("pill shrink-0 uppercase", TIER[card.valueTier])}>{ttier(card.valueTier)}</span>}
          <button
            className="-mr-1 -mt-1 rounded-lg p-1 text-muted opacity-70 hover:bg-panel hover:text-white group-hover:opacity-100"
            onClick={(e) => {
              e.stopPropagation();
              setMenu((m) => !m);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={t("moveTo")}
          >
            <MoreHorizontal size={16} />
          </button>
        </div>

        <div className="mt-2 flex items-baseline gap-2">
          <span className="font-display text-2xl leading-none">{money(card.totalDeposited.amount, card.totalDeposited.currency, locale, { chinese })}</span>
          <span className="text-[11px] text-muted">{t("deposits", { count: card.depositCount })}</span>
        </div>

        <div className="mt-2 flex flex-wrap gap-1">
          {card.incomplete && <span className="pill bg-yellow-500/15 text-yellow-300">{t("incomplete")}</span>}
          {card.selfExcluded && (
            <span className="pill bg-red-500/15 text-red-300">
              <ShieldOff size={10} /> {t("selfExcluded")}
            </span>
          )}
          {card.timeToFirstDepositSec !== null && <span className="pill bg-white/5 text-[#C9CBD1]">{t("ttfd", { v: duration(card.timeToFirstDepositSec, units) })}</span>}
          {card.daysSinceLastDeposit !== null && <span className="pill bg-white/5 text-[#C9CBD1]">{t("daysWithout", { days: card.daysSinceLastDeposit })}</span>}
          {card.overdueDays !== null && card.overdueDays > 0.5 && card.temperature !== "pegando_fogo" && (
            <span className="pill bg-accent/15 text-accent">{t("overdue", { days: Math.round(card.overdueDays) })}</span>
          )}
          {card.depositCount === 0 && card.registeredAt && <span className="pill bg-white/5 text-[#C9CBD1]">{t("registeredAgo", { v: duration(sinceSeconds(card.registeredAt), units) })}</span>}
        </div>

        <div className="mt-2.5 flex items-center gap-2 border-t border-line/60 pt-2 text-[10.5px] text-muted">
          <span className="flex min-w-0 items-center gap-1 truncate">
            <SourceIcon type={card.source.type} />
            <span className="truncate">{card.source.label ?? ts(card.source.type)}</span>
          </span>
          <span className="ml-auto shrink-0">{t("inColumn", { v: duration(sinceSeconds(card.temperatureSince), units) })}</span>
          {card.riskScore >= 50 && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-down" title={t("risk", { n: card.riskScore })} />}
        </div>
      </div>

      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(false)} onPointerDown={(e) => e.stopPropagation()} />
          <div className="absolute right-2 top-9 z-50 w-48 rounded-xl border border-line bg-panel p-1 shadow-2xl" onPointerDown={(e) => e.stopPropagation()}>
            <div className="px-2 py-1 text-[10px] uppercase tracking-wide text-muted">{t("moveTo")}</div>
            {BOARD_ORDER.filter((x) => x !== card.temperature).map((x) => (
              <button
                key={x}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-panel2"
                onClick={() => {
                  setMenu(false);
                  onMove(x, true);
                }}
              >
                <span>{TEMPERATURE_ICONS[x]}</span> {tt(x)}
              </button>
            ))}
            {card.locked && (
              <button
                className="mt-1 flex w-full items-center gap-2 rounded-lg border-t border-line px-2 py-1.5 text-left text-xs text-accent hover:bg-panel2"
                onClick={() => {
                  setMenu(false);
                  onMove(card.temperature, false);
                }}
              >
                {t("unlock")}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
