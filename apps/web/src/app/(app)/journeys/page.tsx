"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, BookOpen, Clock, GitBranch, History, ListChecks, Pause, Pencil, Play, Plus, Send, Tag, Trash2, UserPlus, Workflow, Zap } from "lucide-react";
import { TEMPERATURES, type Temperature } from "@crm/shared/browser";
import { ds, type Journey, type JourneyStep, type JourneyStepDraft, type JourneyTemplate, type JourneyTrigger, type TeamKind } from "@/lib/data";
import { useApp } from "@/components/providers";
import { Modal, PageTitle, Skeleton, TempBadge } from "@/components/ui";
import { Field, Pill, QueryError, ReadOnlyNote, useBrandFilter, type Tone } from "@/components/p2";
import { useUnits } from "@/components/player-card";
import { dateTime, duration, money, num, percent } from "@/lib/format";
import { cn } from "@/lib/cn";

const TRIGGERS: JourneyTrigger[] = ["registered_no_deposit", "deposit_pending", "first_deposit", "temperature_changed", "rhythm_overdue", "withdrawal_paid", "birthday"];
const KINDS: JourneyStep["kind"][] = ["wait", "condition", "send", "task", "assign", "tag"];
const CHECKS = ["deposited", "clicked", "replied", "still_temperature"] as const;
const statusTone: Record<Journey["status"], Tone> = { active: "green", paused: "yellow", draft: "gray" };
const KIND_ICON = { wait: Clock, condition: GitBranch, send: Send, task: ListChecks, assign: UserPlus, tag: Tag } as const;
const KIND_COLOR: Record<JourneyStep["kind"], string> = { wait: "text-sky-300 bg-sky-500/10", condition: "text-yellow-200 bg-yellow-500/10", send: "text-emerald-300 bg-emerald-500/10", task: "text-violet-300 bg-violet-500/10", assign: "text-accent bg-accent/10", tag: "text-pink-300 bg-pink-500/10" };

let seq = 0;
const newId = () => `st_${Date.now().toString(36)}${(++seq).toString(36)}`;
const blank = (kind: JourneyStep["kind"]): JourneyStep => {
  const id = newId();
  switch (kind) {
    case "wait":
      return { id, kind, minutes: 60 };
    case "condition":
      return { id, kind, check: "deposited" };
    case "send":
      return { id, kind, templateId: "", bonusId: null };
    case "task":
      return { id, kind, text: "" };
    case "assign":
      return { id, kind, team: "conversion" };
    case "tag":
      return { id, kind, tag: "" };
  }
};

