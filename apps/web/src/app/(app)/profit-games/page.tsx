"use client";
import { useTranslations } from "next-intl";
import { PageTitle } from "@/components/ui";
import { useBrandFilter } from "@/components/p2";
import { GamesView } from "@/components/games";

export default function ProfitGamesPage() {
  const t = useTranslations("games");
  const brandId = useBrandFilter();
  return (
    <div>
      <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle")} />
      <GamesView brandId={brandId} />
    </div>
  );
}
