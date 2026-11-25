"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageTitle } from "@/components/ui";
import { useApp } from "@/components/providers";
import { cn } from "@/lib/cn";
import { hr } from "@/lib/hr";

export default function HrLayout({ children }: { children: ReactNode }) {
  const t = useTranslations("hr");
  const path = usePathname();
  const { user, locale } = useApp();
  const perms = user.permissions as string[];
  const manage = perms.includes("hr.manage");
  const staff = manage || perms.includes("hr.team");
  const cfg = useQuery({ queryKey: ["hr-config"], queryFn: hr.config, enabled: staff, staleTime: 60_000 });
  const tabs = [
    { href: "/hr", key: "employees", show: staff },
    { href: "/hr/clock", key: "clock", show: true },
    { href: "/hr/schedules", key: "schedules", show: staff },
    { href: "/hr/timesheet", key: "timesheet", show: true },
    { href: "/hr/payroll", key: "payroll", show: true },
    { href: "/hr/settings", key: "settings", show: manage },
  ].filter((x) => x.show);
  const disclaimer = cfg.data?.disclaimer?.[locale] ?? t("disclaimer");
  return (
    <div>
      <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle")} />
      <p className="mb-4 rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-sm text-yellow-100" data-tour="hr-disclaimer">{disclaimer}</p>
      <div className="mb-5 flex overflow-x-auto border-b border-line/60">
        {tabs.map((x) => (
          <Link key={x.key} href={x.href} data-tour={`hr-tab-${x.key}`} className={cn("whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition", (x.href === "/hr" ? path === "/hr" : path.startsWith(x.href)) ? "border-accent text-accent" : "border-transparent text-muted hover:text-white")}>
            {t(`tab.${x.key}`)}
          </Link>
        ))}
      </div>
      {children}
    </div>
  );
}
