"use client";
import { useTranslations } from "next-intl";
import { PageTitle } from "@/components/ui";
import { useBrandFilter } from "@/components/p2";
import { DeliveredView } from "@/components/forecast";
import { ProofView } from "@/components/uplift";
import { GamificationProof } from "@/components/gamification-proof";

export default function ProfitProofPage() {
  const t = useTranslations("uplift");
  const brandId = useBrandFilter();
  return (
    <div>
      <PageTitle title={t("proof.titleA")} accent={t("proof.titleB")} subtitle={t("proof.subtitle")} />
      <ProofView brandId={brandId} />
      <DeliveredView brandId={brandId ?? ""} />
      <GamificationProof brandId={brandId ?? null} />
    </div>
  );
}