export default function JourneysPage() {
  const t = useTranslations("journeys");
  const { brands, can } = useApp();
  const brandId = useBrandFilter();
  const [tab, setTab] = useState<"mine" | "library">("mine");
  const [editing, setEditing] = useState<{ journey: Journey | null; draft?: JourneyTemplate } | null>(null);
  const manage = can("settings.manage");
  const targetBrand = brandId ?? brands[0]?.id ?? "";

  return (
    <div>
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        actions={
          <button className="btn-primary" onClick={() => setEditing({ journey: null })} disabled={!manage}>
            <Plus size={15} /> {t("new")}
          </button>
        }
      />
      <ReadOnlyNote />
      <PauseAll />
      <div className="mb-5 inline-flex rounded-xl border border-line bg-panel p-0.5" role="tablist">
        {(["mine", "library"] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("rounded-lg px-4 py-1.5 text-sm", tab === k ? "bg-white text-black" : "text-muted hover:text-white")}>
            {t(`tabs.${k}`)}
          </button>
        ))}
      </div>
      {tab === "mine" ? <JourneyList onEdit={(j) => setEditing({ journey: j })} /> : <Library onUse={(d) => setEditing({ journey: null, draft: d })} />}
      {editing && <JourneyEditor journey={editing.journey} draft={editing.draft} brandId={editing.journey?.brandId ?? targetBrand} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** "Pausar tudo": para reguas e campanhas da casa (o atendimento humano continua). */
function PauseAll() {
  const t = useTranslations("journeys.pause");
  const { brands, locale, can } = useApp();
  const brandId = useBrandFilter();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["automation", brandId], queryFn: () => ds.automationState(brandId) });
  const [confirm, setConfirm] = useState<string | null>(null);
  const manage = can("settings.manage");
  const paused = (q.data ?? []).filter((s) => s.paused);

  async function set(id: string, value: boolean) {
    await ds.setPauseAll(id, value);
    setConfirm(null);
    qc.invalidateQueries({ queryKey: ["automation"] });
  }
  const name = (id: string) => brands.find((b) => b.id === id)?.name ?? "—";

  return (
    <div className="mb-5 space-y-2">
      {paused.map((s) => (
        <div key={s.brandId} className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm">
          <Pause size={16} className="text-red-300" />
          <span className="flex-1 text-red-100">
            <b>{t("pausedTitle", { brand: name(s.brandId) })}</b> · {t("pausedText", { at: dateTime(s.pausedAt, locale), by: s.pausedBy ?? "—" })}
          </span>
          <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => set(s.brandId, false)} disabled={!manage}>
            <Play size={13} /> {t("resume")}
          </button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        {(q.data ?? [])
          .filter((s) => !s.paused)
          .map((s) => (
            <button key={s.brandId} className="btn-danger px-3 py-1.5 text-xs" onClick={() => setConfirm(s.brandId)} disabled={!manage}>
              <Pause size={13} /> {t("button", { brand: name(s.brandId) })}
            </button>
          ))}
      </div>
      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={t("confirmTitle")}>
        <p className="text-sm text-muted">{t("confirmText", { brand: confirm ? name(confirm) : "" })}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setConfirm(null)}>
            {t("cancel")}
          </button>
          <button className="btn-danger" onClick={() => confirm && set(confirm, true)}>
            <Pause size={14} /> {t("confirm")}
          </button>
        </div>
      </Modal>
    </div>
  );
}

function useJourneyName() {
  const t = useTranslations("journeys.library");
  return (j: { name: string; libraryKey?: string | null }) => (j.libraryKey && j.name === j.libraryKey && t.has(`${j.libraryKey}.name`) ? t(`${j.libraryKey}.name`) : j.name);
}

function JourneyList({ onEdit }: { onEdit: (j: Journey) => void }) {
  const t = useTranslations("journeys");
  const { brands, locale, chinese, baseCurrency, can } = useApp();
  const brandId = useBrandFilter();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["journeys", brandId], queryFn: () => ds.listJourneys(brandId) });
  const jname = useJourneyName();
  const manage = can("settings.manage");

  async function setStatus(j: Journey, status: Journey["status"]) {
    await ds.setJourneyStatus(j.id, status);
    qc.invalidateQueries({ queryKey: ["journeys"] });
  }

  if (q.isLoading) return <Skeleton className="h-60" />;
  if (q.error) return <QueryError error={q.error} />;
  if (!q.data?.length) return <div className="rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">{t("empty")}</div>;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {q.data.map((j) => (
        <div key={j.id} className="card space-y-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Workflow size={16} className="shrink-0 text-accent" />
                <span className="truncate font-semibold">{jname(j)}</span>
              </div>
              <div className="mt-0.5 text-[11px] text-muted">
                {brands.find((b) => b.id === j.brandId)?.name} · v{j.version} · {dateTime(j.updatedAt, locale)}
              </div>
            </div>
            <Pill tone={statusTone[j.status]}>{t(`status.${j.status}`)}</Pill>
          </div>
          <MiniFlow trigger={j.trigger} steps={j.steps} />
          <div className="grid grid-cols-3 gap-2 text-center">
            <Mini label={t("entered")} value={num(j.stats.entered, locale, chinese)} />
            <Mini label={t("converted")} value={percent(j.stats.entered ? j.stats.converted / j.stats.entered : null, locale, 0)} />
            <Mini label={t("revenue")} value={money(j.stats.revenueBase, baseCurrency, locale, { chinese, compact: true })} />
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-t border-line/60 pt-3">
            <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => onEdit(j)} disabled={!manage}>
              <Pencil size={13} /> {t("edit")}
            </button>
            {j.status === "active" ? (
              <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setStatus(j, "paused")} disabled={!manage}>
                <Pause size={13} /> {t("pauseOne")}
              </button>
            ) : (
              <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => setStatus(j, "active")} disabled={!manage}>
                <Play size={13} /> {t("activate")}
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-panel2/60 px-2 py-2">
      <div className="font-display text-xl leading-none">{value}</div>
      <div className="mt-0.5 text-[10px] uppercase tracking-wide text-muted">{label}</div>
    </div>
  );
}

