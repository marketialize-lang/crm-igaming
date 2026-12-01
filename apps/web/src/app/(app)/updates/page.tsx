"use client";
import { BookOpen, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { PageTitle, CopyButton } from "@/components/ui";
import { useApp } from "@/components/providers";

export default function UpdatesPage() {
  const t = useTranslations("updates");
  const { license, locale } = useApp();
  const docLocale = locale;
  return <div className="space-y-5">
    <PageTitle title={t("title")} subtitle={t("subtitle")} />
    <section className="card space-y-4 p-5">
      <h2 className="font-display text-2xl text-accent">{t("promise")}</h2>
      <div className="flex items-center gap-3"><RefreshCw size={18} className="text-accent" /><span className="text-xs uppercase tracking-wide text-muted">{t("version")}</span><strong className="font-mono text-xl">{license?.version ? `v${license.version}` : "—"}</strong></div>
      <div className="space-y-2"><h3 className="font-semibold">{t("news")}</h3><p className="text-sm text-muted">{t("news")}: <a className="underline" href={`/docs/update.${docLocale}.md`} target="_blank" rel="noopener noreferrer">{t("guide")}</a></p></div>
      <div className="rounded-xl border border-line p-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><code className="font-mono text-sm">{t("command")}</code><CopyButton text={t("command")} /></div>
        <p className="mt-3 text-sm text-muted">{t("runHint")}</p>
        <p className="mt-2 text-xs text-muted">{t("rollback")}</p>
      </div>
      <div className="flex flex-wrap gap-2"><a href={`/docs/update.${docLocale}.md`} target="_blank" rel="noopener noreferrer" className="btn-ghost"><BookOpen size={15} />{t("guide")}</a><Link className="btn-ghost" href="/tutorials?open=license-updates">{t("tutorial")}</Link></div>
    </section>
  </div>;
}
