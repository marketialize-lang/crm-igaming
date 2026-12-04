"use client";
import { ForecastPanel, DeliveredView } from "@/components/forecast";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, BookOpen, Clock, GitBranch, History, ListChecks, Pause, Pencil, Play, Plus, Send, Tag, Trash2, UserPlus, Workflow, Zap } from "lucide-react";
import { TEMPERATURES, type Temperature } from "@crm/shared/browser";
import {
  channelsApi,
  ds,
  JOURNEY_TRIGGERS,
  TEMPLATE_LANGS,
  TEMPLATE_VARS,
  type Journey,
  type JourneyCondition,
  type JourneyDefinition,
  type JourneyStep,
  type JourneyTemplate,
  type JourneyTriggerType,
  type TemplateLang,
} from "@/lib/data";
import { useApp } from "@/components/providers";
import { Modal, PageTitle, Skeleton, TempBadge } from "@/components/ui";
import { Field, Pill, QueryError, ReadOnlyNote, useBrandFilter, type Tone } from "@/components/p2";
import { useUnits } from "@/components/player-card";
import { AiWriteButton } from "@/components/ai";
import { ChannelPicker, ChannelsReportTable, channelsFrom, channelsPayload, channelsError, type ChannelsFormValue } from "@/components/channels";
import { SmartOptionsField, smartFrom, smartPayload } from "@/components/wa-economy";
import { dateTime, duration, money, num, percent } from "@/lib/format";
import { cn } from "@/lib/cn";
import { req } from "@/lib/data/http";

type Kind = JourneyStep["type"];
const KINDS: Kind[] = ["esperar", "condicao", "mensagem", "tarefa", "atribuir", "tag"];
const CHECKS: JourneyCondition["type"][] = ["sem_deposito_desde_entrada", "deposito_pendente", "temperatura_em", "depositos_no_maximo", "sem_contato_ha_horas", "lucro_real_30d"];
const statusTone: Record<Journey["status"], Tone> = { active: "green", paused: "yellow", draft: "gray", archived: "gray" };
const KIND_ICON = { esperar: Clock, condicao: GitBranch, mensagem: Send, tarefa: ListChecks, atribuir: UserPlus, tag: Tag } as const;
const KIND_COLOR: Record<Kind, string> = {
  esperar: "text-sky-300 bg-sky-500/10",
  condicao: "text-yellow-200 bg-yellow-500/10",
  mensagem: "text-emerald-300 bg-emerald-500/10",
  tarefa: "text-violet-300 bg-violet-500/10",
  atribuir: "text-accent bg-accent/10",
  tag: "text-pink-300 bg-pink-500/10",
};

const blank = (kind: Kind): JourneyStep => {
  switch (kind) {
    case "esperar":
      return { type: kind, minutes: 60 };
    case "condicao":
      return { type: kind, check: { type: "sem_deposito_desde_entrada" } };
    case "mensagem":
      return { type: kind, body: { "pt-BR": "" }, templateId: null, bonusId: null, linkUrl: null };
    case "tarefa":
      return { type: kind, title: "" };
    case "atribuir":
      return { type: kind, mode: "roleta", queue: "conversao" };
    case "tag":
      return { type: kind, add: [] };
  }
};