/** Resumo horizontal: gatilho → passos (icones). */
function MiniFlow({ trigger, steps }: { trigger: Journey["trigger"]; steps: (JourneyStep | JourneyStepDraft)[] }) {
  const describe = useDescribe();
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
      <span className="inline-flex items-center gap-1 rounded-lg border border-accent/40 bg-accent/10 px-2 py-1 text-accent">
        <Zap size={12} /> {describe.trigger(trigger)}
      </span>
      {steps.map((s, i) => {
        const Icon = KIND_ICON[s.kind];
        return (
          <span key={i} className="inline-flex items-center gap-1.5">
            <span className="text-muted">→</span>
            <span className={cn("inline-flex max-w-[180px] items-center gap-1 truncate rounded-lg px-2 py-1", KIND_COLOR[s.kind])}>
              <Icon size={12} className="shrink-0" /> <span className="truncate">{describe.step(s)}</span>
            </span>
          </span>
        );
      })}
    </div>
  );
}

function useDescribe() {
  const t = useTranslations("journeys");
  const tt = useTranslations("temp");
  const units = useUnits();
  const tplQ = useQuery({ queryKey: ["templates", "all"], queryFn: () => ds.listTemplates() });
  return useMemo(
    () => ({
      trigger: (tr: Journey["trigger"]) => (tr.type === "temperature_changed" && tr.value ? t("trigger.temperature_changed_to", { temp: tt(tr.value as Temperature) }) : t(`trigger.${tr.type}`)),
      step: (s: JourneyStep | JourneyStepDraft) => {
        switch (s.kind) {
          case "wait":
            return t("step.waitFor", { d: duration(s.minutes * 60, units) });
          case "condition":
            return s.check === "still_temperature" && s.value ? t("check.still_temperature_v", { temp: tt(s.value as Temperature) }) : t(`check.${s.check}`);
          case "send":
            return tplQ.data?.find((x) => x.id === s.templateId)?.name ?? t("step.send");
          case "task":
            return s.text || t("step.task");
          case "assign":
            return t(`team.${s.team}`);
          case "tag":
            return `#${s.tag || "…"}`;
        }
      },
    }),
    [t, tt, units, tplQ.data],
  );
}

