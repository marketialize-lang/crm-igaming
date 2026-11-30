"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { useAiError } from "@/components/ai";
import { useApp } from "@/components/providers";
import { QueryError } from "@/components/p2";
import { PageTitle, Skeleton } from "@/components/ui";
import { aiSupervisorApi } from "@/lib/data";

export default function SupervisorPage() {
  const t = useTranslations("ai.supervisor");
  const f = useFormatter();
  const { can } = useApp();
  const mayManage = can("settings.manage");
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ["ai-supervisor"], queryFn: aiSupervisorApi.overview, enabled: mayManage, refetchInterval: 30_000 });
  const pause = useMutation({
    mutationFn: (paused: boolean) => aiSupervisorApi.pause(paused),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ai-supervisor"] }),
  });
  const error = useAiError();
  const d = data.data;
  return (
    <div className="space-y-5">
      <PageTitle title={t("title")} subtitle={t("subtitle")} actions={<Link className="btn-ghost" href="/settings/ai/agents">{t("back")}</Link>} />
      {!mayManage ? <p className="text-muted">{t("permission")}</p> : (
        <>
          {data.isLoading && <Skeleton className="h-24" />}
          {data.error && <QueryError error={data.error} />}
          {d && (
            <section className={`card flex flex-wrap items-center justify-between gap-4 p-5 ${d.paused ? "ring-2 ring-red-400/60" : ""}`} data-tour="ai-supervisor-pause">
              <div>
                <h2 className="font-display text-xl">{d.paused ? t("pausedTitle") : t("runningTitle")}</h2>
                <p className="text-sm text-muted">{d.paused ? t("pausedText", { at: d.pausedAt ? f.dateTime(new Date(d.pausedAt), { dateStyle: "short", timeStyle: "short" }) : "" }) : t("runningText")}</p>
                <p className="mt-1 text-sm">{t("pending", { n: d.pendingApprovals })} · <Link className="underline" href="/settings/ai">{t("openQueue")}</Link></p>
              </div>
              <button className={d.paused ? "btn-primary" : "btn-danger"} disabled={pause.isPending} onClick={() => pause.mutate(!d.paused)}>
                {d.paused ? t("resume") : t("pauseAll")}
              </button>
              {pause.error && <p role="alert" className="w-full text-sm text-red-300">{error(pause.error)}</p>}
            </section>
          )}
          {d && (
            <section className="card overflow-x-auto p-5" data-tour="ai-supervisor-table">
              {d.agents.length === 0 ? <p className="text-muted">{t("empty")} <Link className="underline" href="/settings/ai/agents">{t("createLink")}</Link></p> : (
                <table className="w-full text-sm">
                  <thead className="text-left text-muted">
                    <tr><th className="py-2">{t("agent")}</th><th>{t("status")}</th><th>{t("today")}</th><th>{t("month")}</th><th>{t("cost")}</th><th>{t("failures")}</th><th>{t("last")}</th></tr>
                  </thead>
                  <tbody>
                    {d.agents.map((a) => {
                      const pct = a.dailyTokens ? Math.min(100, Math.round((a.dayTokens / a.dailyTokens) * 100)) : 0;
                      return (
                        <tr key={a.id} className="border-t border-white/5">
                          <td className="py-2"><span className="font-medium">{a.name}</span> <span className="text-muted">· v{a.version} · {a.autonomy}</span></td>
                          <td>{d.paused ? t("stPaused") : a.enabled ? t("stOn") : t("stOff")}</td>
                          <td>{f.number(a.dayTokens)} <span className="text-muted">/ {f.number(a.dailyTokens)} ({pct}%)</span></td>
                          <td>{f.number(a.monthTokens)} <span className="text-muted">/ {f.number(a.monthlyTokens)}</span></td>
                          <td>{f.number(a.monthCostUsd, { style: "currency", currency: "USD" })}</td>
                          <td className={a.failures7d ? "text-red-300" : ""}>{a.failures7d}</td>
                          <td className="text-muted">{a.lastActivityAt ? f.relativeTime(new Date(a.lastActivityAt)) : t("never")}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
