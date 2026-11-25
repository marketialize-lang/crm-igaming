"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { hr, hhmm, type PunchKind } from "@/lib/hr";
import { useApp } from "@/components/providers";
import { Empty, Modal, Skeleton } from "@/components/ui";
import { Field, Pill, QueryError } from "@/components/p2";
import { useErrText } from "@/components/money-common";
import { cn } from "@/lib/cn";
import { ServerClock } from "@/components/hr-clock";

const KINDS: PunchKind[] = ["in", "break_start", "break_end", "out"];
const TONE: Record<PunchKind, string> = { in: "bg-emerald-600 hover:bg-emerald-500", break_start: "bg-amber-600 hover:bg-amber-500", break_end: "bg-sky-600 hover:bg-sky-500", out: "bg-red-600 hover:bg-red-500" };

export default function ClockPage() {
  const t = useTranslations("hr");
  const err = useErrText();
  const qc = useQueryClient();
  const { user } = useApp();
  const perms = user.permissions as string[];
  const staff = perms.includes("hr.manage") || perms.includes("hr.team");
  const clock = useQuery({ queryKey: ["hr-clock"], queryFn: hr.clock, refetchInterval: 60_000 });
  const [msg, setMsg] = useState("");
  const punch = useMutation({ mutationFn: (k: PunchKind) => hr.punch(k), onSuccess: (r) => { qc.setQueryData(["hr-clock"], r); setMsg(""); }, onError: (e) => setMsg(err(e)) });
  const c = clock.data;

  return (
    <div className="space-y-6">
      <div className="card p-6 text-center" data-tour="hr-clock">
        {clock.isLoading && <Skeleton className="mx-auto h-24 w-80" />}
        {clock.error && <QueryError error={clock.error} />}
        {c && !c.employee && <Empty>{t("clock.noEmployee")}</Empty>}
        {c?.employee && (
          <>
            <p className="mb-2 text-sm text-muted">{c.employee.name} · {c.employee.timezone}</p>
            <ServerClock serverTime={c.serverTime} tz={c.employee.timezone} />
            <p className="mt-2 text-xs text-muted">{t("clock.serverTime")}</p>
            <div className="mx-auto mt-6 grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4" data-tour="hr-punch-buttons">
              {KINDS.map((k) => (
                <button key={k} disabled={!c.allowed?.includes(k) || punch.isPending} onClick={() => punch.mutate(k)}
                  className={cn("min-h-[84px] rounded-2xl px-3 text-lg font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-30", TONE[k])}>
                  {t(`kind.${k}`)}
                </button>
              ))}
            </div>
            {msg && <p className="mt-3 text-sm text-red-300">{msg}</p>}
            <ul className="mx-auto mt-6 max-w-md divide-y divide-line/40 text-left text-sm">
              {c.todayPunches?.map((p) => <li key={p.id} className="flex justify-between py-1.5"><span>{t(`kind.${p.kind}`)}</span><span className="tabular-nums">{hhmm(p.at, c.employee!.timezone)}</span></li>)}
              {c.todayPunches?.length === 0 && <li className="py-1.5 text-center text-muted">{t("clock.none")}</li>}
            </ul>
          </>
        )}
      </div>
      {staff && <PunchAdmin />}
    </div>
  );
}

