"use client";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useApp } from "./providers";
import { Empty } from "./ui";

export function LiveFeed({ limit = 7 }: { limit?: number }) {
  const t = useTranslations("live");
  const { liveFeed, brands, brandId } = useApp();
  const [, force] = useState(0);
  useEffect(() => {
    const i = setInterval(() => force((x) => x + 1), 10_000);
    return () => clearInterval(i);
  }, []);
  const items = liveFeed.filter((x) => !brandId || x.brandId === brandId).slice(0, limit);
  if (!items.length) return <Empty>{t("waiting")}</Empty>;
  return (
    <ul className="space-y-2">
      {items.map(({ id, at, type, brandId: eventBrandId }) => {
        const brand = brands.find((b) => b.id === eventBrandId)?.name ?? "";
        const secs = Math.round((Date.now() - at) / 1000);
        return (
          <li key={id} className="animate-fadein">
            <div className="flex w-full items-center gap-2 rounded-xl bg-panel2 px-3 py-2 text-left text-xs">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-white">{brand || "—"}</span>
                <span className="block truncate text-muted">
                  {t(type === "registration" ? "eventRegistration" : "eventDeposit", { brand })}
                </span>
              </span>
              <span className="w-10 shrink-0 text-right text-[10px] text-muted">{secs < 60 ? t("secondsAgo", { n: secs }) : t("minutesAgo", { n: Math.floor(secs / 60) })}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
