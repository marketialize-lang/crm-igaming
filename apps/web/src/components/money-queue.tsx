"use client";
/** Fila de dinheiro: acoes recomendadas com valor esperado em dinheiro (faixa), 1 clique com confirmacao e log; "o CAIYUAN ja gerou X". */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowUpRight, Play } from "lucide-react";
import { forecastApi, type MoneyAction, type MoneySettings } from "@/lib/data";
import { Empty, Modal, Skeleton } from "./ui";
import { Field, Pill, QueryError, Stat, type Tone } from "./p2";
import { useErrText, useFmt, useHas } from "./money-common";
import { useApp } from "./providers";

const BASIS_TONE: Record<MoneyAction["basis"], Tone> = { holdout: "green", previsao: "blue", heuristica: "yellow" };
const SETTING_FIELDS: { k: keyof MoneySettings; step: number; nullable?: boolean }[] = [
  { k: "licenseCostMonth", step: 1, nullable: true }, { k: "whaleRecoverPct", step: 1 }, { k: "stallLossPct", step: 0.5 }, { k: "migratePct", step: 1 },
  { k: "priorReturnPct", step: 0.1 }, { k: "priorBaselinePct", step: 0.5 }, { k: "priorMarginPct", step: 0.5 }, { k: "priorBonusPct", step: 0.5 }, { k: "priorDepositsPerReturner", step: 0.1 },
];

