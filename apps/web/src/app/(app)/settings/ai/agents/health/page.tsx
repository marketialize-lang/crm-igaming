"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { aiAgentsApi } from "@/lib/data";
import { useApp } from "@/components/providers";
import { PageTitle, Skeleton } from "@/components/ui";
import { QueryError } from "@/components/p2";

export default function AgentHealthPage() {
  const t = useTranslations("ai.agents");
  const { can, locale } = useApp();
  const query = useQuery({ queryKey: ["ai-agent-health"], queryFn: aiAgentsApi.health, enabled: can("settings.manage") });
  const latest = query.data?.agents.reduce((value, row) => row.checkedAt > value ? row.checkedAt : value, "") ?? "";
  const date = (value: string) => new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
  return <main className="space-y-5">
    <PageTitle title={t("healthTitle")} subtitle={t("healthSubtitle")} actions={<Link className="btn-ghost" href="/settings/ai/agents">{t("back")}</Link>} />
    {!can("settings.manage") ? <p className="text-muted">{t("permission")}</p> : query.isLoading ? <Skeleton className="h-24" /> : query.error ? <QueryError error={query.error} /> : <>
      <section className="card space-y-2 p-5"><h2 className="font-display text-xl">{t("healthResults")}</h2><p className="text-sm text-muted">{t("healthProvider")}</p><p className="text-sm">{t("lastCheck")}: {latest ? date(latest) : "—"}</p></section>
      <div className="grid gap-3 md:grid-cols-2">{query.data?.agents.map((agent) => <section className="card space-y-2 p-4" key={agent.kind}>
        <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">{t(agent.kind)}</h2><span className={agent.approved ? "text-up" : "text-red-300"}>{agent.approved ? t("healthApproved") : t("healthFailed")}</span></div>
        <p className="text-sm text-muted">{t("healthCases", { passed: agent.passed, total: agent.total })}</p>
        <p className="text-sm text-muted">{t("healthSafetyCases", { passed: agent.guardCasesPassed, total: agent.guardCasesTotal })}</p>
        <p className="text-xs text-muted">{date(agent.checkedAt)}</p>
      </section>)}</div>
    </>}
  </main>;
}
