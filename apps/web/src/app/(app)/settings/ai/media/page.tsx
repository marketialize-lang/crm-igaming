"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { AiMediaStudio } from "@/components/ai-workflows";
import { useApp } from "@/components/providers";
import { PageTitle } from "@/components/ui";
import { Field } from "@/components/p2";
import { useState } from "react";

export default function MediaPage() {
  const t = useTranslations("ai.workflows");
  const agents = useTranslations("ai.agents");
  const { brands, brandId, can } = useApp();
  const [selected, select] = useState("");
  const house = selected || brandId || brands[0]?.id || "";
  return (
    <div className="space-y-4">
      <PageTitle title={t("mediaLibrary")} actions={<Link href="/settings/ai" className="btn-ghost">{agents("back")}</Link>} />
      {can("settings.manage") && house && <>
        <Field label={agents("brands")} className="max-w-xs">
          <select className="input" value={house} onChange={(event) => select(event.target.value)}>
            {brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
          </select>
        </Field>
        <AiMediaStudio key={house} brandId={house} />
      </>}
    </div>
  );
}
