"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useApp } from "./providers";
import { TempBadge, Empty } from "./ui";
import { usePlayerDrawer } from "./shell";
import { money } from "@/lib/format";

export function LiveFeed({ limit = 7 }: { limit?: number }) {
  const t = useTranslations("live");
  const { liveFeed, brands, locale, chinese, brandId } = useApp();
  const { openPlayer } = usePlayerDrawer();
  const [, force] = useState(0);
  useEffect(() => {
    const i = setInterval(() => force((x) => x + 1), 10_000);
    return () => clearInterval(i);
  }, []);
  const items = liveFeed.filter((x) => (x.msg.type === "player.updated" || x.msg.type === "player.created") && (!brandId || x.msg.card.brandId === brandId)).slice(0, limit);
  if (!items.length) return <Empty>{t("waiting")}</Empty>;
  return (
    <ul className="space-y-2">
      {items.map(({ id, at, msg }) => {
        if (msg.type !== "player.updated" && msg.type !== "player.created") return null;
        // Só mostra "Depositou" quando a API confirma um depósito (evita "total 0" em mudanças de temperatura).
        if (msg.type === "player.updated" && msg.depositConfirmed === false) return null;
        const c = msg.card;
        const brand = brands.find((b) => b.id === c.brandId)?.name ?? "";
        const secs = Math.round((Date.now() - at) / 1000);
        return (
          <li key={id} className="animate-fadein">
            <button onClick={() => openPlayer(c.id)} className="flex w-full items-center gap-2 rounded-xl bg-panel2 px-3 py-2 text-left text-xs hover:bg-[#25252c]">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-white">{c.name ?? c.externalId}</span>
                <span className="block truncate text-muted">
                  {msg.type === "player.created" ? t("registered", { brand }) : t("deposited", { brand, total: money(c.totalDeposited.amount, c.totalDeposited.currency, locale, { chinese }) })}
                </span>
              </span>
              {msg.type === "player.updated" ? <TempBadge t={msg.to} /> : <TempBadge t="novo" />}
              <span className="w-10 shrink-0 text-right text-[10px] text-muted">{secs < 60 ? t("secondsAgo", { n: secs }) : t("minutesAgo", { n: Math.floor(secs / 60) })}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
