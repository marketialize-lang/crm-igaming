"use client";
import { useTranslations } from "next-intl";
import { PageTitle } from "@/components/ui";
import { useBrandFilter } from "@/components/p2";
import { MoneyQueueView } from "@/components/money-queue";

export default function MoneyQueuePage() {
  const t = useTranslations("moneyQueue");
  const brandId = useBrandFilter();
  return (
    <div>
      <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle")} />
      <MoneyQueueView brandId={brandId} />
    </div>
  );
}