function Library({ onUse }: { onUse: (d: JourneyTemplate) => void }) {
  const t = useTranslations("journeys");
  const tl = useTranslations("journeys.library");
  const { can } = useApp();
  const q = useQuery({ queryKey: ["journey-library"], queryFn: () => ds.journeyLibrary() });
  if (q.isLoading) return <Skeleton className="h-60" />;
  if (q.error) return <QueryError error={q.error} />;
  return (
    <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
      {q.data?.map((d) => (
        <div key={d.key} className="card flex flex-col gap-3 p-5">
          <div className="flex items-center gap-2 font-semibold">
            <BookOpen size={16} className="text-accent" /> {tl.has(`${d.key}.name`) ? tl(`${d.key}.name`) : d.key}
          </div>
          <p className="text-xs text-muted">{tl.has(`${d.key}.text`) ? tl(`${d.key}.text`) : ""}</p>
          <MiniFlow trigger={d.trigger} steps={d.steps} />
          <div className="mt-auto flex justify-end pt-2">
            <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => onUse(d)} disabled={!can("settings.manage")}>
              <Plus size={13} /> {t("useTemplate")}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Editor visual: gatilho → espera → condicao → acao
// ---------------------------------------------------------------------------
function JourneyEditor({ journey, draft, brandId, onClose }: { journey: Journey | null; draft?: JourneyTemplate; brandId: string; onClose: () => void }) {
  const t = useTranslations("journeys");
  const tl = useTranslations("journeys.library");
  const tc = useTranslations("common");
  const { locale } = useApp();
  const qc = useQueryClient();
  const jname = useJourneyName();
  const [name, setName] = useState(journey ? jname(journey) : draft && tl.has(`${draft.key}.name`) ? tl(`${draft.key}.name`) : "");
  const [trigger, setTrigger] = useState<Journey["trigger"]>(journey?.trigger ?? draft?.trigger ?? { type: "registered_no_deposit" });
  const [steps, setSteps] = useState<JourneyStep[]>(() => journey?.steps.map((s) => ({ ...s })) ?? (draft?.steps.map((s) => ({ ...s, id: newId() })) as JourneyStep[] | undefined) ?? [blank("wait"), blank("send")]);
  const [adding, setAdding] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const update = (i: number, patch: Partial<JourneyStep>) => setSteps((s) => s.map((x, j) => (j === i ? ({ ...x, ...patch } as JourneyStep) : x)));
  const move = (i: number, d: -1 | 1) =>
    setSteps((s) => {
      const n = [...s];
      const j = i + d;
      if (j < 0 || j >= n.length) return s;
      [n[i], n[j]] = [n[j]!, n[i]!];
      return n;
    });
  const insert = (at: number, kind: JourneyStep["kind"]) => {
    setSteps((s) => [...s.slice(0, at), blank(kind), ...s.slice(at)]);
    setAdding(null);
  };

  async function save() {
    setError(null);
    if (!name.trim()) return setError(t("errors.name"));
    if (!steps.length) return setError(t("errors.noSteps"));
    if (steps.some((s) => s.kind === "send" && !s.templateId)) return setError(t("errors.template"));
    setBusy(true);
    try {
      await ds.saveJourney({ id: journey?.id, brandId, name: name.trim(), trigger, steps, libraryKey: journey?.libraryKey ?? draft?.key ?? null });
      qc.invalidateQueries({ queryKey: ["journeys"] });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={journey ? t("editTitle") : t("new")} wide>
      <div className="grid gap-5 lg:grid-cols-[1fr_200px]">
        <div className="space-y-4">
          <Field label={t("name")}>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder={t("namePh")} />
          </Field>

          {/* gatilho */}
          <div className="rounded-2xl border border-accent/50 bg-accent/10 p-4">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-accent">
              <Zap size={14} /> {t("triggerLabel")}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <select className="input" value={trigger.type} onChange={(e) => setTrigger({ type: e.target.value as JourneyTrigger, value: e.target.value === "temperature_changed" ? "frio" : undefined })}>
                {TRIGGERS.map((k) => (
                  <option key={k} value={k}>
                    {t(`trigger.${k}`)}
                  </option>
                ))}
              </select>
              {trigger.type === "temperature_changed" && <TempSelect value={(trigger.value as Temperature) ?? "frio"} onChange={(v) => setTrigger({ ...trigger, value: v })} />}
            </div>
          </div>

          {/* passos */}
          <div>
            {steps.map((s, i) => (
              <div key={s.id}>
                <Connector onAdd={() => setAdding(adding === i ? null : i)} open={adding === i} onPick={(k) => insert(i, k)} />
                <StepNode step={s} index={i} total={steps.length} onChange={(p) => update(i, p)} onMove={(d) => move(i, d)} onRemove={() => setSteps((x) => x.filter((_, j) => j !== i))} />
              </div>
            ))}
            <Connector onAdd={() => setAdding(adding === steps.length ? null : steps.length)} open={adding === steps.length} onPick={(k) => insert(steps.length, k)} last />
            <div className="mx-auto w-fit rounded-full border border-line px-3 py-1 text-[11px] text-muted">{t("end")}</div>
          </div>
        </div>

        {/* versoes */}
        <aside className="space-y-3">
          <div className="rounded-2xl border border-line p-3">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-muted">
              <History size={13} /> {t("versions")}
            </div>
            {journey ? (
              <ol className="space-y-1.5 text-xs">
                {[...journey.versions].reverse().map((v) => (
                  <li key={v.version} className={cn("rounded-lg px-2 py-1.5", v.version === journey.version ? "bg-accent/10 text-white" : "text-muted")}>
                    <b>v{v.version}</b> · {dateTime(v.at, locale)}
                    <div className="text-[10px]">{v.by}</div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-xs text-muted">{t("firstVersion")}</p>
            )}
          </div>
          <p className="text-[11px] text-muted">{t("versionNote")}</p>
          <p className="text-[11px] text-muted">{t("rulesNote")}</p>
        </aside>
      </div>
      {error && <p className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>
          {tc("cancel")}
        </button>
        <button className="btn-primary" onClick={save} disabled={busy}>
          {busy ? "…" : journey ? t("saveVersion") : tc("save")}
        </button>
      </div>
    </Modal>
  );
}

function Connector({ onAdd, open, onPick, last }: { onAdd: () => void; open: boolean; onPick: (k: JourneyStep["kind"]) => void; last?: boolean }) {
  const t = useTranslations("journeys");
  return (
    <div className="relative flex flex-col items-center py-1">
      <div className="h-3 w-px bg-line" />
      <button type="button" onClick={onAdd} className={cn("flex h-6 w-6 items-center justify-center rounded-full border text-muted transition hover:border-accent hover:text-accent", open ? "border-accent text-accent" : "border-line bg-panel")} aria-label={t("addStep")}>
        <Plus size={13} />
      </button>
      <div className={cn("h-3 w-px bg-line", last && "h-2")} />
      {open && (
        <div className="z-10 my-1 flex flex-wrap justify-center gap-1.5 rounded-2xl border border-line bg-panel2 p-2 shadow-xl">
          {KINDS.map((k) => {
            const Icon = KIND_ICON[k];
            return (
              <button key={k} type="button" onClick={() => onPick(k)} className={cn("inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs", KIND_COLOR[k])}>
                <Icon size={12} /> {t(`kind.${k}`)}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function StepNode({ step, index, total, onChange, onMove, onRemove }: { step: JourneyStep; index: number; total: number; onChange: (p: Partial<JourneyStep>) => void; onMove: (d: -1 | 1) => void; onRemove: () => void }) {
  const t = useTranslations("journeys");
  const brandId = useBrandFilter();
  const tplQ = useQuery({ queryKey: ["templates", brandId], queryFn: () => ds.listTemplates(brandId) });
  const bonusQ = useQuery({ queryKey: ["bonuses", brandId], queryFn: () => ds.listBonuses(brandId) });
  const Icon = KIND_ICON[step.kind];
  const [unit, setUnit] = useState<"min" | "h" | "d">(() => (step.kind === "wait" && step.minutes % 1440 === 0 ? "d" : step.kind === "wait" && step.minutes % 60 === 0 ? "h" : "min"));
  const factor = unit === "d" ? 1440 : unit === "h" ? 60 : 1;

  return (
    <div className={cn("rounded-2xl border border-line bg-panel2/60 p-3", step.kind === "condition" && "border-yellow-500/40")}>
      <div className="mb-2 flex items-center gap-2">
        <span className={cn("flex h-7 w-7 items-center justify-center rounded-lg", KIND_COLOR[step.kind])}>
          <Icon size={14} />
        </span>
        <span className="text-xs font-semibold uppercase tracking-wide">{t(`kind.${step.kind}`)}</span>
        <span className="ml-auto flex items-center gap-0.5">
          <button type="button" className="rounded-md p-1 text-muted hover:text-white disabled:opacity-30" onClick={() => onMove(-1)} disabled={index === 0} aria-label="up">
            <ArrowUp size={13} />
          </button>
          <button type="button" className="rounded-md p-1 text-muted hover:text-white disabled:opacity-30" onClick={() => onMove(1)} disabled={index === total - 1} aria-label="down">
            <ArrowDown size={13} />
          </button>
          <button type="button" className="rounded-md p-1 text-muted hover:text-red-300" onClick={onRemove} aria-label={t("removeStep")}>
            <Trash2 size={13} />
          </button>
        </span>
      </div>

      {step.kind === "wait" && (
        <div className="flex gap-2">
          <input className="input w-28" type="number" min={1} value={Math.max(1, Math.round(step.minutes / factor))} onChange={(e) => onChange({ minutes: Math.max(1, Number(e.target.value)) * factor })} />
          <select
            className="input w-auto"
            value={unit}
            onChange={(e) => {
              const u = e.target.value as typeof unit;
              const f = u === "d" ? 1440 : u === "h" ? 60 : 1;
              onChange({ minutes: Math.max(1, Math.round(step.minutes / factor)) * f });
              setUnit(u);
            }}
          >
            <option value="min">{t("unit.min")}</option>
            <option value="h">{t("unit.h")}</option>
            <option value="d">{t("unit.d")}</option>
          </select>
        </div>
      )}

      {step.kind === "condition" && (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <select className="input" value={step.check} onChange={(e) => onChange({ check: e.target.value as (typeof CHECKS)[number], value: e.target.value === "still_temperature" ? "frio" : undefined })}>
              {CHECKS.map((c) => (
                <option key={c} value={c}>
                  {t(`check.${c}`)}
                </option>
              ))}
            </select>
            {step.check === "still_temperature" && <TempSelect value={(step.value as Temperature) ?? "frio"} onChange={(v) => onChange({ value: v })} />}
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-2 py-1.5 text-emerald-200">✓ {t("branch.yes")}</div>
            <div className="rounded-lg border border-line px-2 py-1.5 text-muted">✗ {t("branch.no")} ↓</div>
          </div>
        </div>
      )}

      {step.kind === "send" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <select className="input" value={step.templateId} onChange={(e) => onChange({ templateId: e.target.value })}>
            <option value="">{t("pickTemplate")}</option>
            {tplQ.data?.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
                {x.status !== "approved" && x.status !== "local" ? ` (${t("notApproved")})` : ""}
              </option>
            ))}
          </select>
          <select className="input" value={step.bonusId ?? ""} onChange={(e) => onChange({ bonusId: e.target.value || null })}>
            <option value="">{t("noBonus")}</option>
            {bonusQ.data
              ?.filter((b) => b.active)
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · {b.value}
                </option>
              ))}
          </select>
        </div>
      )}

      {step.kind === "task" && <input className="input" value={step.text} onChange={(e) => onChange({ text: e.target.value })} maxLength={200} placeholder={t("taskPh")} />}

      {step.kind === "assign" && (
        <select className="input" value={step.team} onChange={(e) => onChange({ team: e.target.value as TeamKind })}>
          {(["conversion", "retention"] as const).map((k) => (
            <option key={k} value={k}>
              {t(`team.${k}`)}
            </option>
          ))}
        </select>
      )}

      {step.kind === "tag" && <input className="input" value={step.tag} onChange={(e) => onChange({ tag: e.target.value.replace(/\s+/g, "_").slice(0, 64) })} placeholder="resgate" />}
    </div>
  );
}

function TempSelect({ value, onChange }: { value: Temperature; onChange: (v: Temperature) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {TEMPERATURES.map((k) => (
        <button key={k} type="button" onClick={() => onChange(k)} className={cn("rounded-full transition", value === k ? "ring-2 ring-accent" : "opacity-60 hover:opacity-100")}>
          <TempBadge t={k} />
        </button>
      ))}
    </div>
  );
}
