"use client";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useApp } from "@/components/providers";
import { useState } from "react";
import { PageTitle } from "@/components/ui";
import { useBrandFilter } from "@/components/p2";
import { AlertsTab, BonusTab, CohortTab, ConcentrationTab, PaymentsTab, RgTab, WithdrawalsTab } from "@/components/money-tabs";
import { cn } from "@/lib/cn";

const TABS = ["conc", "bonus", "pay", "wd", "cohort", "rg", "alerts"] as const;
type Tab = (typeof TABS)[number];

export default function MoneyPage() {
  const t = useTranslations("money");
  const cb = useTranslations("chargebacks");
  const { user } = useApp();
  const brandId = useBrandFilter();
  const [tab, setTab] = useState<Tab>("conc");
  return (
    <div>
      <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle")} />
      <div className="mb-5 flex gap-1 overflow-x-auto border-b border-line/60">
        {TABS.map((k) => (
          <button key={k} data-tour={`money-tab-${k}`} onClick={() => setTab(k)} className={cn("whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition", tab === k ? "border-accent text-accent" : "border-transparent text-muted hover:text-white")}>
            {t(`tabs.${k}`)}
          </button>
        ))}
        {user.permissions.includes("dashboard.read") && (
          <Link href="/money/chargebacks" className="whitespace-nowrap px-4 py-2.5 text-sm font-medium text-muted hover:text-white">{cb("title")}</Link>
        )}
      </div>
      {tab === "conc" && <ConcentrationTab brandId={brandId} />}
      {tab === "bonus" && <BonusTab brandId={brandId} />}
      {tab === "pay" && <PaymentsTab brandId={brandId} />}
      {tab === "wd" && <WithdrawalsTab brandId={brandId} />}
      {tab === "cohort" && <CohortTab brandId={brandId} />}
      {tab === "rg" && <RgTab brandId={brandId} />}
      {tab === "alerts" && <AlertsTab brandId={brandId} />}
    </div>
  );
}
