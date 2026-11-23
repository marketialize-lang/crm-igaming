"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Pencil } from "lucide-react";
import { api4, fractionToPercent, percentToFraction, type CommissionRule, type TeamCommission } from "@/lib/data";
import { useApp } from "@/components/providers";
import { Empty, Modal, PageTitle, Skeleton } from "@/components/ui";
import { Pill, QueryError, ReadOnlyNote, Stat, useBrandFilter } from "@/components/p2";
import { useErrText, useFmt, useHas } from "@/components/money-common";
import { usePlayerDrawer } from "@/components/shell";
import { dateTime } from "@/lib/format";

const thisMonth = () => new Date().toISOString().slice(0, 7);
type Tipo = CommissionRule["tipo"];
const TIPOS: Tipo[] = ["pct_depositos", "pct_liquido", "fixo_ftd", "escalonado"];

export default function TeamCommissionPage() {
  const t = useTranslations("tc");
  const fmt = useFmt();
  const has = useHas();
  const { locale } = useApp();
  const brandId = useBrandFilter();
  const { openPlayer } = usePlayerDrawer();
  const [period, setPeriod] = useState(thisMonth());
  const [result, setResult] = useState("");
  const [editing, setEditing] = useState<TeamCommission["items"][number]["team"]>(null);
  const [shown, setShown] = useState(25);
  const [editRule, setEditRule] = useState<CommissionRule | null>(null);
  const manager = has("teams.manage");
  const q = useQuery({ queryKey: ["tc", period, brandId], queryFn: () => api4.teamCommission(period, brandId) });
  const at = useQuery({ queryKey: ["tc-attr", period, brandId, result], queryFn: () => api4.attributions(period, brandId, result || undefined) });
  const d = q.data;

  // uma linha por equipe (regra e da equipe); o painel por atendente fica na tabela de baixo
  const teams = new Map<string, { id: string; name: string; rule: CommissionRule | null }>();
  for (const i of d?.items ?? []) if (i.team && !teams.has(i.team.id)) teams.set(i.team.id, { ...i.team, rule: i.rule });

  return (
    <div>
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        actions={<input type="month" className="input w-auto" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} aria-label={t("period")} />}
      />
      <ReadOnlyNote />
      {q.isLoading && <Skeleton className="h-60" />}
      {q.error && <QueryError error={q.error} />}
      {d && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label={t("status")} value={<Pill tone="yellow">{t(`statusValue.${d.status}`)}</Pill>} sub={t("window", { h: d.janelaHoras })} />
            <Stat label={t("totalValue")} value={fmt.money(d.items.reduce((s, i) => s + Number(i.valor ?? 0), 0), true)} accent />
            {d.organico && <Stat label={t("organic")} value={d.organico.count} sub={fmt.money(d.organico.totalBase, true)} />}
            {d.naoElegivel && <Stat label={t("notEligible")} value={d.naoElegivel.count} sub={fmt.money(d.naoElegivel.totalBase, true)} />}
          </div>

          <div className="card overflow-x-auto" data-tour="team-commission-table">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
                  <th className="px-5 py-3 font-medium">{t("col.agent")}</th>
                  <th className="px-2 py-3 font-medium">{t("col.team")}</th>
                  <th className="px-2 py-3 text-right font-medium">{t("col.deposits")}</th>
                  <th className="px-2 py-3 text-right font-medium">FTD</th>
                  <th className="px-2 py-3 text-right font-medium">{t("col.withdrawals")}</th>
                  <th className="px-2 py-3 text-right font-medium">{t("col.attributed")}</th>
                  <th className="px-5 py-3 text-right font-medium">{t("col.value")}</th>
                </tr>
              </thead>
              <tbody>
                {d.items.map((i) => (
                  <tr key={i.agent.id} className="border-b border-line/40">
                    <td className="px-5 py-3 font-medium">{i.agent.name ?? "—"}</td>
                    <td className="px-2 py-3">{i.team?.name ?? "—"}</td>
                    <td className="px-2 py-3 text-right">{fmt.money(i.depositos)}</td>
                    <td className="px-2 py-3 text-right">{i.ftds}</td>
                    <td className="px-2 py-3 text-right">{fmt.money(i.saques)}</td>
                    <td className="px-2 py-3 text-right">{i.atribuidos}</td>
                    <td className="px-5 py-3 text-right font-display text-xl text-accent">{i.valor === null ? <span className="text-sm text-muted">{t("noRule")}</span> : fmt.money(i.valor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.items.length === 0 && <div className="p-4"><Empty>{t("empty")}</Empty></div>}
          </div>

          {manager && (
            <div className="card p-4">
              <h3 className="mb-2 font-display text-xl" data-tour="team-commission-rules">{t("rules")}</h3>
              {teams.size === 0 ? <Empty>{t("noTeams")}</Empty> : (
                <ul className="divide-y divide-line/40 text-sm">
                  {[...teams.values()].map((tm) => (
                    <li key={tm.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <span className="font-medium">{tm.name}</span>
                      <span className="text-muted">{ruleSummary(tm.rule, t, fmt.money)}</span>
                      <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => { setEditing({ id: tm.id, name: tm.name }); setEditRule(tm.rule); }}><Pencil size={13} /> {t("editRule")}</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="card overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 px-5 py-3">
              <h3 className="font-display text-xl">{t("attributions")}</h3>
              <select className="input w-auto" value={result} onChange={(e) => { setResult(e.target.value); setShown(25); }} aria-label={t("result")}>
                <option value="">{t("allResults")}</option>
                {(["atendente", "organico", "nao_elegivel"] as const).map((r) => <option key={r} value={r}>{t(`resultValue.${r}`)}</option>)}
              </select>
            </div>
            {at.error ? <QueryError error={at.error} /> : (
              <table className="w-full min-w-[640px] text-sm">
                <tbody>
                  {(at.data?.items ?? []).slice(0, shown).map((a) => (
                    <tr key={a.transactionId} className="cursor-pointer border-b border-line/40 hover:bg-panel2/50" onClick={() => openPlayer(a.player.id)}>
                      <td className="px-5 py-2.5">{a.player.externalId} {a.isFtd && <Pill tone="blue">FTD</Pill>}</td>
                      <td className="px-2 py-2.5 text-xs text-muted">{dateTime(a.at, locale)}</td>
                      <td className="px-2 py-2.5 text-right">{fmt.money(a.amountBase)}</td>
                      <td className="px-5 py-2.5 text-right"><Pill tone={a.resultado === "atendente" ? "green" : a.resultado === "organico" ? "gray" : "yellow"}>{t(`resultValue.${a.resultado}`)}</Pill></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {at.data && at.data.items.length > shown && (
              <div className="flex items-center justify-between gap-2 border-t border-line/40 px-5 py-3 text-xs text-muted">
                <span>{t("showing", { n: shown, total: at.data.items.length })}</span>
                <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setShown((n) => n + 25)}>{t("showMore")}</button>
              </div>
            )}
            {at.data && at.data.items.length === 0 && <div className="p-4"><Empty>{t("noAttributions")}</Empty></div>}
          </div>
        </div>
      )}
      <RuleModal team={editing} rule={editRule} currency={d?.currency ?? ""} onClose={() => setEditing(null)} />
    </div>
  );
}

function ruleSummary(r: CommissionRule | null, t: ReturnType<typeof useTranslations>, money: (v: string) => string): string {
  if (!r) return t("noRule");
  if (r.tipo === "fixo_ftd") return `${t("tipo.fixo_ftd")}: ${money(r.valor)}`;
  if (r.tipo === "escalonado") return `${t("tipo.escalonado")} (${r.faixas.length})`;
  return `${t(`tipo.${r.tipo}`)}: ${fractionToPercent(r.pct)}%`;
}

interface Tier { ate: string; pct: string }

function RuleModal({ team, rule, currency, onClose }: { team: { id: string; name: string } | null; rule: CommissionRule | null; currency: string; onClose: () => void }) {
  const t = useTranslations("tc");
  const tc = useTranslations("common");
  const errText = useErrText();
  const qc = useQueryClient();
  const [tipo, setTipo] = useState<Tipo | "none">("none");
  const [pct, setPct] = useState("");
  const [valor, setValor] = useState("");
  const [tiers, setTiers] = useState<Tier[]>([{ ate: "", pct: "" }]);
  const [modo, setModo] = useState<"total" | "marginal">("total");
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  // carrega a regra atual (fracao da API -> % na tela) ao abrir para uma equipe
  if (team && loadedFor !== team.id) {
    setLoadedFor(team.id);
    setTipo(rule?.tipo ?? "none");
    setPct(rule && "pct" in rule ? fractionToPercent(rule.pct) : "");
    setValor(rule?.tipo === "fixo_ftd" ? rule.valor : "");
    setTiers(rule?.tipo === "escalonado" ? rule.faixas.map((f) => ({ ate: f.ate ?? "", pct: fractionToPercent(f.pct) })) : [{ ate: "", pct: "" }]);
    setModo(rule?.tipo === "escalonado" ? rule.modo ?? "total" : "total");
  }
  const close = () => { setLoadedFor(null); onClose(); };

  const build = (): { rule: CommissionRule | null } | null => {
    if (tipo === "none") return { rule: null };
    if (tipo === "fixo_ftd") return /^\d{1,14}(\.\d{1,8})?$/.test(valor) ? { rule: { tipo, valor } } : null;
    if (tipo === "escalonado") {
      const faixas = tiers.map((x) => ({ ate: x.ate.trim() === "" ? null : x.ate.trim(), pct: percentToFraction(x.pct) }));
      if (faixas.some((f) => f.pct === null || (f.ate !== null && !/^\d{1,14}(\.\d{1,8})?$/.test(f.ate)))) return null;
      return { rule: { tipo, modo, faixas: faixas as { ate: string | null; pct: string }[] } };
    }
    const f = percentToFraction(pct);
    return f === null ? null : { rule: { tipo, pct: f } };
  };
  const built = build();
  const m = useMutation({
    mutationFn: () => api4.setCommissionRule(team!.id, built!.rule),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["tc"] });
      close();
    },
  });
  return (
    <Modal open={!!team} onClose={close} title={`${t("editRule")} · ${team?.name ?? ""}`}>
      <div className="space-y-3">
        <select className="input" value={tipo} onChange={(e) => setTipo(e.target.value as Tipo | "none")}>
          <option value="none">{t("noRule")}</option>
          {TIPOS.map((k) => <option key={k} value={k}>{t(`tipo.${k}`)}</option>)}
        </select>
        {(tipo === "pct_depositos" || tipo === "pct_liquido") && (
          <div>
            <span className="label">{t("pctLabel")}</span>
            <input className="input" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} placeholder="2" />
            <p className="mt-1 text-[11px] text-muted">{pct && built ? t("pctExample", { p: pct, v: (10000 * Number(pct.replace(",", "."))) / 100, c: currency }) : t("pctHint")}</p>
          </div>
        )}
        {tipo === "fixo_ftd" && (
          <div>
            <span className="label">{t("valueLabel", { c: currency })}</span>
            <input className="input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="10" />
          </div>
        )}
        {tipo === "escalonado" && (
          <div className="space-y-2">
            <select className="input" value={modo} onChange={(e) => setModo(e.target.value as "total" | "marginal")}>
              <option value="total">{t("modo.total")}</option>
              <option value="marginal">{t("modo.marginal")}</option>
            </select>
            {tiers.map((x, i) => (
              <div key={i} className="flex items-center gap-2">
                <input className="input" inputMode="decimal" placeholder={t("tierUpTo", { c: currency })} value={x.ate} onChange={(e) => setTiers(tiers.map((y, j) => (j === i ? { ...y, ate: e.target.value } : y)))} />
                <input className="input w-28" inputMode="decimal" placeholder="%" value={x.pct} onChange={(e) => setTiers(tiers.map((y, j) => (j === i ? { ...y, pct: e.target.value } : y)))} />
                <button className="btn-ghost px-2" onClick={() => setTiers(tiers.filter((_, j) => j !== i))} disabled={tiers.length === 1} aria-label={t("removeTier")}>×</button>
              </div>
            ))}
            <button className="btn-ghost text-xs" onClick={() => setTiers([...tiers, { ate: "", pct: "" }])} disabled={tiers.length >= 20}>{t("addTier")}</button>
            <p className="text-[11px] text-muted">{t("tierHint")}</p>
          </div>
        )}
        {m.error && <p className="text-sm text-red-300">{errText(m.error)}</p>}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={close}>{tc("cancel")}</button>
          <button className="btn-primary" disabled={!built || m.isPending} onClick={() => m.mutate()}>{tc("save")}</button>
        </div>
      </div>
    </Modal>
  );
}
