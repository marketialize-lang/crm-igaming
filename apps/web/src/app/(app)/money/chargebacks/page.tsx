"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ChargebacksTab } from "@/components/money-tabs";
import { useBrandFilter } from "@/components/p2";
import { useApp } from "@/components/providers";
import { PageTitle } from "@/components/ui";

export default function ChargebacksPage() {
  const t = useTranslations("chargebacks");
  const brandId = useBrandFilter();
  const { user } = useApp();
  return (
    <div>
      <Link href="/money" className="mb-3 inline-block text-sm text-accent underline">{t("back")}</Link>
      <PageTitle title={t("title")} />
      {user.permissions.includes("dashboard.read") ? <ChargebacksTab brandId={brandId} /> : <p>{t("forbidden")}</p>}
    </div>
  );
}
