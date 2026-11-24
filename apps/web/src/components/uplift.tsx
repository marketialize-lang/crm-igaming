"use client";
/** Motores 2 e 3: Prova de lucro (holdout + piloto automatico), Bonus desperdicado e comparacao de custo de rodadas gratis. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { upliftApi, type FrCompare, type ProofItem, type ProofState, type SegmentClass, type UpliftSettings } from "@/lib/data";
import { Empty, Skeleton, Toggle } from "./ui";
import { Field, Pill, QueryError, Stat } from "./p2";
import { useErrText, useFmt, useHas } from "./money-common";
import { cn } from "@/lib/cn";

const STATE_TONE: Record<ProofState, "gray" | "green" | "yellow" | "red"> = { aprendendo: "gray", provado_lucro: "green", sem_prova: "yellow", prejuizo_provado: "red" };
const CLASS_TONE: Record<SegmentClass, "gray" | "green" | "yellow" | "red"> = { persuadivel: "green", compraria_igual: "yellow", nao_responde: "gray", reage_mal: "red", sem_dados: "gray" };
function Table({ head, children, tour, min = 760 }: { head: ReactNode[]; children: ReactNode; tour?: string; min?: number }) {
  return (
    <div className="card overflow-x-auto" data-tour={tour}>
      <table className="w-full text-sm" style={{ minWidth: min }}>
        <thead><tr className="border-b border-line/60 text-[11px] uppercase tracking-wide text-muted">{head.map((h, i) => <th key={i} className={cn("px-3 py-3 font-medium", i === 0 ? "text-left" : "text-right")}>{h}</th>)}</tr></thead>
        <tbody className="[&>tr]:border-b [&>tr]:border-line/40">{children}</tbody>
      </table>
    </div>
  );
}
const Td = ({ children, right = true, className }: { children?: ReactNode; right?: boolean; className?: string }) => <td className={cn("px-3 py-2.5", right && "text-right", className)}>{children}</td>;

// ------------------------------------------------------------------ configuracoes (holdout, orcamento, piloto)
const NUM_FIELDS: { k: keyof UpliftSettings; nullable?: boolean; step?: number }[] = [
  { k: "globalHoldoutPct", step: 0.5 }, { k: "defaultControlPct", step: 1 }, { k: "minControlPct", step: 1 }, { k: "monthlyBudget", nullable: true },
  { k: "minReturn", step: 0.1 }, { k: "explorationPct", step: 1 }, { k: "variantCapPct", step: 5 }, { k: "windowDays" }, { k: "minDays" }, { k: "minPlayersArm" },
  { k: "segMinPlayers" }, { k: "winsorPct", step: 0.5 }, { k: "bonusCap30d", nullable: true }, { k: "lossBlockAmount", nullable: true },
];
export function UpliftSettingsPanel({ settings }: { settings: UpliftSettings }) {
  const t = useTranslations("uplift");
  const err = useErrText();
  const qc = useQueryClient();
  const manage = useHas()("profit.manage");
  const [f, setF] = useState<UpliftSettings>(settings);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => setF(settings), [settings]);
  const save = useMutation({
    mutationFn: () => upliftApi.putSettings(Object.fromEntries([...NUM_FIELDS.map((n) => [n.k, f[n.k]]), ["autoPause", f.autoPause], ["creatorPriority", f.creatorPriority]]) as Partial<UpliftSettings>),
    onSuccess: () => { setMsg(t("saved")); qc.invalidateQueries({ queryKey: ["uplift-proof"] }); },
    onError: (e) => setMsg(err(e)),
  });
  return (
    <div className="card space-y-4 p-4" data-tour="proof-settings">
      <div className="font-display text-lg">{t("settings.title")}</div>
      <p className="text-xs text-muted">{t("settings.hint")}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {NUM_FIELDS.map((n) => (
          <Field key={n.k} label={t(`settings.${n.k}`)}>
            <input className="input" type="number" step={n.step ?? 1} disabled={!manage} value={f[n.k] === null ? "" : String(f[n.k])} placeholder={n.nullable ? t("settings.off") : undefined}
              onChange={(e) => setF({ ...f, [n.k]: e.target.value === "" ? (n.nullable ? null : 0) : Number(e.target.value) })} />
          </Field>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-6">
        <Toggle checked={f.autoPause} onChange={(v) => manage && setF({ ...f, autoPause: v })} label={t("settings.autoPause")} />
        <Toggle checked={f.creatorPriority} onChange={(v) => manage && setF({ ...f, creatorPriority: v })} label={t("settings.creatorPriority")} />
        <button className="btn-primary" disabled={!manage || save.isPending} onClick={() => save.mutate()}>{t("save")}</button>
        {msg && <span className="text-xs text-muted">{msg}</span>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Prova de lucro
export function ProofView({ brandId }: { brandId?: string }) {
  const t = useTranslations("uplift");
  const fmt = useFmt();
  const err = useErrText();
  const qc = useQueryClient();
  const manage = useHas()("profit.manage");
  const [notice, setNotice] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["uplift-proof", brandId], queryFn: () => upliftApi.proof(brandId) });
  const log = useQuery({ queryKey: ["uplift-log"], queryFn: () => upliftApi.log() });
  const refresh = () => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith("uplift-") });
  const fail = (e: unknown) => setNotice(err(e));
  const run = useMutation({ mutationFn: () => upliftApi.run(), onSuccess: refresh, onError: fail });
  const ctl = useMutation({ mutationFn: (v: { id: string; autoPause?: boolean | null; controlPct?: number | null }) => upliftApi.controls(v.id, { autoPause: v.autoPause, controlPct: v.controlPct }), onSuccess: refresh, onError: fail });
  const realloc = useMutation({ mutationFn: (id: string) => upliftApi.reallocate(id), onSuccess: refresh, onError: fail });
  const undo = useMutation({ mutationFn: (id: number) => upliftApi.undo(id), onSuccess: () => { setNotice(t("undone")); refresh(); }, onError: fail });
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.error) return <QueryError error={q.error} />;
  const d = q.data!;
  const S = d.settings;
  const ci = (i: ProofItem) => (i.diff === null || i.ciLow === null || i.ciHigh === null ? "—" : `${fmt.money(i.diff)}  [${fmt.money(i.ciLow)} … ${fmt.money(i.ciHigh)}]`);
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-tour="proof-cards">
        <Stat label={t("cards.holdout")} value={`${S.globalHoldoutPct}%`} sub={t("cards.holdoutSub")} />
        <Stat label={t("cards.control")} value={`${S.defaultControlPct}%`} sub={t("cards.controlSub", { min: S.minControlPct })} />
        <Stat label={t("cards.budget")} value={S.monthlyBudget === null ? t("settings.off") : `${fmt.money(S.budgetSpent)} / ${fmt.money(S.monthlyBudget)}`} sub={S.budgetBlocked ? t("cards.budgetBlocked") : t("cards.budgetOk")} />
        <Stat label={t("cards.autoPause")} value={S.autoPause ? t("on") : t("off")} sub={t("cards.autoPauseSub")} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-ghost" disabled={!manage || run.isPending} onClick={() => run.mutate()}>{t("runNow")}</button>
        {notice && <span className="text-xs text-muted">{notice}</span>}
      </div>
      {d.items.length === 0 ? <Empty>{t("proof.empty")}</Empty> : (
        <Table tour="proof-table" min={1000} head={[t("proof.automation"), t("proof.state"), t("proof.arms"), t("proof.diff"), t("proof.total"), t("proof.cost"), t("proof.roi"), t("proof.autoPause"), t("proof.control")]}>
          {d.items.map((i) => (
            <tr key={i.automationId}>
              <Td right={false}>
                <div className="font-medium">{i.name}</div>
                <div className="text-[11px] text-muted">{t(`kind.${i.kind}`)} · {i.status}{i.pausedByAutopilot && <span className="ml-1 text-red-300">· {t("proof.pausedByAutopilot")}</span>}</div>
                {i.variants.length > 1 && (
                  <div className="mt-1 text-[11px] text-muted" data-tour="proof-variants">
                    {i.variants.filter((v) => v.active).map((v) => `${v.name} ${(v.weight * 100).toFixed(0)}%`).join(" · ")}
                    {manage && <button className="ml-2 text-accent hover:underline" onClick={() => realloc.mutate(i.automationId)}>{t("proof.reallocate")}</button>}
                  </div>
                )}
              </Td>
              <Td><Pill tone={STATE_TONE[i.state]}>{t(`state.${i.state}`)}</Pill>{i.belowMinReturn && <div className="mt-1 text-[10px] text-yellow-300">{t("proof.belowMin")}</div>}</Td>
              <Td>{i.nTreated} / {i.nControl}<div className="text-[10px] text-muted">{t("proof.days", { n: i.daysObserved })}</div></Td>
              <Td className="font-mono text-xs">{ci(i)}</Td>
              <Td className={cn(i.incrementalTotal < 0 ? "text-red-300" : "text-emerald-300")}>{fmt.money(i.incrementalTotal)}</Td>
              <Td>{fmt.money(i.bonusCost)}</Td>
              <Td>{i.roi === null ? "—" : `${i.roi.toFixed(2)}x`}</Td>
              <Td><Toggle checked={i.autoPause} onChange={(v) => manage && ctl.mutate({ id: i.automationId, autoPause: v, controlPct: i.controlPct })} /></Td>
              <Td>
                <input className="input w-20 text-right" type="number" min={S.minControlPct} max={50} disabled={!manage} defaultValue={i.controlPct}
                  onBlur={(e) => Number(e.target.value) !== i.controlPct && ctl.mutate({ id: i.automationId, controlPct: Number(e.target.value), autoPause: i.autoPauseOverride })} />
              </Td>
            </tr>
          ))}
        </Table>
      )}
      <UpliftSettingsPanel settings={S} />
      <div className="card p-4" data-tour="proof-log">
        <div className="mb-2 font-display text-lg">{t("log.title")}</div>
        {!log.data?.length ? <div className="text-sm text-muted">{t("log.empty")}</div> : (
          <ul className="divide-y divide-line/40 text-sm">
            {log.data.slice(0, 30).map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-3 py-2">
                <span><Pill tone={l.kind === "auto_pausa" ? "red" : "gray"}>{t(`log.kind.${l.kind}`)}</Pill> <span className="ml-2">{l.summary}</span> <span className="text-xs text-muted">· {l.actor === "autopilot" ? t("log.autopilot") : t("log.owner")} · {new Date(l.at).toLocaleString()}</span></span>
                {l.undoable ? <button className="btn-ghost px-2 py-1 text-xs" disabled={!manage} onClick={() => undo.mutate(l.id)}>{t("log.undo")}</button> : l.undoneAt && <span className="text-xs text-muted">{t("log.undone")}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Bonus desperdicado
export function WasteView({ brandId }: { brandId?: string }) {
  const t = useTranslations("uplift");
  const fmt = useFmt();
  const err = useErrText();
  const qc = useQueryClient();
  const manage = useHas()("profit.manage");
  const [notice, setNotice] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["uplift-waste", brandId], queryFn: () => upliftApi.waste(brandId) });
  const rules = useQuery({ queryKey: ["uplift-rules"], queryFn: () => upliftApi.rules() });
  const refresh = () => qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith("uplift-") });
  const stop = useMutation({ mutationFn: (segs?: string[]) => upliftApi.suppress(segs), onSuccess: (r) => { setNotice(t("waste.stopped", { n: r.created })); refresh(); }, onError: (e) => setNotice(err(e)) });
  const toggle = useMutation({ mutationFn: (v: { id: string; active: boolean }) => upliftApi.patchRule(v.id, { active: v.active }), onSuccess: refresh, onError: (e) => setNotice(err(e)) });
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.error) return <QueryError error={q.error} />;
  const d = q.data!;
  const stoppable = d.items.filter((i) => !i.alreadySuppressed && ["compraria_igual", "nao_responde", "reage_mal"].includes(i.klass));
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-tour="waste-total">
        <Stat accent label={t("waste.wasted")} value={fmt.money(d.totals.wastedBuyAnyway)} sub={t("waste.wastedSub")} />
        <Stat label={t("waste.noResponse")} value={fmt.money(d.totals.noResponse)} />
        <Stat label={t("waste.reactsBadly")} value={fmt.money(d.totals.reactsBadly)} />
        <Stat label={t("waste.persuadable")} value={fmt.money(d.totals.persuadable)} sub={t("waste.persuadableSub")} />
      </div>
      <div className="flex flex-wrap items-center gap-3" data-tour="waste-stop">
        <button className="btn-primary" disabled={!manage || !stoppable.length || stop.isPending} onClick={() => confirm(t("waste.confirm", { n: stoppable.length })) && stop.mutate(undefined)}>{t("waste.stopAll", { n: stoppable.length })}</button>
        {notice && <span className="text-xs text-muted">{notice}</span>}
        <span className="text-xs text-muted">{t("waste.rgNote")}</span>
      </div>
      {d.items.length === 0 ? <Empty>{t("waste.empty")}</Empty> : (
        <Table tour="waste-table" head={[t("waste.segment"), t("waste.class"), t("waste.arms"), t("waste.cost"), t("waste.incremental"), t("waste.wasteCol"), ""]}>
          {d.items.map((i) => (
            <tr key={i.key}>
              <Td right={false}>{i.temperature} · {t(`band.${i.valueBand}`)} · {i.country || "—"}</Td>
              <Td><Pill tone={CLASS_TONE[i.klass]}>{t(`class.${i.klass}`)}</Pill></Td>
              <Td>{i.nTreated} / {i.nControl}</Td>
              <Td>{fmt.money(i.bonusCost)}</Td>
              <Td className="font-mono text-xs">{i.incremental === null ? "—" : `${fmt.money(i.incremental)} [${fmt.money(i.incrementalLow)} … ${fmt.money(i.incrementalHigh)}]`}</Td>
              <Td className={Number(i.wasted) > 0 ? "text-yellow-300" : ""}>{fmt.money(i.wasted)}</Td>
              <Td>{i.alreadySuppressed ? <Pill tone="gray">{t("waste.suppressed")}</Pill> : ["compraria_igual", "nao_responde", "reage_mal"].includes(i.klass) && manage ? <button className="text-xs text-accent hover:underline" onClick={() => stop.mutate([i.key])}>{t("waste.stopOne")}</button> : null}</Td>
            </tr>
          ))}
        </Table>
      )}
      <div className="card p-4">
        <div className="mb-2 font-display text-lg">{t("waste.rules")}</div>
        {!rules.data?.length ? <div className="text-sm text-muted">{t("waste.noRules")}</div> : (
          <ul className="divide-y divide-line/40 text-sm">
            {rules.data.map((r) => (
              <li key={r.id} className="flex items-center justify-between py-2">
                <span>{[r.temperature, r.valueBand && t(`band.${r.valueBand}`), r.country].filter(Boolean).join(" · ") || t("waste.everyone")} <span className="text-xs text-muted">({r.source})</span></span>
                <Toggle checked={r.active} onChange={(v) => manage && toggle.mutate({ id: r.id, active: v })} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ rodadas gratis: comparacao criador x terceiro (editor de bonus)
export function FreeRoundsFields({ value, onChange }: { value: { gameId: string; rounds: string; valuePerRound: string }; onChange: (v: { gameId: string; rounds: string; valuePerRound: string }) => void }) {
  const t = useTranslations("uplift");
  const fmt = useFmt();
  const games = useQuery({ queryKey: ["uplift-frgames"], queryFn: () => upliftApi.frGames() });
  const ready = !!value.gameId && Number(value.rounds) > 0 && /^\d+(\.\d+)?$/.test(value.valuePerRound);
  const cmp = useQuery({
    queryKey: ["uplift-frcompare", value], enabled: ready,
    queryFn: () => upliftApi.frCompare({ rounds: Number(value.rounds), valuePerRound: value.valuePerRound, gameId: value.gameId }),
  });
  const best = (c: FrCompare) => c.comparisons.slice().sort((a, b) => Number(b.saving) - Number(a.saving))[0];
  return (
    <div className="space-y-3 sm:col-span-2" data-tour="fr-editor">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t("fr.game")}>
          <select className="input" value={value.gameId} onChange={(e) => onChange({ ...value, gameId: e.target.value })}>
            <option value="">—</option>
            {games.data?.items.map((g) => <option key={g.gameId} value={g.gameId}>{g.suggested ? "★ " : ""}{g.name || g.gameId} ({g.creator ? t("fr.creator") : g.provider})</option>)}
          </select>
        </Field>
        <Field label={t("fr.rounds")}><input className="input" type="number" min={1} value={value.rounds} onChange={(e) => onChange({ ...value, rounds: e.target.value })} /></Field>
        <Field label={t("fr.valuePerRound")}><input className="input" inputMode="decimal" value={value.valuePerRound} onChange={(e) => onChange({ ...value, valuePerRound: e.target.value })} /></Field>
      </div>
      {games.data?.creatorPriority && <p className="text-xs text-muted">{t("fr.priorityNote")}</p>}
      {cmp.data && (
        <div className="rounded-xl border border-line/60 bg-panel2/40 p-3 text-sm">
          <div>{t("fr.expected", { game: cmp.data.selected.name || cmp.data.selected.gameId, cost: fmt.money(cmp.data.selected.total) })} <span className="text-xs text-muted">({t("fr.formula", { rtp: cmp.data.selected.rtp, fee: cmp.data.selected.providerFeePct })})</span></div>
          {best(cmp.data) && (() => { const b = best(cmp.data)!; return (
            <div className={cn("mt-1", b.creatorIsCheaper ? "text-emerald-300" : "text-yellow-300")}>
              {b.creatorIsCheaper ? t("fr.saving", { amount: fmt.money(b.saving), other: b.other.name || b.other.gameId, cost: fmt.money(b.other.total) }) : t("fr.noSaving", { other: b.other.name || b.other.gameId, cost: fmt.money(b.other.total) })}
            </div>); })()}
        </div>
      )}
    </div>
  );
}
