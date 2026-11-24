"use client";
import { useTranslations } from "next-intl";
import { PageTitle } from "@/components/ui";
import { useBrandFilter } from "@/components/p2";
import { ProfitView } from "@/components/profit";

export default function ProfitPage() {
  const t = useTranslations("profit");
  const brandId = useBrandFilter();
  return (
    <div>
      <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle")} />
      <ProfitView brandId={brandId} />
    </div>
  );
}
