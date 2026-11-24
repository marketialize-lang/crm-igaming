"use client";
import { useTranslations } from "next-intl";
import { PageTitle } from "@/components/ui";
import { useBrandFilter } from "@/components/p2";
import { WasteView } from "@/components/uplift";

export default function WastedBonusPage() {
  const t = useTranslations("uplift");
  const brandId = useBrandFilter();
  return (
    <div>
      <PageTitle title={t("waste.titleA")} accent={t("waste.titleB")} subtitle={t("waste.subtitle")} />
      <WasteView brandId={brandId} />
    </div>
  );
}