function SettingsPanel({ settings }: { settings: MoneySettings }) {
  const t = useTranslations("moneyQueue.set");
  const err = useErrText();
  const qc = useQueryClient();
  const manage = useHas()("profit.manage");
  const [f, setF] = useState<MoneySettings>(settings);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => setF(settings), [settings]);
  const save = useMutation({
    mutationFn: () => forecastApi.putSettings(Object.fromEntries(SETTING_FIELDS.map((s) => [s.k, f[s.k]])) as Partial<MoneySettings>),
    onSuccess: () => { setMsg(t("saved")); qc.invalidateQueries({ queryKey: ["money-queue"] }); qc.invalidateQueries({ queryKey: ["money-settings"] }); },
    onError: (e) => setMsg(err(e)),
  });
  return (
    <details className="card p-4" data-tour="money-queue-settings">
      <summary className="cursor-pointer font-display text-lg">{t("title")}</summary>
      <p className="mt-2 text-xs text-muted">{t("hint")}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {SETTING_FIELDS.map((s) => (
          <Field key={s.k} label={t(s.k)} hint={t(`${s.k}Hint`)}>
            <input className="input" type="number" step={s.step} min={0} disabled={!manage} value={f[s.k] === null ? "" : String(f[s.k])} placeholder={s.nullable ? t("off") : undefined}
              onChange={(e) => setF({ ...f, [s.k]: e.target.value === "" ? (s.nullable ? null : 0) : Number(e.target.value) })} />
          </Field>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button className="btn-primary" disabled={!manage || save.isPending} onClick={() => save.mutate()}>{t("save")}</button>
        {msg && <span className="text-xs text-muted">{msg}</span>}
      </div>
    </details>
  );
}

/** Textos das acoes: todos os parametros sempre presentes (o next-intl nao aceita valor faltando). */
function argsOf(a: MoneyAction): Record<string, string | number> {
  const x = a.args as Record<string, unknown>;
  const s = (v: unknown, d = "") => (v === undefined || v === null ? d : String(v));
  return {
    segment: s(x.segment), name: s(x.name), temperature: s(x.temperature), players: s(x.players, "0"), channel: s(x.channel), hours: Math.round(Number(x.hoursToFloor ?? 0)),
    topup: s(x.suggestedTopup, "0"), currency: s(x.currency), pct: s(x.pct, "0"), fromBrand: s(x.fromBrandName), brand: a.brandName ?? "", klass: s(x.klass),
  };
}

export function MoneyQueueView({ brandId }: { brandId?: string }) {
  const t = useTranslations("moneyQueue");
  const err = useErrText();
  const fmt = useFmt();
  const { locale } = useApp();
  const router = useRouter();
  const qc = useQueryClient();
  const manage = useHas()("profit.manage");
  const q = useQuery({ queryKey: ["money-queue", brandId], queryFn: () => forecastApi.queue(brandId), refetchInterval: 120_000 });
  const settings = useQuery({ queryKey: ["money-settings"], queryFn: () => forecastApi.settings() });
  const [confirmFor, setConfirmFor] = useState<MoneyAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: (a: MoneyAction) => forecastApi.run(a.key, true),
    onSuccess: (r, a) => {
      qc.invalidateQueries({ queryKey: ["money-queue"] });
      qc.invalidateQueries({ queryKey: ["uplift-proof"] });
      setConfirmFor(null);
      if (r.mode === "aberta" && r.open) {
        const sp = new URLSearchParams(r.open.query).toString();
        router.push(r.open.route + (sp ? `?${sp}` : ""));
      } else setDone(t("doneMsg", { name: t(`kind.${a.kind}`, argsOf(a)) }));
    },
    onError: (e) => { setConfirmFor(null); setError(err(e)); },
  });
  if (q.isError) return <QueryError error={q.error} />;
  if (q.isLoading || !q.data) return <Skeleton className="h-64" />;
  const d = q.data;
  const pct = (c: number) => `${Math.round(c * 100)}%`;
  const range = (a: { low: number; mid: number; high: number }) => `${fmt.money(a.low)} … ${fmt.money(a.high)}`;
  const s = d.summary;
  void locale;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-tour="money-queue-generated">
        <Stat label={t("generated")} value={fmt.money(s.generated)} sub={t("generatedSub", { n: s.provedAutomations })} accent />
        <Stat label={t("license")} value={s.licenseCostMonth === null ? t("notSet") : fmt.money(s.licenseCostMonth)} sub={t("licenseSub")} />
        <Stat label={t("paidTimes")} value={s.paidTimes === null ? "—" : t("times", { n: s.paidTimes })} sub={s.paidTimes === null ? t("paidTimesHint") : t("paidTimesSub")} accent={s.paidTimes !== null && s.paidTimes >= 1} />
        <Stat label={t("totalExpected")} value={fmt.money(d.totalExpected.mid)} sub={range(d.totalExpected)} />
      </div>

      {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      {done && <p className="rounded-lg border border-up/30 bg-up/10 px-3 py-2 text-sm text-up">{done}</p>}

      <div className="space-y-2" data-tour="money-queue-list">
        {d.items.length === 0 && <Empty>{t("empty")}</Empty>}
        {d.items.map((a, i) => (
          <div key={a.key} className="card flex flex-wrap items-center gap-3 p-4" data-tour={i === 0 ? "money-queue-first" : undefined}>
            <div className="w-8 text-center font-display text-lg text-muted">{i + 1}</div>
            <div className="min-w-[220px] flex-1">
              <div className="font-medium">{t(`kind.${a.kind}`, argsOf(a))}</div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                {a.brandName && <span>{a.brandName}</span>}
                <Pill tone={BASIS_TONE[a.basis]}>{t(`basis.${a.basis}`)}</Pill>
                <Pill>{t("confidence", { pct: pct(a.confidence) })}</Pill>
                {a.openedAt && <Pill tone="gray">{t("opened")}</Pill>}
              </div>
            </div>
            <div className="text-right">
              <div className="font-display text-xl tabular-nums text-up">{fmt.money(a.value.mid)}</div>
              <div className="text-[11px] text-muted tabular-nums">{range(a.value)}</div>
              <div className="text-[11px] text-muted">{t("score", { v: fmt.money(a.score) })}</div>
            </div>
            <button className={a.mode === "execute" ? "btn-primary" : "btn-ghost"} disabled={!manage || run.isPending} onClick={() => { setError(null); setDone(null); setConfirmFor(a); }}>
              {a.mode === "execute" ? <><Play size={14} /> {t("execute")}</> : <><ArrowUpRight size={14} /> {t("open")}</>}
            </button>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-muted">{t("rangeNote")}</p>

      {settings.data && <SettingsPanel settings={settings.data} />}

      <div className="card p-4" data-tour="money-queue-log">
        <div className="font-display text-lg">{t("log")}</div>
        {d.recent.length === 0 ? <p className="mt-2 text-xs text-muted">{t("logEmpty")}</p> : (
          <ul className="mt-2 space-y-1 text-xs">
            {d.recent.map((r) => (
              <li key={r.id} className="flex flex-wrap gap-2">
                <span className="text-muted tabular-nums">{new Date(r.at).toLocaleString(locale)}</span>
                <Pill tone={r.mode === "executada" ? "green" : "gray"}>{t(`mode.${r.mode}`)}</Pill>
                <span>{r.summary}</span>
                {r.expectedMid !== null && <span className="text-muted">({fmt.money(r.expectedMid)})</span>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <Modal open={!!confirmFor} onClose={() => setConfirmFor(null)} title={t("confirmTitle")}>
        {confirmFor && (
          <div className="space-y-3 text-sm">
            <p className="font-medium">{t(`kind.${confirmFor.kind}`, argsOf(confirmFor))}</p>
            <p className="text-muted">{confirmFor.mode === "execute" ? t("confirmExecute") : t("confirmOpen")}</p>
            <p>{t("confirmValue", { mid: fmt.money(confirmFor.value.mid), range: range(confirmFor.value), conf: pct(confirmFor.confidence) })}</p>
            <p className="text-[11px] text-muted">{t("confirmLog")}</p>
            <div className="flex justify-end gap-2">
              <button className="btn-ghost" onClick={() => setConfirmFor(null)}>{t("cancel")}</button>
              <button className="btn-primary" disabled={run.isPending} onClick={() => run.mutate(confirmFor)}>{run.isPending ? "…" : confirmFor.mode === "execute" ? t("confirmBtnExecute") : t("confirmBtnOpen")}</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
