"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { hr, type SchedDay, type Schedule } from "@/lib/hr";
import { Empty, Modal, Skeleton } from "@/components/ui";
import { Field, Pill, QueryError } from "@/components/p2";
import { useErrText } from "@/components/money-common";

const ORDER = [1, 2, 3, 4, 5, 6, 0];
type Row = { on: boolean; start: string; end: string; breakMin: number };
const blank = (): Record<number, Row> => Object.fromEntries(ORDER.map((d) => [d, { on: d >= 1 && d <= 5, start: "09:00", end: "18:00", breakMin: 60 }]));

export default function SchedulesPage() {
  const t = useTranslations("hr");
  const err = useErrText();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["hr-schedules"], queryFn: hr.schedules });
  const [ed, setEd] = useState<{ id: string | null; name: string; rows: Record<number, Row> } | null>(null);
  const [msg, setMsg] = useState("");
  const open = (s: Schedule | null) => {
    const rows = blank();
    if (s) for (const d of ORDER) rows[d] = { ...rows[d]!, on: false };
    if (s) for (const d of s.days) rows[d.dow] = { on: true, start: d.start, end: d.end, breakMin: d.breakMin };
    setEd({ id: s?.id ?? null, name: s?.name ?? "", rows });
  };
  const save = useMutation({
    mutationFn: () => hr.saveSchedule(ed!.id, { name: ed!.name, active: true, days: ORDER.filter((d) => ed!.rows[d]!.on).map((d): SchedDay => ({ dow: d, start: ed!.rows[d]!.start, end: ed!.rows[d]!.end, breakMin: Number(ed!.rows[d]!.breakMin) || 0 })) }),
    onSuccess: () => { setEd(null); setMsg(""); qc.invalidateQueries({ queryKey: ["hr-schedules"] }); }, onError: (e) => setMsg(err(e)),
  });
  const upd = (d: number, p: Partial<Row>) => setEd((s) => (s ? { ...s, rows: { ...s.rows, [d]: { ...s.rows[d]!, ...p } } } : s));
  return (
    <div className="space-y-4" data-tour="hr-schedules">
      <div className="flex items-center justify-between"><p className="text-sm text-muted">{t("sch.note")}</p><button className="btn-primary" onClick={() => open(null)}><Plus size={15} /> {t("sch.add")}</button></div>
      {q.isLoading && <Skeleton className="h-40" />}
      {q.error && <QueryError error={q.error} />}
      <div className="grid gap-3 md:grid-cols-2">
        {q.data?.items.map((s) => (
          <div key={s.id} className="card p-4">
            <div className="mb-2 flex items-center justify-between"><h3 className="font-display text-xl">{s.name}</h3><button className="btn-ghost px-2 py-1 text-xs" onClick={() => open(s)}><Pencil size={13} /> {t("edit")}</button></div>
            <ul className="space-y-1 text-sm">{ORDER.map((d) => s.days.find((x) => x.dow === d)).filter(Boolean).map((x) => (
              <li key={x!.dow} className="flex justify-between"><span>{t(`dow.${x!.dow}`)}</span><span className="tabular-nums">{x!.start}–{x!.end} {x!.end <= x!.start && <Pill tone="blue">{t("sch.overnight")}</Pill>} · {t("sch.break")} {x!.breakMin} min</span></li>
            ))}</ul>
          </div>
        ))}
      </div>
      {q.data?.items.length === 0 && <Empty>{t("sch.empty")}</Empty>}
      <Modal open={!!ed} onClose={() => setEd(null)} title={t("sch.edit")} wide>
        {ed && (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <Field label={t("sch.name")}><input className="input" required value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} /></Field>
            <div className="space-y-2">{ORDER.map((d) => (
              <div key={d} className="grid grid-cols-[90px_1fr_1fr_90px] items-center gap-2 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" checked={ed.rows[d]!.on} onChange={(e) => upd(d, { on: e.target.checked })} />{t(`dow.${d}`)}</label>
                <input type="time" className="input" disabled={!ed.rows[d]!.on} value={ed.rows[d]!.start} onChange={(e) => upd(d, { start: e.target.value })} />
                <input type="time" className="input" disabled={!ed.rows[d]!.on} value={ed.rows[d]!.end} onChange={(e) => upd(d, { end: e.target.value })} />
                <input type="number" min={0} className="input" disabled={!ed.rows[d]!.on} value={ed.rows[d]!.breakMin} onChange={(e) => upd(d, { breakMin: Number(e.target.value) })} title={t("sch.break")} />
              </div>
            ))}</div>
            <p className="text-xs text-muted">{t("sch.overnightHint")}</p>
            {msg && <p className="text-sm text-red-300">{msg}</p>}
            <div className="flex justify-end"><button className="btn-primary" disabled={save.isPending}>{t("save")}</button></div>
          </form>
        )}
      </Modal>
    </div>
  );
}
