"use client";
/** Radar de liquidez de saque: cards por canal, cenarios de estresse, grafico 7 dias com banda p90, KPIs e configuracao. So avisa e sugere. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { payoutApi, type PayoutChannel, type PayoutChannelInput, type PayoutRadar, type PayoutSettings } from "@/lib/data";
import { Empty, Modal, Skeleton, Toggle } from "./ui";
import { Field, Pill, QueryError, type Tone } from "./p2";
import { useErrText, useFmt, useHas } from "./money-common";
import { useApp } from "./providers";
import { cn } from "@/lib/cn";

const TT = { contentStyle: { background: "#17171b", border: "1px solid #2a2a31", borderRadius: 12, fontSize: 12 } };

function useMoney() {
  const { locale } = useApp();
  return (v: number | null | undefined, currency: string) => {
    if (v === null || v === undefined) return "—";
    try { return new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 }).format(v); }
    catch { return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(v)} ${currency}`; } // cripto (USDT...) nao e ISO 4217
  };
}
const hoursFrom = (iso: string | null, now: string) => (iso ? Math.max(0, (new Date(iso).getTime() - new Date(now).getTime()) / 3_600_000) : null);
const fmtH = (h: number) => (h < 10 ? h.toFixed(1) : Math.round(h).toString());

type Status = "ok" | "attention" | "critical" | "noData" | "noBalance" | "offline" | "inactive";
function statusOf(c: PayoutChannel, r: PayoutRadar): Status {
  if (!c.active) return "inactive";
  if (c.offline) return "offline";
  if (!c.history.sufficient) return "noData";
  if (c.balance.value === null) return "noBalance";
  const exp = hoursFrom(c.forecast?.floorAtExpected ?? null, r.now), p90 = hoursFrom(c.forecast?.floorAtP90 ?? null, r.now);
  if (exp !== null && exp <= r.settings.alertHours) return "critical";
  if ((p90 !== null && p90 <= r.settings.alertHours) || (exp !== null && exp <= 24)) return "attention";
  return "ok";
}
const TONE: Record<Status, Tone> = { ok: "green", attention: "yellow", critical: "red", noData: "gray", noBalance: "gray", offline: "blue", inactive: "gray" };

export function RadarView({ brandId }: { brandId: string | undefined }) {
  const t = useTranslations("payout");
  const err = useErrText();
  const qc = useQueryClient();
  const has = useHas();
  const manage = has("settings.manage");
  const { brands } = useApp();
  const [promo, setPromo] = useState(0);
  const [offline, setOffline] = useState<string[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [edit, setEdit] = useState<PayoutChannel | "new" | null>(null);
  const [topup, setTopup] = useState<PayoutChannel | null>(null);
  const [bal, setBal] = useState<PayoutChannel | null>(null);
  const q = useQuery({ queryKey: ["payout-radar", brandId, promo, offline], queryFn: () => payoutApi.radar(brandId, promo, offline), refetchInterval: 60_000 });
  const refresh = () => qc.invalidateQueries({ queryKey: ["payout-radar"] });
  const defaults = useMutation({ mutationFn: (id: string) => payoutApi.defaults(id), onSuccess: refresh });
  const ack = useMutation({ mutationFn: (id: string) => payoutApi.ackAlert(id), onSuccess: refresh });
  const m = useMoney();
  if (q.isLoading) return <Skeleton className="h-72" />;
  if (q.error || !q.data) return <QueryError error={q.error} />;
  const r = q.data;
  const channels = r.channels;
  const chosen = channels.find((c) => c.id === sel) ?? channels.find((c) => c.forecast?.series.length) ?? channels[0];
  const openAlerts = r.alerts.filter((a) => !a.ackAt);
  const targetBrand = brandId ?? brands[0]?.id;

  return (
    <div className="space-y-5">
      <p className="rounded-xl border border-line bg-white/[0.03] px-3 py-2 text-xs text-muted" data-tour="payout-rule">{t("rule")}</p>
      {defaults.error && <p className="text-sm text-red-300">{err(defaults.error)}</p>}

      {openAlerts.length > 0 && (
        <div className="space-y-2" data-tour="payout-alerts">
          {openAlerts.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm">
              <Pill tone="red">{t("alert.badge")}</Pill>
              <span className="min-w-[200px] flex-1 text-red-100">
                {t("alert.text", { channel: a.details.channel, hours: fmtH(a.details.hours), topup: m(a.details.suggestedTopup, a.details.currency) })}
                {a.details.alternatives?.length > 0 && <> {t("alert.route", { names: a.details.alternatives.map((x) => x.name).join(", ") })}</>}
              </span>
              <button className="btn-ghost px-3 py-1.5 text-xs" disabled={ack.isPending} onClick={() => ack.mutate(a.id)}>{t("alert.ack")}</button>
            </div>
          ))}
        </div>
      )}

      <div className="card space-y-3 p-4" data-tour="payout-stress">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-display text-lg">{t("stress.title")}</div>
          {(promo > 0 || offline.length > 0) && <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => { setPromo(0); setOffline([]); }}>{t("stress.reset")}</button>}
        </div>
        <p className="text-xs text-muted">{t("stress.hint")}</p>
        <div className="flex flex-wrap items-end gap-4">
          <Field label={t("stress.promo")} className="w-44">
            <div className="flex gap-1.5">
              <input className="input" type="number" min={0} max={1000} step={5} value={promo} onChange={(e) => setPromo(Math.min(1000, Math.max(0, Number(e.target.value) || 0)))} />
              <button className="btn-ghost px-2 text-xs" onClick={() => setPromo(r.settings.stressPromoPct)}>{r.settings.stressPromoPct}%</button>
            </div>
          </Field>
          <div>
            <span className="label">{t("stress.offline")}</span>
            <div className="flex flex-wrap gap-1.5">
              {channels.filter((c) => c.active).map((c) => (
                <button key={c.id} onClick={() => setOffline((o) => (o.includes(c.id) ? o.filter((x) => x !== c.id) : [...o, c.id]))}
                  className={cn("rounded-full border px-3 py-1 text-xs", offline.includes(c.id) ? "border-sky-400/50 bg-sky-500/15 text-sky-200" : "border-line text-muted hover:border-accent")}>{c.name}</button>
              ))}
            </div>
          </div>
          {(promo > 0 || offline.length > 0) && <Pill tone="blue">{t("stress.active")}</Pill>}
        </div>
      </div>

      {channels.length === 0 ? (
        <div className="space-y-3">
          <Empty>{t("empty")}</Empty>
          {manage && (
            <div className="flex flex-wrap justify-center gap-2">
              <button className="btn-primary" disabled={!targetBrand || defaults.isPending} onClick={() => targetBrand && defaults.mutate(targetBrand)}>{t("defaults")}</button>
              <button className="btn-ghost" onClick={() => setEdit("new")}>{t("newChannel")}</button>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="flex justify-end">{manage && <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setEdit("new")} data-tour="payout-new">{t("newChannel")}</button>}</div>
          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3" data-tour="payout-cards">
            {channels.map((c) => <ChannelCard key={c.id} c={c} r={r} m={m} active={chosen?.id === c.id} onSelect={() => setSel(c.id)} manage={manage} onTopup={() => setTopup(c)} onBalance={() => setBal(c)} onEdit={() => setEdit(c)} />)}
          </div>
          {chosen && <SeriesChart c={chosen} m={m} />}
          <KpiTable r={r} m={m} />
        </>
      )}
      <SettingsPanel settings={r.settings} manage={manage} onSaved={refresh} />
      <ChannelModal target={edit} onClose={() => setEdit(null)} onSaved={refresh} defaultBrand={targetBrand} />
      <TopupModal c={topup} onClose={() => setTopup(null)} onSaved={refresh} />
      <BalanceModal c={bal} onClose={() => setBal(null)} onSaved={refresh} />
    </div>
  );
}

function ChannelCard({ c, r, m, active, onSelect, manage, onTopup, onBalance, onEdit }: { c: PayoutChannel; r: PayoutRadar; m: (v: number | null, cur: string) => string; active: boolean; onSelect: () => void; manage: boolean; onTopup: () => void; onBalance: () => void; onEdit: () => void }) {
  const t = useTranslations("payout");
  const { dur } = useFmt();
  const st = statusOf(c, r);
  const zero = hoursFrom(c.forecast?.zeroAtExpected ?? null, r.now), zero90 = hoursFrom(c.forecast?.zeroAtP90 ?? null, r.now);
  return (
    <div className={cn("card space-y-3 p-4", active && "ring-1 ring-accent/60", !c.active && "opacity-60")} onClick={onSelect}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-display text-xl leading-none">{c.name}</div>
          <div className="mt-1 text-[11px] text-muted">{c.brandName} · {c.currency}{c.country ? ` · ${c.country}` : ""}</div>
        </div>
        <Pill tone={TONE[st]}>{t(`status.${st}`)}</Pill>
      </div>
      <div>
        <div className="text-[11px] uppercase tracking-wide text-muted">{t("balance")}</div>
        <div className="font-display text-3xl leading-none">{m(c.balance.value, c.currency)}</div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted">
          <Pill>{t(`kind.${c.balance.kind}`)}</Pill>
          <span>{t("floor")}: {m(c.floor, c.currency)}</span>
          {c.balance.negative && <span className="text-red-300">{t("negative")}</span>}
        </div>
      </div>
      {!c.history.sufficient ? (
        <p className="rounded-lg bg-white/[0.04] px-3 py-2 text-xs text-muted">{t("insufficient", { days: Math.floor(c.history.days), min: c.history.minDays })}</p>
      ) : c.forecast && (
        <div className="space-y-1 text-xs">
          <div className="flex justify-between"><span className="text-muted">{t("zeroAt")}</span><span className={cn("font-medium", zero !== null && zero <= r.settings.alertHours && "text-red-300")}>{zero === null ? t("noZero") : t("inHours", { h: fmtH(zero) })}</span></div>
          <div className="flex justify-between"><span className="text-muted">{t("zeroAtP90")}</span><span>{zero90 === null ? t("noZero") : t("inHours", { h: fmtH(zero90) })}</span></div>
          <div className="flex justify-between"><span className="text-muted">{t("next24h")}</span><span>{m(c.forecast.next24h.expected, c.currency)} <span className="text-muted">(p90 {m(c.forecast.next24h.p90, c.currency)})</span></span></div>
          <div className="flex justify-between"><span className="text-muted">{t("next7d")}</span><span>{m(c.forecast.next7d.expected, c.currency)} <span className="text-muted">(p90 {m(c.forecast.next7d.p90, c.currency)})</span></span></div>
          {c.forecast.suggestedTopup > 0 && <div className="flex justify-between rounded-lg bg-accent/10 px-2 py-1.5"><span className="text-accent">{t("suggested", { h: r.settings.windowHours })}</span><span className="font-medium text-accent">{m(c.forecast.suggestedTopup, c.currency)}</span></div>}
          {c.alternatives.length > 0 && <div className="text-[11px] text-muted">{t("route", { names: c.alternatives.map((a) => `${a.name} (${m(a.spare, c.currency)})`).join(", ") })}</div>}
        </div>
      )}
      <div className="flex justify-between border-t border-line/50 pt-2 text-xs">
        <span className="text-muted">{t("pending")}</span>
        <span>{c.pending.count} · {m(c.pending.amount, c.currency)}{c.pending.count > 0 && <span className="text-muted"> · {dur(c.pending.oldestSeconds)}</span>}</span>
      </div>
      {(c.pending.overPerWithdrawalLimit > 0 || (c.dailyLimitUsedPct ?? 0) >= 0.8) && (
        <p className="text-[11px] text-yellow-200">
          {c.pending.overPerWithdrawalLimit > 0 && t("overLimit", { n: c.pending.overPerWithdrawalLimit })} {(c.dailyLimitUsedPct ?? 0) >= 0.8 && t("dailyLimit", { pct: Math.round((c.dailyLimitUsedPct ?? 0) * 100) })}
        </p>
      )}
      {manage && (
        <div className="flex flex-wrap gap-1.5" onClick={(e) => e.stopPropagation()}>
          <button className="btn-primary px-3 py-1.5 text-xs" onClick={onTopup} data-tour="payout-topup">{t("topup")}</button>
          <button className="btn-ghost px-3 py-1.5 text-xs" onClick={onBalance}>{t("setBalance")}</button>
          <button className="btn-ghost px-3 py-1.5 text-xs" onClick={onEdit}>{t("edit")}</button>
        </div>
      )}
    </div>
  );
}

function SeriesChart({ c, m }: { c: PayoutChannel; m: (v: number | null, cur: string) => string }) {
  const t = useTranslations("payout");
  const { locale } = useApp();
  const s = c.forecast?.series ?? [];
  if (!s.length) return <div className="card p-4"><div className="font-display text-lg">{t("chart.title", { name: c.name })}</div><p className="mt-2 text-sm text-muted">{c.balance.value === null ? t("chart.noBalance") : t("chart.noData")}</p></div>;
  const data = s.map((p) => ({ t: p.t, exp: p.exp, p90: p.p90, band: [Math.min(p.p90, p.exp), Math.max(p.p90, p.exp)] as [number, number] }));
  const tick = (v: string) => new Date(v).toLocaleString(locale, { weekday: "short", hour: "2-digit" });
  return (
    <div className="card space-y-2 p-4" data-tour="payout-chart">
      <div className="font-display text-lg">{t("chart.title", { name: c.name })}</div>
      <p className="text-xs text-muted">{t("chart.hint")}</p>
      <div className="h-72">
        <ResponsiveContainer>
          <ComposedChart data={data} margin={{ left: 8, right: 8, top: 8 }}>
            <CartesianGrid stroke="#2a2a31" vertical={false} />
            <XAxis dataKey="t" tickFormatter={tick} minTickGap={48} tick={{ fill: "#8a8a96", fontSize: 11 }} />
            <YAxis tick={{ fill: "#8a8a96", fontSize: 11 }} width={70} tickFormatter={(v) => m(v as number, c.currency)} />
            <Tooltip {...TT} labelFormatter={(v) => new Date(v as string).toLocaleString(locale)} formatter={(v: unknown, n: string) => [Array.isArray(v) ? `${m(v[0] as number, c.currency)} – ${m(v[1] as number, c.currency)}` : m(v as number, c.currency), t(`chart.${n}`)]} />
            <Area dataKey="band" stroke="none" fill="#f97316" fillOpacity={0.18} name="band" isAnimationActive={false} />
            <Line dataKey="exp" stroke="#f97316" strokeWidth={2} dot={false} name="exp" isAnimationActive={false} />
            <Line dataKey="p90" stroke="#ef4444" strokeWidth={1} strokeDasharray="4 3" dot={false} name="p90" isAnimationActive={false} />
            <ReferenceLine y={c.floor} stroke="#eab308" strokeDasharray="6 4" label={{ value: t("floor"), fill: "#eab308", fontSize: 11, position: "insideTopLeft" }} />
            <ReferenceLine y={0} stroke="#52525b" />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function KpiTable({ r, m }: { r: PayoutRadar; m: (v: number | null, cur: string) => string }) {
  const t = useTranslations("payout");
  const { dur, pct } = useFmt();
  const rate = (x: { n: number; rate: number | null }) => (x.n ? `${pct(x.rate, 0)} (${x.n})` : "—");
  return (
    <div className="space-y-2" data-tour="payout-kpis">
      <div className="font-display text-lg">{t("kpi.title", { days: r.kpiDays })}</div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm" style={{ minWidth: 760 }}>
          <thead><tr className="border-b border-line/60 text-[11px] uppercase tracking-wide text-muted">
            {["channel", "median", "firstTry", "queue", "redepOnTime", "redepLate"].map((k, i) => <th key={k} className={cn("px-3 py-3 font-medium", i === 0 ? "text-left" : "text-right")}>{t(`kpi.${k}`)}</th>)}
          </tr></thead>
          <tbody className="[&>tr]:border-b [&>tr]:border-line/40">
            {r.channels.map((c) => (
              <tr key={c.id}>
                <td className="px-3 py-2.5">{c.name}</td>
                <td className="px-3 py-2.5 text-right">{dur(c.kpis.medianPaySeconds)}</td>
                <td className="px-3 py-2.5 text-right">{c.kpis.firstTrySuccess === null ? "—" : pct(c.kpis.firstTrySuccess, 1)}</td>
                <td className="px-3 py-2.5 text-right">{c.pending.count} · {m(c.pending.amount, c.currency)}</td>
                <td className="px-3 py-2.5 text-right">{rate(c.kpis.redeposit.onTime)}</td>
                <td className="px-3 py-2.5 text-right">{rate(c.kpis.redeposit.late)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-muted">{t("kpi.note")}</p>
    </div>
  );
}

const SET_FIELDS: { k: keyof PayoutSettings; step?: number; min?: number; max?: number }[] = [
  { k: "alertHours", min: 1, max: 168 }, { k: "windowHours", min: 1, max: 168 }, { k: "weeks", min: 4, max: 8 }, { k: "minHistoryDays", min: 14, max: 90 },
  { k: "bigwinThreshold", step: 50, min: 0 }, { k: "bigwinFactor", step: 0.05, min: 0, max: 1 }, { k: "stressPromoPct", step: 5, min: 0, max: 1000 },
];
function SettingsPanel({ settings, manage, onSaved }: { settings: PayoutSettings; manage: boolean; onSaved: () => void }) {
  const t = useTranslations("payout");
  const err = useErrText();
  const [f, setF] = useState(settings);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => setF(settings), [settings]);
  const save = useMutation({ mutationFn: () => payoutApi.putSettings(f), onSuccess: () => { setMsg(t("saved")); onSaved(); }, onError: (e) => setMsg(err(e)) });
  return (
    <div className="card space-y-4 p-4" data-tour="payout-settings">
      <div className="font-display text-lg">{t("settings.title")}</div>
      <p className="text-xs text-muted">{t("settings.hint")}</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {SET_FIELDS.map((n) => (
          <Field key={n.k} label={t(`settings.${n.k}`)} hint={t(`settings.${n.k}Hint`)}>
            <input className="input" type="number" step={n.step ?? 1} min={n.min} max={n.max} disabled={!manage} value={f[n.k] as number} onChange={(e) => setF({ ...f, [n.k]: Number(e.target.value) })} />
          </Field>
        ))}
      </div>
      <Toggle checked={f.notify} onChange={(v) => manage && setF({ ...f, notify: v })} label={t("settings.notify")} />
      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={!manage || save.isPending} onClick={() => { setMsg(null); save.mutate(); }}>{t("save")}</button>
        {msg && <span className="text-sm text-muted">{msg}</span>}
      </div>
    </div>
  );
}

function ChannelModal({ target, onClose, onSaved, defaultBrand }: { target: PayoutChannel | "new" | null; onClose: () => void; onSaved: () => void; defaultBrand?: string }) {
  const t = useTranslations("payout");
  const err = useErrText();
  const { brands } = useApp();
  const c = target && target !== "new" ? target : null;
  const blank = { brandId: defaultBrand ?? "", name: "", methods: "", country: "", currency: "", floor: "0", perLimit: "", dailyLimit: "", active: true, balance: "" };
  const [f, setF] = useState(blank);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    setMsg(null);
    if (c) setF({ brandId: c.brandId, name: c.name, methods: c.matchMethods.join(", "), country: c.country ?? "", currency: c.currency, floor: String(c.floor), perLimit: c.perWithdrawalLimit?.toString() ?? "", dailyLimit: c.dailyLimit?.toString() ?? "", active: c.active, balance: "" });
    else if (target === "new") setF({ ...blank, brandId: defaultBrand ?? brands[0]?.id ?? "", currency: brands.find((b) => b.id === (defaultBrand ?? brands[0]?.id))?.settings.currency ?? "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name.trim(), matchMethods: f.methods.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean), country: f.country.trim() ? f.country.trim().toUpperCase() : null, currency: f.currency.trim().toUpperCase(), floor: Number(f.floor) || 0, perWithdrawalLimit: numOrNull(f.perLimit), dailyLimit: numOrNull(f.dailyLimit), active: f.active };
      return c ? payoutApi.patchChannel(c.id, body) : payoutApi.createChannel({ ...body, brandId: f.brandId, balance: numOrNull(f.balance) });
    },
    onSuccess: () => { onSaved(); onClose(); },
    onError: (e) => setMsg(err(e)),
  });
  const del = useMutation({ mutationFn: () => payoutApi.deleteChannel(c!.id), onSuccess: () => { onSaved(); onClose(); }, onError: (e) => setMsg(err(e)) });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open={!!target} onClose={onClose} title={c ? t("channel.edit") : t("channel.new")}>
      <div className="space-y-3">
        {!c && (
          <Field label={t("channel.brand")}>
            <select className="input" value={f.brandId} onChange={set("brandId")}>{brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          </Field>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("channel.name")}><input className="input" value={f.name} onChange={set("name")} maxLength={80} /></Field>
          <Field label={t("channel.currency")}><input className="input" value={f.currency} onChange={set("currency")} maxLength={10} /></Field>
        </div>
        <Field label={t("channel.methods")} hint={t("channel.methodsHint")}><input className="input" value={f.methods} onChange={set("methods")} placeholder="pix, gcash, usdt-trc20" /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("channel.country")}><input className="input" value={f.country} onChange={set("country")} maxLength={2} placeholder="BR" /></Field>
          <Field label={t("channel.floor")} hint={t("channel.floorHint")}><input className="input" type="number" min={0} value={f.floor} onChange={set("floor")} /></Field>
          <Field label={t("channel.perLimit")} hint={t("channel.limitHint")}><input className="input" type="number" min={0} value={f.perLimit} onChange={set("perLimit")} /></Field>
          <Field label={t("channel.dailyLimit")} hint={t("channel.limitHint")}><input className="input" type="number" min={0} value={f.dailyLimit} onChange={set("dailyLimit")} /></Field>
          {!c && <Field label={t("channel.balance")}><input className="input" type="number" min={0} value={f.balance} onChange={set("balance")} /></Field>}
        </div>
        <Toggle checked={f.active} onChange={(v) => setF({ ...f, active: v })} label={t("channel.active")} />
        {msg && <p className="text-sm text-red-300">{msg}</p>}
        <div className="flex flex-wrap justify-between gap-2">
          <button className="btn-primary" disabled={save.isPending || !f.name.trim() || !f.currency.trim() || (!c && !f.brandId)} onClick={() => save.mutate()}>{t("save")}</button>
          {c && <button className="btn-ghost text-red-300" disabled={del.isPending} onClick={() => window.confirm(t("channel.confirmDelete", { name: c.name })) && del.mutate()}>{t("channel.delete")}</button>}
        </div>
      </div>
    </Modal>
  );
}

function AmountModal({ c, onClose, onSaved, title, hint, field, run }: { c: PayoutChannel | null; onClose: () => void; onSaved: () => void; title: string; hint: string; field: string; run: (id: string, v: number, note: string) => Promise<unknown> }) {
  const t = useTranslations("payout");
  const err = useErrText();
  const [v, setV] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setV(""); setNote(""); setMsg(null); }, [c?.id]);
  const mut = useMutation({ mutationFn: () => run(c!.id, Number(v), note), onSuccess: () => { onSaved(); onClose(); }, onError: (e) => setMsg(err(e)) });
  return (
    <Modal open={!!c} onClose={onClose} title={`${title} — ${c?.name ?? ""}`}>
      <div className="space-y-3">
        <p className="text-xs text-muted">{hint}</p>
        <Field label={`${field} (${c?.currency ?? ""})`}><input className="input" type="number" min={0} autoFocus value={v} onChange={(e) => setV(e.target.value)} /></Field>
        {title === t("topup") && <Field label={t("note")}><input className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>}
        {msg && <p className="text-sm text-red-300">{msg}</p>}
        <button className="btn-primary" disabled={mut.isPending || !(Number(v) >= 0) || v === ""} onClick={() => mut.mutate()}>{t("save")}</button>
      </div>
    </Modal>
  );
}
function TopupModal({ c, onClose, onSaved }: { c: PayoutChannel | null; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("payout");
  return <AmountModal c={c} onClose={onClose} onSaved={onSaved} title={t("topup")} hint={t("topupHint")} field={t("amount")} run={(id, v, note) => payoutApi.topup(id, v, note)} />;
}
function BalanceModal({ c, onClose, onSaved }: { c: PayoutChannel | null; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("payout");
  return <AmountModal c={c} onClose={onClose} onSaved={onSaved} title={t("setBalance")} hint={t("setBalanceHint")} field={t("balance")} run={(id, v) => payoutApi.setBalance(id, v)} />;
}
