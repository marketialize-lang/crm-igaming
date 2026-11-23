"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { CircleHelp } from "lucide-react";
import { tutorialById, tutorialForPath } from "@/lib/tutorials";

/** Ajuda contextual "?": leva ao tutorial da pagina (pelo caminho) ou ao informado em `tutorial`. */
export function HelpButton({ tutorial }: { tutorial?: string }) {
  const t = useTranslations("tutorials");
  const pathname = usePathname();
  const tut = tutorial ? tutorialById(tutorial) : tutorialForPath(pathname);
  if (!tut) return null;
  return (
    <Link data-tour="help-button" href={`/tutorials?open=${tut.id}`} title={t("helpHere")} aria-label={t("helpHere")} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line text-muted transition hover:border-accent hover:text-accent">
      <CircleHelp size={17} />
    </Link>
  );
}