/** Registros de ponto de um funcionario e ajuste manual (gestor, com justificativa; o original nunca some). */
function PunchAdmin() {
  const t = useTranslations("hr");
  const err = useErrText();
  const qc = useQueryClient();
  const emps = useQuery({ queryKey: ["hr-employees"], queryFn: hr.employees });
  const [empId, setEmpId] = useState("");
  const [from, setFrom] = useState(() => new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10));
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const id = empId || emps.data?.items[0]?.id || "";
  const q = useQuery({ queryKey: ["hr-punches", id, from, to], queryFn: () => hr.punches(id, { from, to }), enabled: !!id });
  const [adj, setAdj] = useState<{ action: "edit" | "void" | "add"; punchId?: number; at: string; kind: PunchKind; reason: string } | null>(null);
  const [msg, setMsg] = useState("");
  const toLocal = (iso: string) => new Date(iso).toISOString().slice(0, 16);
  const save = useMutation({
    mutationFn: () => hr.adjust(id, { action: adj!.action, punchId: adj!.punchId, newAt: adj!.action === "void" ? undefined : new Date(adj!.at + ":00Z").toISOString(), newKind: adj!.action === "void" ? undefined : adj!.kind, reason: adj!.reason }),
    onSuccess: () => { setAdj(null); setMsg(""); qc.invalidateQueries({ queryKey: ["hr-punches"] }); }, onError: (e) => setMsg(err(e)),
  });
  return (
    <div className="card p-4" data-tour="hr-punch-admin">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <h3 className="font-display text-xl">{t("clock.records")}</h3>
        <div className="flex flex-wrap items-center gap-2">
          <select className="input w-auto" value={id} onChange={(e) => setEmpId(e.target.value)}>{emps.data?.items.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
          <input type="date" className="input w-auto" value={from} onChange={(e) => setFrom(e.target.value)} /><input type="date" className="input w-auto" value={to} onChange={(e) => setTo(e.target.value)} />
          <button className="btn-ghost" onClick={() => setAdj({ action: "add", at: new Date().toISOString().slice(0, 16), kind: "in", reason: "" })}>{t("clock.addMissing")}</button>
        </div>
      </div>
      <p className="mb-2 text-xs text-muted">{t("clock.adjustNote")}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead><tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted"><th className="py-2 font-medium">{t("clock.when")}</th><th className="font-medium">{t("clock.kind")}</th><th className="font-medium">IP</th><th className="font-medium">{t("clock.origin")}</th><th className="font-medium">{t("clock.adjusted")}</th><th /></tr></thead>
          <tbody>
            {q.data?.punches.map((p) => (
              <tr key={p.id} className="border-b border-line/40">
                <td className="py-2 tabular-nums">{new Date(p.at).toLocaleString()}</td><td>{t(`kind.${p.kind}`)}</td><td>{p.ip ?? "—"}</td><td title={p.device ?? ""}>{p.source}</td>
                <td>{p.adjusted ? <Pill tone="yellow">{p.adjusted.action} · {p.adjusted.reason}{p.adjusted.newAt ? ` → ${new Date(p.adjusted.newAt).toLocaleString()}` : ""}</Pill> : "—"}</td>
                <td className="whitespace-nowrap text-right">
                  <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setAdj({ action: "edit", punchId: p.id, at: toLocal(p.adjusted?.newAt ?? p.at), kind: p.adjusted?.newKind ?? p.kind, reason: "" })}>{t("edit")}</button>{" "}
                  <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setAdj({ action: "void", punchId: p.id, at: toLocal(p.at), kind: p.kind, reason: "" })}>{t("clock.void")}</button>
                </td>
              </tr>
            ))}
            {q.data?.added.map((a) => <tr key={"a" + a.id} className="border-b border-line/40"><td className="py-2 tabular-nums">{new Date(a.at).toLocaleString()}</td><td>{t(`kind.${a.kind}`)}</td><td>—</td><td>manual</td><td><Pill tone="yellow">{a.reason}</Pill></td><td /></tr>)}
          </tbody>
        </table>
        {q.data && q.data.punches.length + q.data.added.length === 0 && <Empty>{t("clock.none")}</Empty>}
      </div>
      <Modal open={!!adj} onClose={() => setAdj(null)} title={t(`clock.action.${adj?.action ?? "edit"}`)}>
        {adj && (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            {adj.action !== "void" && (<>
              <Field label={t("clock.when")} hint={t("clock.utcHint")}><input type="datetime-local" className="input" required value={adj.at} onChange={(e) => setAdj({ ...adj, at: e.target.value })} /></Field>
              <Field label={t("clock.kind")}><select className="input" value={adj.kind} onChange={(e) => setAdj({ ...adj, kind: e.target.value as PunchKind })}>{KINDS.map((k) => <option key={k} value={k}>{t(`kind.${k}`)}</option>)}</select></Field>
            </>)}
            <Field label={t("clock.reason")}><textarea className="input" required minLength={3} rows={3} value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} /></Field>
            {msg && <p className="text-sm text-red-300">{msg}</p>}
            <div className="flex justify-end"><button className="btn-primary" disabled={save.isPending}>{t("save")}</button></div>
          </form>
        )}
      </Modal>
    </div>
  );
}