/** Texto no idioma do painel, com recaida para pt-BR / primeiro disponivel. */
const pick = (o: Record<string, string> | undefined, locale: string) => (o ? (o[locale] ?? o["pt-BR"] ?? Object.values(o)[0] ?? "") : "");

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
          <button className="btn-primary" data-tour="journey-new" onClick={() => setEditing({ journey: null })} disabled={!manage}>
            <Plus size={15} /> {t("new")}
          </button>
        }
      />
      <ReadOnlyNote />
      <PauseAll />
      <div className="mb-5 inline-flex rounded-xl border border-line bg-panel p-0.5" role="tablist">
        {(["mine", "library"] as const).map((k) => (
          <button key={k} role="tab" data-tour={`journey-tab-${k}`} aria-selected={tab === k} onClick={() => setTab(k)} className={cn("rounded-lg px-4 py-1.5 text-sm", tab === k ? "bg-white text-black" : "text-muted hover:text-white")}>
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
    qc.invalidateQueries({ queryKey: ["brands"] });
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

function JourneyList({ onEdit }: { onEdit: (j: Journey) => void }) {
  const t = useTranslations("journeys");
  const { brands, locale, chinese, baseCurrency, can } = useApp();
  const brandId = useBrandFilter();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["journeys", brandId], queryFn: () => ds.listJourneys(brandId) });
  const manage = can("settings.manage");
  const list = (q.data ?? []).filter((j) => j.status !== "archived");
  const [pending, setPending] = useState<{ journey: Journey; preview: { candidates: number; eligible: number; channel: string; lookbackHours: number; blocked: Record<string, number> } } | null>(null);

  async function setStatus(j: Journey, status: Journey["status"]) {
    await ds.setJourneyStatus(j.id, status);
    qc.invalidateQueries({ queryKey: ["journeys"] });
  }

  async function previewActivation(j: Journey) {
    const preview = await req<{ candidates: number; eligible: number; channel: string; lookbackHours: number; blocked: Record<string, number> }>("POST", `/journeys/${j.id}/preview`);
    setPending({ journey: j, preview });
  }

  async function confirmActivation() {
    if (!pending) return;
    await setStatus(pending.journey, "active");
    setPending(null);
  }

  if (q.isLoading) return <Skeleton className="h-60" />;
  if (q.error) return <QueryError error={q.error} />;
  if (!list.length) return <div className="rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">{t("empty")}</div>;
  return (
    <>
    <div className="grid gap-4 xl:grid-cols-2">
      {list.map((j) => (
        <div key={j.id} className="card space-y-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Workflow size={16} className="shrink-0 text-accent" />
                <span className="truncate font-semibold">{j.name}</span>
              </div>
              <div className="mt-0.5 text-[11px] text-muted">
                {brands.find((b) => b.id === j.brandId)?.name} · v{j.version} · {dateTime(j.updatedAt, locale)}
              </div>
            </div>
            <Pill tone={statusTone[j.status]}>{t(`status.${j.status}`)}</Pill>
          </div>
          {j.definition && <MiniFlow def={j.definition} />}
          <div className="grid grid-cols-3 gap-2 text-center">
            <Mini label={t("entered")} value={j.stats ? num(j.stats.entered, locale, chinese) : "—"} />
            <Mini label={t("converted")} value={j.stats ? percent(j.stats.entered ? j.stats.converted / j.stats.entered : null, locale, 0) : "—"} />
            <Mini label={t("revenue")} value={j.stats ? money(j.stats.revenueBase, baseCurrency, locale, { chinese, compact: true }) : "—"} />
          </div>
          <JourneyChannels id={j.id} />
          <div className="flex flex-wrap justify-end gap-2 border-t border-line/60 pt-3">
            <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => onEdit(j)} disabled={!manage}>
              <Pencil size={13} /> {t("edit")}
            </button>
            {j.status === "active" ? (
              <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setStatus(j, "paused")} disabled={!manage}>
                <Pause size={13} /> {t("pauseOne")}
              </button>
            ) : (
              <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => void previewActivation(j)} disabled={!manage}>
                <Play size={13} /> {t("activate")}
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
    {pending && <Modal open onClose={() => setPending(null)} title={t("preview.title")}>
      <div className="space-y-3" data-tour="journey-reach-preview">
        <p className="text-sm text-muted">{t("preview.desc", { hours: pending.preview.lookbackHours })}</p>
        <div className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-panel2 p-3 text-sm">
          <div>{t("preview.candidates")}: <b>{num(pending.preview.candidates, locale, chinese)}</b></div>
          <div>{t("preview.eligible")}: <b className="text-up">{num(pending.preview.eligible, locale, chinese)}</b></div>
          <div>{t("preview.blocked")}: <b>{num(Object.values(pending.preview.blocked).reduce((a, b) => a + b, 0), locale, chinese)}</b></div>
          <div>{t("preview.channel")}: <b>{pending.preview.channel}</b></div>
        </div>
        {pending.preview.candidates > 0 ? <div className="space-y-1 rounded-xl border border-line bg-panel2/50 p-3 text-xs">
          {Object.entries(pending.preview.blocked).map(([reason, count]) => <div key={reason} className="flex justify-between gap-3"><span>{t(`preview.reasons.${reason}`)}</span><b>{num(count, locale, chinese)}</b></div>)}
        </div> : <p className="rounded-xl border border-line p-3 text-xs text-muted">{t("preview.empty")}</p>}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setPending(null)}>{t("preview.cancel")}</button>
          <button className="btn-primary" onClick={() => void confirmActivation()}><Play size={14} /> {t("preview.confirm")}</button>
        </div>
      </div>
    </Modal>}
    </>
  );
}

/** Relatorio por canal da regua (abre sob demanda). */
function JourneyChannels({ id }: { id: string }) {
  const t = useTranslations("channels.report");
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ["journey-channels", id], queryFn: () => channelsApi.journeyReport(id), enabled: open, retry: false });
  return (
    <div>
      <button type="button" className="text-xs text-muted underline-offset-2 hover:text-white hover:underline" onClick={() => setOpen((o) => !o)}>
        {open ? t("hideByChannel") : t("byChannel")}
      </button>
      {open && <ChannelsReportTable q={q} className="mt-2" />}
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

/** Resumo horizontal: gatilho → passos. */
function MiniFlow({ def }: { def: JourneyDefinition }) {
  const describe = useDescribe();
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
      <span className="inline-flex items-center gap-1 rounded-lg border border-accent/40 bg-accent/10 px-2 py-1 text-accent">
        <Zap size={12} /> {describe.trigger(def.trigger)}
      </span>
      {def.steps.map((s, i) => {
        const Icon = KIND_ICON[s.type];
        return (
          <span key={i} className="inline-flex items-center gap-1.5">
            <span className="text-muted">→</span>
            <span className={cn("inline-flex max-w-[200px] items-center gap-1 truncate rounded-lg px-2 py-1", KIND_COLOR[s.type])}>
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
  const { locale } = useApp();
  const units = useUnits();
  const temps = (v?: Temperature[]) => (v ?? []).map((x) => tt(x)).join(" / ");
  return useMemo(() => {
    const check = (c: JourneyCondition) =>
      c.type === "temperatura_em"
        ? t("check.temperatura_em_v", { temp: temps(c.values) })
        : c.type === "depositos_no_maximo"
          ? t("check.depositos_no_maximo_v", { n: c.n })
          : c.type === "sem_contato_ha_horas"
            ? t("check.sem_contato_ha_horas_v", { h: c.hours })
            : c.type === "lucro_real_30d"
              ? t("check.lucro_real_30d_v", { min: c.min ?? "—", max: c.max ?? "—" })
              : t(`check.${c.type}`);
    return {
      trigger: (tr: JourneyDefinition["trigger"]) => (tr.type === "temperatura" && tr.to?.length ? t("trigger.temperatura_to", { temp: temps(tr.to) }) : t(`trigger.${tr.type}`)),
      check,
      step: (s: JourneyStep): string => {
        switch (s.type) {
          case "esperar":
            return t("step.waitFor", { d: duration(s.minutes * 60, units) });
          case "condicao":
            return check(s.check);
          case "mensagem":
            return pick(s.body as Record<string, string>, locale).slice(0, 40) || t("kind.mensagem");
          case "tarefa":
            return s.title || t("kind.tarefa");
          case "atribuir":
            return t(`queue.${s.queue ?? "conversao"}`);
          case "tag":
            return (s.add ?? []).map((x) => `#${x}`).join(" ") || "#…";
        }
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, tt, locale]);
}

function Library({ onUse }: { onUse: (d: JourneyTemplate) => void }) {
  const t = useTranslations("journeys");
  const { can, locale } = useApp();
  const q = useQuery({ queryKey: ["journey-library"], queryFn: () => ds.journeyLibrary() });
  if (q.isLoading) return <Skeleton className="h-60" />;
  if (q.error) return <QueryError error={q.error} />;
  return (
    <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
      {q.data?.map((d) => (
        <div key={d.key} data-tour="journey-template" className="card flex flex-col gap-3 p-5">
          <div className="flex items-center gap-2 font-semibold">
            <BookOpen size={16} className="text-accent" /> {pick(d.name, locale)}
          </div>
          <p className="text-xs text-muted">{pick(d.description, locale)}</p>
          <MiniFlow def={d.definition} />
          <div className="mt-auto flex justify-end pt-2">
            <button className="btn-primary px-3 py-1.5 text-xs" data-tour="journey-use-template" onClick={() => onUse(d)} disabled={!can("settings.manage")}>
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
let uidSeq = 0;
const uid = () => `s${++uidSeq}`;
type Row = { uid: string; step: JourneyStep };

function JourneyEditor({ journey, draft, brandId, onClose }: { journey: Journey | null; draft?: JourneyTemplate; brandId: string; onClose: () => void }) {
  const t = useTranslations("journeys");
  const tc = useTranslations("common");
  const { locale } = useApp();
  const qc = useQueryClient();
  const base: JourneyDefinition = journey?.definition ?? draft?.definition ?? { trigger: { type: "cadastro" }, steps: [blank("esperar"), blank("mensagem")] };
  const [name, setName] = useState(journey?.name ?? (draft ? pick(draft.name, locale) : ""));
  const [trigger, setTrigger] = useState<JourneyDefinition["trigger"]>(structuredClone(base.trigger));
  const [rows, setRows] = useState<Row[]>(() => base.steps.map((s) => ({ uid: uid(), step: structuredClone(s) })));
  const [adding, setAdding] = useState<number | null>(null);
  const [smart, setSmart] = useState(() => smartFrom(base.smart));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const update = (i: number, step: JourneyStep) => setRows((r) => r.map((x, j) => (j === i ? { ...x, step } : x)));
  const move = (i: number, d: -1 | 1) =>
    setRows((r) => {
      const n = [...r];
      const j = i + d;
      if (j < 0 || j >= n.length) return r;
      [n[i], n[j]] = [n[j]!, n[i]!];
      return n;
    });
  const insert = (at: number, kind: Kind) => {
    setRows((r) => [...r.slice(0, at), { uid: uid(), step: blank(kind) }, ...r.slice(at)]);
    setAdding(null);
  };

  async function save() {
    setError(null);
    const steps = rows.map((r) => r.step);
    if (!name.trim()) return setError(t("errors.name"));
    if (!steps.length) return setError(t("errors.noSteps"));
    if (trigger.type === "temperatura" && !trigger.to?.length) return setError(t("errors.temperature"));
    const msgs = steps.filter((s): s is Extract<JourneyStep, { type: "mensagem" }> => s.type === "mensagem");
    if (msgs.some((m) => !Object.values(m.body).some((x) => x?.trim()))) return setError(t("errors.message"));
    if (trigger.type === "deposito_iniciado" && (msgs.length > 1 || msgs.some((m) => m.bonusId))) return setError(t("errors.pending"));
    const gap = msgs.some((m) => {
      const all = Object.values(m.body).join(" ");
      return (/\{(bonus|codigo_bonus)\}/.test(all) && !m.bonusId) || (/\{link\}/.test(all) && !m.linkUrl);
    });
    if (gap) return setError(t("errors.vars"));
    if (msgs.some((m) => channelsError(channelsFrom(m)))) return setError(t("errors.freeOnly"));
    setBusy(true);
    try {
      await ds.saveJourney({ id: journey?.id, brandId, name: name.trim(), definition: { trigger, steps, smart: smartPayload(smart) }, libraryKey: journey?.libraryKey ?? draft?.key ?? null });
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

          <div className="rounded-2xl border border-accent/50 bg-accent/10 p-4">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-accent">
              <Zap size={14} /> {t("triggerLabel")}
            </div>
            <div className="space-y-2">
              <select className="input" value={trigger.type} onChange={(e) => setTrigger({ type: e.target.value as JourneyTriggerType, to: e.target.value === "temperatura" ? ["frio"] : undefined })}>
                {JOURNEY_TRIGGERS.map((k) => (
                  <option key={k} value={k}>
                    {t(`trigger.${k}`)}
                  </option>
                ))}
              </select>
              {trigger.type === "temperatura" && <TempMulti value={trigger.to ?? []} onChange={(v) => setTrigger({ ...trigger, to: v })} />}
              {trigger.type === "deposito_iniciado" && <p className="text-[11px] text-yellow-100/80">{t("pendingRule")}</p>}
            </div>
          </div>

          <SmartOptionsField value={smart} onChange={setSmart} journey />
          <ForecastPanel brandId={brandId} kind="journey" automationId={journey?.id ?? null} askAudience={!journey} />

          <div>
            {rows.map((r, i) => (
              <div key={r.uid}>
                <Connector onAdd={() => setAdding(adding === i ? null : i)} open={adding === i} onPick={(k) => insert(i, k)} />
                <StepNode step={r.step} brandId={brandId} index={i} total={rows.length} onChange={(s) => update(i, s)} onMove={(d) => move(i, d)} onRemove={() => setRows((x) => x.filter((_, j) => j !== i))} />
              </div>
            ))}
            <Connector onAdd={() => setAdding(adding === rows.length ? null : rows.length)} open={adding === rows.length} onPick={(k) => insert(rows.length, k)} last />
            <div className="mx-auto w-fit rounded-full border border-line px-3 py-1 text-[11px] text-muted">{t("end")}</div>
          </div>
        </div>

        <aside className="space-y-3">
          <div className="rounded-2xl border border-line p-3">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-muted">
              <History size={13} /> {t("versions")}
            </div>
            {journey?.versions.length ? (
              <ol className="space-y-1.5 text-xs">
                {[...journey.versions].reverse().map((v) => (
                  <li key={v.version} className={cn("rounded-lg px-2 py-1.5", v.version === journey.version ? "bg-accent/10 text-white" : "text-muted")}>
                    <b>v{v.version}</b> · {dateTime(v.at, locale)}
                    {v.by && <div className="text-[10px]">{v.by}</div>}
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

function Connector({ onAdd, open, onPick, last }: { onAdd: () => void; open: boolean; onPick: (k: Kind) => void; last?: boolean }) {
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

function StepNode({ step, brandId, index, total, onChange, onMove, onRemove }: { step: JourneyStep; brandId: string; index: number; total: number; onChange: (s: JourneyStep) => void; onMove: (d: -1 | 1) => void; onRemove: () => void }) {
  const t = useTranslations("journeys");
  const Icon = KIND_ICON[step.type];
  const [unit, setUnit] = useState<"min" | "h" | "d">(() => (step.type === "esperar" && step.minutes % 1440 === 0 ? "d" : step.type === "esperar" && step.minutes % 60 === 0 ? "h" : "min"));
  const factor = unit === "d" ? 1440 : unit === "h" ? 60 : 1;

  return (
    <div className={cn("rounded-2xl border border-line bg-panel2/60 p-3", step.type === "condicao" && "border-yellow-500/40")}>
      <div className="mb-2 flex items-center gap-2">
        <span className={cn("flex h-7 w-7 items-center justify-center rounded-lg", KIND_COLOR[step.type])}>
          <Icon size={14} />
        </span>
        <span className="text-xs font-semibold uppercase tracking-wide">{t(`kind.${step.type}`)}</span>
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

      {step.type === "esperar" && (
        <div className="flex gap-2">
          <input className="input w-28" type="number" min={1} value={Math.max(1, Math.round(step.minutes / factor))} onChange={(e) => onChange({ ...step, minutes: Math.max(1, Number(e.target.value)) * factor })} />
          <select
            className="input w-auto"
            value={unit}
            onChange={(e) => {
              const u = e.target.value as typeof unit;
              const f = u === "d" ? 1440 : u === "h" ? 60 : 1;
              onChange({ ...step, minutes: Math.max(1, Math.round(step.minutes / factor)) * f });
              setUnit(u);
            }}
          >
            <option value="min">{t("unit.min")}</option>
            <option value="h">{t("unit.h")}</option>
            <option value="d">{t("unit.d")}</option>
          </select>
        </div>
      )}

      {step.type === "condicao" && <ConditionEditor check={step.check} onChange={(check) => onChange({ ...step, check })} />}
      {step.type === "mensagem" && <MessageEditor step={step} brandId={brandId} onChange={onChange} />}
      {step.type === "tarefa" && <input className="input" value={step.title} onChange={(e) => onChange({ ...step, title: e.target.value })} maxLength={200} placeholder={t("taskPh")} />}
      {step.type === "atribuir" && (
        <select className="input" value={step.queue ?? "conversao"} onChange={(e) => onChange({ type: "atribuir", mode: "roleta", queue: e.target.value as "conversao" | "manutencao" })}>
          {(["conversao", "manutencao"] as const).map((k) => (
            <option key={k} value={k}>
              {t(`queue.${k}`)}
            </option>
          ))}
        </select>
      )}
      {step.type === "tag" && (
        <input
          className="input"
          value={(step.add ?? []).join(", ")}
          onChange={(e) => onChange({ ...step, add: e.target.value.split(",").map((x) => x.trim().replace(/\s+/g, "_").slice(0, 64)).filter(Boolean).slice(0, 10) })}
          placeholder="resgate, vip"
        />
      )}
    </div>
  );
}

function ConditionEditor({ check, onChange }: { check: JourneyCondition; onChange: (c: JourneyCondition) => void }) {
  const t = useTranslations("journeys");
  function setType(type: JourneyCondition["type"]) {
    if (type === "temperatura_em") onChange({ type, values: ["frio"] });
    else if (type === "depositos_no_maximo") onChange({ type, n: 0 });
    else if (type === "sem_contato_ha_horas") onChange({ type, hours: 24 });
    else if (type === "lucro_real_30d") onChange({ type, min: "0" });
    else onChange({ type });
  }
  return (
    <div className="space-y-2">
      <select className="input" value={check.type} onChange={(e) => setType(e.target.value as JourneyCondition["type"])}>
        {CHECKS.map((c) => (
          <option key={c} value={c}>
            {t(`check.${c}`)}
          </option>
        ))}
      </select>
      {check.type === "temperatura_em" && <TempMulti value={check.values} onChange={(values) => onChange({ ...check, values })} />}
      {check.type === "depositos_no_maximo" && <input className="input w-32" type="number" min={0} value={check.n} onChange={(e) => onChange({ ...check, n: Math.max(0, Number(e.target.value)) })} />}
      {check.type === "sem_contato_ha_horas" && <input className="input w-32" type="number" min={1} value={check.hours} onChange={(e) => onChange({ ...check, hours: Math.max(1, Number(e.target.value)) })} />}
      {check.type === "lucro_real_30d" && (
        <div className="flex gap-2" data-tour="journey-profit-check">
          <input className="input w-28" inputMode="decimal" placeholder="min" aria-label="min" value={check.min ?? ""} onChange={(e) => onChange({ type: "lucro_real_30d", ...(e.target.value ? { min: e.target.value } : {}), ...(check.max !== undefined ? { max: check.max } : {}) })} />
          <input className="input w-28" inputMode="decimal" placeholder="max" aria-label="max" value={check.max ?? ""} onChange={(e) => onChange({ type: "lucro_real_30d", ...(check.min !== undefined ? { min: check.min } : {}), ...(e.target.value ? { max: e.target.value } : {}) })} />
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 text-[11px]">
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-2 py-1.5 text-emerald-200">✓ {t("branch.yes")} ↓</div>
        <div className="rounded-lg border border-line px-2 py-1.5 text-muted">✗ {t("branch.no")}</div>
      </div>
    </div>
  );
}

function MessageEditor({ step, brandId, onChange }: { step: Extract<JourneyStep, { type: "mensagem" }>; brandId: string; onChange: (s: JourneyStep) => void }) {
  const t = useTranslations("journeys");
  const tplQ = useQuery({ queryKey: ["templates", brandId], queryFn: () => ds.listTemplates(brandId), enabled: !!brandId });
  const bonusQ = useQuery({ queryKey: ["bonuses", brandId], queryFn: () => ds.listBonuses(brandId), enabled: !!brandId });
  const [lang, setLang] = useState<TemplateLang>("pt-BR");
  const body = step.body[lang] ?? "";
  const all = Object.values(step.body).join(" ");
  const multi = channelsFrom(step);
  const setMulti = (v: ChannelsFormValue) => {
    const rest: Record<string, unknown> = { ...step };
    for (const k of ["channels", "freeOnly", "subject", "emailTemplateId"]) delete rest[k];
    onChange({ ...(rest as unknown as typeof step), ...channelsPayload(v, { allowInbox: true }) });
  };
  const missing = [...(/\{(bonus|codigo_bonus)\}/.test(all) && !step.bonusId ? ["{bonus}"] : []), ...(/\{link\}/.test(all) && !step.linkUrl ? ["{link}"] : [])];
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <select
          className="input"
          value={step.templateId ?? ""}
          onChange={(e) => {
            const tpl = tplQ.data?.find((x) => x.id === e.target.value);
            onChange({ ...step, templateId: tpl?.id ?? null, body: tpl ? { ...tpl.bodies } : step.body });
          }}
        >
          <option value="">{t("freeText")}</option>
          {tplQ.data?.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <select className="input" value={step.bonusId ?? ""} onChange={(e) => onChange({ ...step, bonusId: e.target.value || null })}>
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
      <div className="flex gap-1">
        {TEMPLATE_LANGS.map((l) => (
          <button key={l} type="button" onClick={() => setLang(l)} className={cn("chip py-0.5", lang === l && "border-accent text-white")}>
            {l === "zh-CN" ? "中文" : l === "pt-BR" ? "PT" : l === "es" ? "ES" : "EN"}
            {step.body[l]?.trim() ? " ✓" : ""}
          </button>
        ))}
      </div>
      <AiWriteButton channel="whatsapp" onApply={(l, v) => onChange({ ...step, templateId: null, body: { ...step.body, [l]: v.text } })} />
      <textarea className="input min-h-[80px]" value={body} maxLength={2000} onChange={(e) => onChange({ ...step, templateId: null, body: { ...step.body, [lang]: e.target.value } })} placeholder={t("bodyPh")} />
      <div className="flex flex-wrap gap-1">
        {TEMPLATE_VARS.map((v) => (
          <button key={v} type="button" className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[10px] text-muted hover:border-accent hover:text-white" onClick={() => onChange({ ...step, body: { ...step.body, [lang]: `${body}{${v}}` } })}>
            {`{${v}}`}
          </button>
        ))}
      </div>
      <input className="input" value={step.linkUrl ?? ""} onChange={(e) => onChange({ ...step, linkUrl: e.target.value || null })} placeholder={t("linkPh")} />
      {missing.length > 0 && <p className="rounded-lg border border-yellow-500/40 bg-yellow-500/10 px-2 py-1.5 text-[11px] text-yellow-100">{t("missingVars", { vars: missing.join(", ") })}</p>}
      <label className="flex items-center gap-2 text-[11px] text-muted">
        <input type="checkbox" checked={!!step.informational} onChange={(e) => onChange({ ...step, informational: e.target.checked || undefined })} /> {t("informational")}
      </label>
      <ChannelPicker brandId={brandId} value={multi} onChange={setMulti} includeInbox />
      <p className="rounded-xl border border-amber-400/40 bg-amber-500/5 p-3 text-xs text-amber-100">{t("qrBulkRestriction")}</p>
    </div>
  );
}

function TempMulti({ value, onChange }: { value: Temperature[]; onChange: (v: Temperature[]) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {TEMPERATURES.map((k) => (
        <button key={k} type="button" onClick={() => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k])} className={cn("rounded-full transition", value.includes(k) ? "ring-2 ring-accent" : "opacity-50 hover:opacity-100")}>
          <TempBadge t={k} />
        </button>
      ))}
    </div>
  );
}
