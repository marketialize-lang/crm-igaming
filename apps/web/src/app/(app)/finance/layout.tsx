"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageTitle, Empty } from "@/components/ui";
import { useApp } from "@/components/providers";
import { cn } from "@/lib/cn";
import { fin } from "@/lib/finance";

const TABS = [
  { href: "/finance", key: "summary" }, { href: "/finance/payables", key: "payables" }, { href: "/finance/receivables", key: "receivables" }, { href: "/finance/entries", key: "entries" },
  { href: "/finance/cashflow", key: "cashflow" }, { href: "/finance/dre", key: "dre" }, { href: "/finance/budget", key: "budget" }, { href: "/finance/recon", key: "recon" }, { href: "/finance/settings", key: "settings" },
];

export default function FinanceLayout({ children }: { children: ReactNode }) {
  const t = useTranslations("finance");
  const path = usePathname();
  const { user, locale } = useApp();
  const ok = (user.permissions as string[]).includes("finance.read");
  const cfg = useQuery({ queryKey: ["fin-config"], queryFn: fin.config, enabled: ok, staleTime: 60_000 });
  if (!ok) return <Empty>{t("noAccess")}</Empty>;
  return (
    <div>
      <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle")} />
      <p className="mb-4 rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-sm text-yellow-100" data-tour="fin-disclaimer">{cfg.data?.disclaimer?.[locale] ?? t("disclaimer")}</p>
      <div className="mb-5 flex overflow-x-auto border-b border-line/60">
        {TABS.map((x) => (
          <Link key={x.key} href={x.href} data-tour={`fin-tab-${x.key}`} className={cn("whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition", (x.href === "/finance" ? path === "/finance" : path.startsWith(x.href)) ? "border-accent text-accent" : "border-transparent text-muted hover:text-white")}>
            {t(`tab.${x.key}`)}
          </Link>
        ))}
      </div>
      {children}
    </div>
  );
}
