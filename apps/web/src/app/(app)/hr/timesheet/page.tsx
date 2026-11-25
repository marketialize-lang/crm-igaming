"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Download, Printer } from "lucide-react";
import { hr, hrLinks, fmtMin, hhmm, thisMonth } from "@/lib/hr";
import { useApp } from "@/components/providers";
import { Empty, Skeleton } from "@/components/ui";
import { Pill, QueryError, Stat } from "@/components/p2";

export default function TimesheetPage() {
  const t = useTranslations("hr");
  const { user, locale } = useApp();
  const staff = (user.permissions as string[]).some((p) => p === "hr.manage" || p === "hr.team");
  const [period, setPeriod] = useState(thisMonth());
  const [empId, setEmpId] = useState("");
  const emps = useQuery({ queryKey: ["hr-employees"], queryFn: hr.employees, enabled: staff });
  const me = useQuery({ queryKey: ["hr-me"], queryFn: hr.me });
  const id = staff ? empId || emps.data?.items[0]?.id || "" : me.data?.id ?? "";
  const q = useQuery({ queryKey: ["hr-mirror", id, period], queryFn: () => hr.mirror(id, period), enabled: !!id });
  const m = q.data;
  const tz = m?.employee.timezone ?? "UTC";
  return (
    <div className="space-y-4" data-tour="hr-timesheet">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {staff && <select className="input w-auto" value={id} onChange={(e) => setEmpId(e.target.value)}>{emps.data?.items.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>}
          <input type="month" className="input w-auto" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} />
        </div>
        {id && (
          <div className="flex gap-2" data-tour="hr-export">
            <a className="btn-ghost" href={hrLinks.mirror(id, period, "csv", locale)}><Download size={14} /> CSV</a>
            <a className="btn-ghost" target="_blank" rel="noreferrer" href={hrLinks.mirror(id, period, "html", locale)}><Printer size={14} /> PDF</a>
          </div>
        )}
      </div>
      {!id && !me.isLoading && !staff && <Empty>{t("clock.noEmployee")}</Empty>}
      {q.isLoading && <Skeleton className="h-60" />}
      {q.error && <QueryError error={q.error} />}
      {m && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
            <Stat label={t("mir.worked")} value={fmtMin(m.summary.workedMin)} sub={`${t("mir.expected")} ${fmtMin(m.summary.expectedMin)}`} accent />
            <Stat label={t("mir.overtime")} value={fmtMin(m.summary.overtimeMin)} />
            <Stat label={t("mir.late")} value={fmtMin(m.summary.lateMin + m.summary.earlyMin)} />
            <Stat label={t("mir.night")} value={fmtMin(m.summary.nightMin)} />
            <Stat label={t("mir.absences")} value={m.summary.absentDays} sub={m.summary.leaveDays ? `${t("mir.leave")}: ${m.summary.leaveDays}` : undefined} />
            <Stat label={t("mir.bank")} value={m.bankMin === null ? "—" : fmtMin(m.bankMin)} sub={m.bankMin === null ? t("mir.bankOff") : undefined} />
          </div>
          {!m.hasSchedule && <p className="text-sm text-yellow-200">{t("mir.noSchedule")}</p>}
          <div className="card overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">{t("mir.day")}</th><th className="font-medium">{t("mir.in")}</th><th className="font-medium">{t("mir.out")}</th><th className="text-right font-medium">{t("mir.break")}</th>
                <th className="text-right font-medium">{t("mir.expected")}</th><th className="text-right font-medium">{t("mir.worked")}</th><th className="text-right font-medium">{t("mir.overtime")}</th><th className="text-right font-medium">{t("mir.late")}</th><th className="px-5 font-medium">{t("mir.occurrence")}</th>
              </tr></thead>
              <tbody>{m.days.map((d) => (
                <tr key={d.day} className="border-b border-line/40">
                  <td className="px-5 py-2">{d.day}</td><td className="tabular-nums">{hhmm(d.firstIn, tz)}</td><td className="tabular-nums">{hhmm(d.lastOut, tz)}</td>
                  <td className="text-right tabular-nums">{fmtMin(d.breakMin)}</td><td className="text-right tabular-nums">{fmtMin(d.expectedMin)}</td><td className="text-right tabular-nums">{fmtMin(d.workedMin)}</td>
                  <td className="text-right tabular-nums">{fmtMin(d.overtimeMin)}</td><td className="text-right tabular-nums">{fmtMin(d.lateMin + d.earlyMin)}</td>
                  <td className="px-5">{d.absent ? <Pill tone="red">{t("mir.absent")}</Pill> : d.leave ? <Pill tone="blue">{t(`occ.${d.leave}`)}</Pill> : d.incomplete ? <Pill tone="yellow">{t("mir.incomplete")}</Pill> : ""}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
