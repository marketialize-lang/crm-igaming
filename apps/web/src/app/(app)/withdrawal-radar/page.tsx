"use client";
import { useTranslations } from "next-intl";
import { PageTitle } from "@/components/ui";
import { useBrandFilter } from "@/components/p2";
import { RadarView } from "@/components/payout";

export default function WithdrawalRadarPage() {
  const t = useTranslations("payout");
  const brandId = useBrandFilter();
  return (
    <div>
      <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle")} />
      <RadarView brandId={brandId} />
    </div>
  );
}
