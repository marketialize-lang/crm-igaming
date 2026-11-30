"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api4, type BonusBand, type BonusRow, type MoneyAlert } from "@/lib/data";
import { Empty, Modal, Skeleton, TempBadge } from "./ui";
import { Pill, QueryError, Stat, type Tone } from "./p2";
import { useErrText, useFmt, useHas } from "./money-common";
import { usePlayerDrawer } from "./shell";
import { useApp } from "./providers";
import { cn } from "@/lib/cn";
import { dateTime, money } from "@/lib/format";

const bandTone: Record<string, Tone> = { saudavel: "green", atencao: "yellow", emergencia: "red", sem_dados: "gray", verde: "green", amarelo: "yellow", vermelho: "red", bom: "green", prejuizo: "red" };
const TT = { contentStyle: { background: "#17171b", border: "1px solid #2a2a31", borderRadius: 12, fontSize: 12 } };

function Wrap<T>({ q, children }: { q: { isLoading: boolean; error: unknown; data: T | undefined }; children: (d: T) => ReactNode }) {
  if (q.isLoading) return <Skeleton className="h-60" />;
  if (q.error) return <QueryError error={q.error} />;
  return q.data ? <>{children(q.data)}</> : null;
}
function Th({ children, right }: { children?: ReactNode; right?: boolean }) {
  return <th className={cn("px-3 py-3 font-medium", right ? "text-right" : "text-left")}>{children}</th>;
}
function Table({ head, children, min = 640 }: { head: ReactNode; children: ReactNode; min?: number }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm" style={{ minWidth: min }}>
        <thead>
          <tr className="border-b border-line/60 text-[11px] uppercase tracking-wide text-muted">{head}</tr>
        </thead>
        <tbody className="[&>tr]:border-b [&>tr]:border-line/40">{children}</tbody>
      </table>
    </div>
  );
}
const Td = ({ children, right, className }: { children?: ReactNode; right?: boolean; className?: string }) => <td className={cn("px-3 py-2.5", right && "text-right", className)}>{children}</td>;
function DaysSelect({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const t = useTranslations("money");
  return (
    <select className="input w-auto" value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={t("period")}>
      {[7, 30, 90].map((n) => (
        <option key={n} value={n}>{t("lastDays", { n })}</option>
      ))}
    </select>
  );
}

// ------------------------------------------------------------------ Concentracao
/** A API manda fracoes 0-1; a tela mostra % (0-100, 1 casa), limitado ao intervalo valido. */
const toPct = (f: number | string) => Math.min(100, Math.max(0, Math.round(Number(f) * 1000) / 10));
export function ConcentrationTab({ brandId }: { brandId?: string }) {
  const t = useTranslations("money.conc");
  const fmt = useFmt();
  const { openPlayer } = usePlayerDrawer();
  const [days, setDays] = useState(90);
  const [top, setTop] = useState<10 | 50 | 100>(10);
  const q = useQuery({ queryKey: ["m-conc", brandId, days], queryFn: () => api4.concentration(brandId, days) });
  return (
    <div className="space-y-5">
      <div className="flex justify-end"><DaysSelect value={days} onChange={setDays} /></div>
      <Wrap q={q}>
        {(d) => {
          const tot = Number(d.totalDepositsBase);
          const stats = { 10: d.top10, 50: d.top50, 100: d.top100 } as const;
          return (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {([10, 50, 100] as const).map((n) => (
                  <button key={n} onClick={() => setTop(n)} className={cn("text-left", top === n && "rounded-card ring-1 ring-accent")}>
                    <Stat label={t("top", { n })} value={tot > 0 ? fmt.pct(Number(stats[n].depositos), 0) : "—"} sub={t("ofDeposits", { v: fmt.money(stats[n].depositosBase ?? "0", true) })} accent={top === n} className="h-full" />
                  </button>
                ))}
                <Stat label={t("top1pct")} value={tot > 0 ? fmt.pct(Number(d.top1pct.depositos), 0) : "—"} sub={t("players", { n: d.top1pct.players })} />
              </div>
              <div className="grid gap-5 xl:grid-cols-[1fr_1.4fr]">
                <div className="card p-4">
                  <h3 className="mb-1 font-display text-xl">{t("curve")}</h3>
                  <p className="mb-2 text-xs text-muted">{t("curveHint")} {t("assigned", { a: d.top50WithAssignee, n: d.top50Count })}</p>
                  <div className="h-56">
                    <ResponsiveContainer>
                      <AreaChart data={d.curve.map((c) => ({ x: toPct(c.playersPct), y: toPct(c.depositsPct) }))}>
                        <CartesianGrid stroke="#2a2a31" strokeDasharray="3 3" />
                        <XAxis dataKey="x" type="number" domain={[0, 100]} tickFormatter={(v) => `${v}%`} stroke="#8b8b96" fontSize={11} />
                        <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} stroke="#8b8b96" fontSize={11} />
                        <Tooltip {...TT} formatter={(v) => `${v}%`} labelFormatter={(v) => `${v}%`} />
                        <Area dataKey="y" stroke="#FF6A00" fill="#FF6A0033" />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
                <WhaleAlerts brandId={brandId} />
              </div>
              <Table head={<><Th>#</Th><Th>{t("player")}</Th><Th>{t("temp")}</Th><Th right>{t("deposits")}</Th><Th right>{t("ngr")}</Th><Th>{t("assignee")}</Th></>} min={720}>
                {d.items.slice(0, top).map((i) => (
                  <tr key={i.player.id} className="cursor-pointer hover:bg-panel2/50" onClick={() => openPlayer(i.player.id)}>
                    <Td>{i.rank}</Td>
                    <Td>{i.player.name ?? i.player.externalId}<span className="ml-2 text-xs text-muted">{i.player.phoneMasked}</span></Td>
                    <Td><TempBadge t={i.temperature} /></Td>
                    <Td right>{fmt.money(i.depositsBase)}</Td>
                    <Td right>{fmt.money(i.ngrBase)}</Td>
                    <Td>{i.assignee?.name ?? <Pill tone="red">{t("noAssignee")}</Pill>}</Td>
                  </tr>
                ))}
              </Table>
            </>
          );
        }}
      </Wrap>
    </div>
  );
}

function WhaleAlerts({ brandId }: { brandId?: string }) {
  const t = useTranslations("money.conc");
  const { openPlayer } = usePlayerDrawer();
  const q = useQuery({ queryKey: ["m-alerts", brandId, true], queryFn: () => api4.alerts(brandId, true) });
  const list = (q.data?.items ?? []).filter((a) => a.kind === "baleia_esfriando" || a.kind === "baleia_precoce");
  return (
    <div className="card p-4">
      <h3 className="mb-2 font-display text-xl">{t("whaleAlerts")}</h3>
      {q.error ? <QueryError error={q.error} /> : list.length === 0 ? <Empty>{t("noWhaleAlerts")}</Empty> : (
        <ul className="max-h-56 space-y-1.5 overflow-auto">
          {list.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-2 rounded-xl bg-panel2 px-3 py-2 text-sm">
              <button className="text-left" onClick={() => a.player && openPlayer(a.player.id)}>{a.player?.externalId ?? "—"} {a.player?.phoneMasked}</button>
              <Pill tone={a.kind === "baleia_precoce" ? "blue" : "orange"}>{t(`kind.${a.kind}`)}</Pill>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Saude do bonus
export function BonusTab({ brandId }: { brandId?: string }) {
  const t = useTranslations("money.bonus");
  const fmt = useFmt();
  const [days, setDays] = useState(30);
  const q = useQuery({ queryKey: ["m-bonus", brandId, days], queryFn: () => api4.bonusHealth(brandId, days) });
  const band = (b: BonusBand) => <Pill tone={bandTone[b]}>{t(`band.${b}`)}</Pill>;
  const rows = (list: BonusRow[], label: (r: BonusRow) => string) => (
    <Table head={<><Th /><Th right>{t("cost")}</Th><Th right>{t("grants")}</Th><Th right>GGR</Th><Th right>{t("costOverGgr")}</Th><Th /></>} min={560}>
      {list.map((r, i) => (
        <tr key={i}>
          <Td>{label(r)}</Td>
          <Td right>{fmt.money(r.costBase)}</Td>
          <Td right>{r.grants}</Td>
          <Td right>{fmt.money(r.ggrBase)}</Td>
          <Td right>{fmt.pct(r.costOverGgr)}</Td>
          <Td>{band(r.band)}</Td>
        </tr>
      ))}
    </Table>
  );
  return (
    <div className="space-y-5">
      <div className="flex justify-end"><DaysSelect value={days} onChange={setDays} /></div>
      <Wrap q={q}>
        {(d) => (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label={t("costOverGgr")} value={fmt.pct(d.total.costOverGgr)} sub={band(d.total.band)} accent />
              <Stat label={t("cost")} value={fmt.money(d.total.costBase, true)} />
              <Stat label="GGR" value={fmt.money(d.total.ggrBase, true)} />
              <Stat label={t("dependency")} value={fmt.pct(d.bonusDependency.pct, 0)} sub={t("dependencySub", { a: d.bonusDependency.withBonus, b: d.bonusDependency.deposits })} />
            </div>
            <p className="text-xs text-muted">{t("bands")} · {t("goldenRule")}</p>
            <h3 className="font-display text-xl">{t("byBrand")}</h3>
            {rows(d.byBrand, (r) => r.name ?? "—")}
            <h3 className="font-display text-xl">{t("byCampaign")}</h3>
            {rows(d.byCampaign, (r) => r.campaign ?? "—")}
            <h3 className="font-display text-xl">{t("byInfluencer")}</h3>
            {rows(d.byInfluencer, (r) => r.influencer?.name ?? "—")}
            <h3 className="font-display text-xl">{t("roi")}</h3>
            <Table head={<><Th>{t("bonusId")}</Th><Th right>{t("cost")}</Th><Th right>{t("deposits7d")}</Th><Th right>ROI</Th><Th right>{t("multiple")}</Th><Th /></>} min={600}>
              {d.roiByBonus.map((r) => (
                <tr key={r.bonusId}>
                  <Td>{r.bonusId}</Td>
                  <Td right>{fmt.money(r.costBase)}</Td>
                  <Td right>{fmt.money(r.deposits7dBase)}</Td>
                  <Td right>{fmt.pct(r.roi, 0)}</Td>
                  <Td right>{r.returnMultiple === null ? "—" : `${r.returnMultiple.toFixed(1)}x`}</Td>
                  <Td><Pill tone={bandTone[r.status] ?? "gray"}>{t(`roiStatus.${r.status}`)}</Pill></Td>
                </tr>
              ))}
            </Table>
            <HuntersList hunters={d.bonusHunters} />
          </>
        )}
      </Wrap>
    </div>
  );
}

function HuntersList({ hunters }: { hunters: { playerId: string; externalId: string; phoneMasked: string | null; markedAt: string | null }[] }) {
  const t = useTranslations("money.bonus");
  const has = useHas();
  const [target, setTarget] = useState<string | null>(null);
  return (
    <>
      <h3 className="font-display text-xl">{t("hunters")} ({hunters.length})</h3>
      {hunters.length === 0 ? <Empty>{t("noHunters")}</Empty> : (
        <ul className="card divide-y divide-line/40">
          {hunters.slice(0, 50).map((h) => (
            <li key={h.playerId} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <span>{h.externalId} <span className="text-xs text-muted">{h.phoneMasked}</span></span>
              <button className="btn-ghost px-3 py-1.5 text-xs" disabled={!has("rg.release")} onClick={() => setTarget(h.playerId)}>{t("release")}</button>
            </li>
          ))}
        </ul>
      )}
      <ReleaseModal playerId={target} kind="hunter" onClose={() => setTarget(null)} />
    </>
  );
}

function ReleaseModal({ playerId, kind, onClose }: { playerId: string | null; kind: "rg" | "hunter"; onClose: () => void }) {
  const t = useTranslations("money.rg");
  const tc = useTranslations("common");
  const errText = useErrText();
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const m = useMutation({
    mutationFn: () => (kind === "rg" ? api4.rgRelease(playerId!, note.trim()) : api4.hunterRelease(playerId!, note.trim())),
    onSuccess: () => {
      setNote("");
      void qc.invalidateQueries({ queryKey: ["m-bonus"] });
      void qc.invalidateQueries({ queryKey: ["m-rg"] });
      onClose();
    },
  });
  return (
    <Modal open={!!playerId} onClose={onClose} title={t("releaseTitle")}>
      <div className="space-y-3">
        <p className="text-sm text-muted">{t("releaseHint")}</p>
        <textarea className="input" rows={3} placeholder={t("reason")} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        {m.error && <p className="text-sm text-red-300">{errText(m.error)}</p>}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>{tc("cancel")}</button>
          <button className="btn-primary" onClick={() => m.mutate()} disabled={note.trim().length < 3 || m.isPending}>{t("release")}</button>
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Pagamentos
/** Hora do dia (00-23) de um instante ISO no fuso informado. */
function hourOfDay(iso: string, timeZone?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "0";
  try {
    return String(Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone }).format(d)) % 24);
  } catch {
    return String(d.getUTCHours());
  }
}
/** "YYYY-MM-DD" -> dia/mes curto no idioma da sessao (sem deslocar por fuso). */
function dayLabel(day: string, locale: string): string {
  const d = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? day : new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(d);
}

export function PaymentsTab({ brandId }: { brandId?: string }) {
  const t = useTranslations("money.pay");
  const fmt = useFmt();
  const { locale } = useApp();
  const [days, setDays] = useState(7);
  const q = useQuery({ queryKey: ["m-pay", brandId, days], queryFn: () => api4.payments(brandId, days) });
  return (
    <div className="space-y-5">
      <div className="flex justify-end"><DaysSelect value={days} onChange={setDays} /></div>
      <Wrap q={q}>
        {(d) => {
          const group = new Map<string, { method: string; gateway: string; ok: number; no: number; vol: number }>();
          const hours = new Map<string, { ok: number; no: number }>();
          for (const r of d.byHour) {
            const k = `${r.method}|${r.gateway}`;
            const g = group.get(k) ?? { method: r.method, gateway: r.gateway, ok: 0, no: 0, vol: 0 };
            g.ok += r.approved; g.no += r.refused; g.vol += Number(r.volumeBase);
            group.set(k, g);
            // hora do dia (0-23) no fuso da casa: junta todos os dias do periodo em 24 barras
            const hh = hourOfDay(String(r.hour), d.timezone);
            const h = hours.get(hh) ?? { ok: 0, no: 0 };
            h.ok += r.approved; h.no += r.refused;
            hours.set(hh, h);
          }
          const hourData = [...hours.entries()].map(([h, v]) => ({ hour: `${h}h`, h: Number(h), rate: v.ok + v.no ? Math.round((v.ok / (v.ok + v.no)) * 100) : 0 })).sort((a, b) => a.h - b.h);
          const dayData = d.depositsVsWithdrawals.map((x) => ({ day: dayLabel(x.day, locale), dep: Number(x.depositsBase), wd: Number(x.withdrawalsBase) }));
          return (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label={t("firstDeposit")} value={fmt.pct(d.conversion.firstDeposit.rate)} sub={t("initConf", { a: d.conversion.firstDeposit.confirmed, b: d.conversion.firstDeposit.initiated })} accent />
                <Stat label={t("repeatDeposit")} value={fmt.pct(d.conversion.repeatDeposit.rate)} sub={t("initConf", { a: d.conversion.repeatDeposit.confirmed, b: d.conversion.repeatDeposit.initiated })} />
                <Stat label={t("chargeback")} value={fmt.pct(d.chargeback30d.pct, 2)} sub={<Pill tone={bandTone[d.chargeback30d.band] ?? "gray"}>{t("limit", { p: fmt.pct(d.chargeback30d.schemeLimitPct, 1) })}</Pill>} />
                <Stat label={t("alerts")} value={d.alerts.length} sub={t("alertsSub")} />
              </div>
              <div className="grid gap-5 xl:grid-cols-2">
                <div className="card p-4">
                  <h3 className="mb-2 font-display text-xl">{t("approvalByHour")}</h3>
                  {hourData.length === 0 ? <Empty>{t("noChartData")}</Empty> : <div className="h-56">
                    <ResponsiveContainer>
                      <BarChart data={hourData}>
                        <CartesianGrid stroke="#2a2a31" strokeDasharray="3 3" />
                        <XAxis dataKey="hour" stroke="#8b8b96" fontSize={11} />
                        <YAxis unit="%" domain={[0, 100]} stroke="#8b8b96" fontSize={11} />
                        <Tooltip {...TT} />
                        <Bar dataKey="rate" fill="#FF6A00" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>}
                </div>
                <div className="card p-4">
                  <h3 className="mb-2 font-display text-xl">{t("depVsWd")}</h3>
                  {dayData.length === 0 || dayData.every((x) => x.dep === 0 && x.wd === 0) ? <Empty>{t("noChartData")}</Empty> : <div className="h-56">
                    <ResponsiveContainer>
                      <BarChart data={dayData}>
                        <CartesianGrid stroke="#2a2a31" strokeDasharray="3 3" />
                        <XAxis dataKey="day" stroke="#8b8b96" fontSize={11} />
                        <YAxis stroke="#8b8b96" fontSize={11} />
                        <Tooltip {...TT} />
                        <Legend />
                        <Bar dataKey="dep" name={t("deposits")} fill="#FF6A00" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="wd" name={t("withdrawals")} fill="#6B7280" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>}
                </div>
              </div>
              <Table head={<><Th>{t("method")}</Th><Th>{t("gateway")}</Th><Th right>{t("approved")}</Th><Th right>{t("refused")}</Th><Th right>{t("rate")}</Th><Th right>{t("volume")}</Th></>} min={640}>
                {[...group.values()].map((g) => (
                  <tr key={`${g.method}|${g.gateway}`}>
                    <Td>{g.method}</Td>
                    <Td>{g.gateway}</Td>
                    <Td right>{g.ok}</Td>
                    <Td right>{g.no}</Td>
                    <Td right><Pill tone={g.ok + g.no === 0 ? "gray" : g.ok / (g.ok + g.no) >= 0.9 ? "green" : g.ok / (g.ok + g.no) >= 0.75 ? "yellow" : "red"}>{fmt.pct(g.ok + g.no ? g.ok / (g.ok + g.no) : null, 0)}</Pill></Td>
                    <Td right>{fmt.money(g.vol)}</Td>
                  </tr>
                ))}
              </Table>
              <Table head={<><Th>{t("day")}</Th><Th right>{t("deposits")}</Th><Th right>{t("withdrawals")}</Th><Th right>{t("ratio")}</Th></>} min={460}>
                {d.depositsVsWithdrawals.map((x) => (
                  <tr key={x.day}>
                    <Td>{x.day}</Td>
                    <Td right>{fmt.money(x.depositsBase)}</Td>
                    <Td right>{fmt.money(x.withdrawalsBase)}</Td>
                    <Td right>{x.ratio === null ? "—" : `${x.ratio.toFixed(2)}x`}</Td>
                  </tr>
                ))}
              </Table>
            </>
          );
        }}
      </Wrap>
    </div>
  );
}

// ------------------------------------------------------------------ Saques
export function WithdrawalsTab({ brandId }: { brandId?: string }) {
  const t = useTranslations("money.wd");
  const fmt = useFmt();
  const { openPlayer } = usePlayerDrawer();
  const [days, setDays] = useState(30);
  const q = useQuery({ queryKey: ["m-wd", brandId, days], queryFn: () => api4.withdrawals(brandId, days) });
  return (
    <div className="space-y-5">
      <div className="flex justify-end"><DaysSelect value={days} onChange={setDays} /></div>
      <Wrap q={q}>
        {(d) => (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label={t("median")} value={fmt.dur(d.overall.medianSeconds)} sub={t("sla", { h: d.slaHours })} accent />
              <Stat label={t("p90")} value={fmt.dur(d.overall.p90Seconds)} sub={t("vipSla", { h: d.vipHours })} />
              <Stat label={t("paid")} value={d.overall.paid} />
              <Stat label={t("pending")} value={d.pending.count} sub={d.pending.byAge.map((b) => `${t(`age.${b.bucket}`)}: ${b.count}`).join(" · ")} />
            </div>
            <h3 className="font-display text-xl">{t("byMethod")}</h3>
            <Table head={<><Th>{t("method")}</Th><Th right>{t("paid")}</Th><Th right>{t("median")}</Th><Th right>{t("p90")}</Th></>} min={460}>
              {d.byBrandMethod.map((r) => (
                <tr key={`${r.brandId}|${r.method}`}><Td>{r.method}</Td><Td right>{r.paid}</Td><Td right>{fmt.dur(r.medianSeconds)}</Td><Td right>{fmt.dur(r.p90Seconds)}</Td></tr>
              ))}
            </Table>
            <h3 className="font-display text-xl">{t("pendingList")}</h3>
            {d.pending.items.length === 0 ? <Empty>{t("nonePending")}</Empty> : (
              <Table head={<><Th>{t("player")}</Th><Th>{t("method")}</Th><Th right>{t("amount")}</Th><Th right>{t("waiting")}</Th><Th /></>} min={600}>
                {d.pending.items.map((p) => (
                  <tr key={p.transactionId} className="cursor-pointer hover:bg-panel2/50" onClick={() => openPlayer(p.playerId)}>
                    <Td>{p.externalId} <span className="text-xs text-muted">{p.phoneMasked}</span></Td>
                    <Td>{p.method}</Td>
                    <Td right>{fmt.money(p.amountBase)}</Td>
                    <Td right>{fmt.dur(p.ageSeconds)}</Td>
                    <Td>
                      <span className="flex gap-1">
                        {p.vip && <Pill tone="orange">VIP</Pill>}
                        {p.overVip ? <Pill tone="red">{t("overVip")}</Pill> : p.overSla ? <Pill tone="yellow">{t("overSla")}</Pill> : null}
                      </span>
                    </Td>
                  </tr>
                ))}
              </Table>
            )}
          </>
        )}
      </Wrap>
    </div>
  );
}

// ------------------------------------------------------------------ Cohort
export function CohortTab({ brandId }: { brandId?: string }) {
  const t = useTranslations("money.cohort");
  const fmt = useFmt();
  const [by, setBy] = useState<"week" | "month">("month");
  const [base, setBase] = useState<"ftd" | "registro">("ftd");
  const q = useQuery({ queryKey: ["m-cohort", brandId, by, base], queryFn: () => api4.cohorts(brandId, by, base) });
  const cell = (v: number | null) => {
    if (v === null) return <span className="text-muted">—</span>;
    return <span className="rounded-md px-1.5 py-0.5" style={{ background: `rgba(255,106,0,${Math.min(0.55, v * 0.9)})` }}>{fmt.pct(v, 0)}</span>;
  };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap justify-end gap-2">
        <select className="input w-auto" value={by} onChange={(e) => setBy(e.target.value as "week" | "month")} aria-label={t("by")}>
          <option value="month">{t("month")}</option>
          <option value="week">{t("week")}</option>
        </select>
        <select className="input w-auto" value={base} onChange={(e) => setBase(e.target.value as "ftd" | "registro")} aria-label={t("base")}>
          <option value="ftd">{t("baseFtd")}</option>
          <option value="registro">{t("baseReg")}</option>
        </select>
      </div>
      <Wrap q={q}>
        {(d) =>
          d.rows.length === 0 ? <Empty>{t("empty")}</Empty> : (
            <>
              <Table head={<><Th>{t("cohort")}</Th><Th right>{t("players")}</Th><Th right>FTD</Th><Th right>D1</Th><Th right>D7</Th><Th right>D30</Th><Th right>D90</Th><Th right>{t("redeposit30")}</Th><Th right>{t("valuePerFtd")}</Th></>} min={820}>
                {d.rows.map((r) => (
                  <tr key={`${r.group?.key ?? ""}${r.cohort}`}>
                    <Td>{r.cohort}{r.group?.label ? ` · ${r.group.label}` : ""}</Td>
                    <Td right>{r.players}</Td>
                    <Td right>{r.ftds}</Td>
                    <Td right>{cell(r.d1)}</Td>
                    <Td right>{cell(r.d7)}</Td>
                    <Td right>{cell(r.d30)}</Td>
                    <Td right>{cell(r.d90)}</Td>
                    <Td right>{cell(r.redeposit30d)}</Td>
                    <Td right>{fmt.money(r.valuePerFtdBase)}</Td>
                  </tr>
                ))}
              </Table>
              <p className="text-xs text-muted">{t("nullHint")} · {d.timezone}</p>
            </>
          )
        }
      </Wrap>
    </div>
  );
}

// ------------------------------------------------------------------ Jogo responsavel
export function RgTab({ brandId }: { brandId?: string }) {
  const t = useTranslations("money.rg");
  const has = useHas();
  const { openPlayer } = usePlayerDrawer();
  const q = useQuery({ queryKey: ["m-rg", brandId], queryFn: () => api4.rgPanel(brandId) });
  const al = useQuery({ queryKey: ["m-alerts", brandId, false], queryFn: () => api4.alerts(brandId, false) });
  const [target, setTarget] = useState<string | null>(null);
  const harm = (al.data?.items ?? []).filter((a) => a.kind === "risco_dano" && a.player);
  return (
    <div className="space-y-5">
      <Wrap q={q}>
        {(d) => (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label={t("level2")} value={d.level2} sub={t("level2Sub")} />
              <Stat label={t("level3")} value={<span className="text-down">{d.level3}</span>} sub={t("level3Sub")} />
              <Stat label={t("suppressed")} value={d.offersSuppressed} sub={t("lastDays", { n: d.days })} />
              <Stat label={t("careDone")} value={d.careContactsDone} sub={t("lastDays", { n: d.days })} />
            </div>
            {Object.keys(d.signals).length > 0 && (
              <div className="flex flex-wrap gap-2">
                {Object.entries(d.signals).map(([k, n]) => <span key={k} className="chip">{k}: {n}</span>)}
              </div>
            )}
          </>
        )}
      </Wrap>
      <h3 className="font-display text-xl">{t("flagged")}</h3>
      {al.error ? <QueryError error={al.error} /> : harm.length === 0 ? <Empty>{t("noneFlagged")}</Empty> : (
        <Table head={<><Th>{t("player")}</Th><Th>{t("level")}</Th><Th>{t("when")}</Th><Th /></>} min={560}>
          {harm.map((a) => {
            const lvl = Number((a.details as { level?: unknown } | null)?.level ?? 0);
            return (
              <tr key={a.id}>
                <Td><button onClick={() => openPlayer(a.player!.id)}>{a.player!.externalId}</button> <span className="text-xs text-muted">{a.player!.phoneMasked}</span></Td>
                <Td><Pill tone={lvl >= 3 ? "red" : "yellow"}>{lvl ? t("levelN", { n: lvl }) : "—"}</Pill></Td>
                <Td>{a.at.slice(0, 16).replace("T", " ")}</Td>
                <Td><button className="btn-ghost px-3 py-1.5 text-xs" disabled={!has("rg.release")} onClick={() => setTarget(a.player!.id)}>{t("release")}</button></Td>
              </tr>
            );
          })}
        </Table>
      )}
      <ReleaseModal playerId={target} kind="rg" onClose={() => setTarget(null)} />
    </div>
  );
}

// ------------------------------------------------------------------ Alertas
export function AlertsTab({ brandId }: { brandId?: string }) {
  const t = useTranslations("money.alerts");
  const has = useHas();
  const qc = useQueryClient();
  const errText = useErrText();
  const [open, setOpen] = useState(true);
  const q = useQuery({ queryKey: ["m-alerts", brandId, open], queryFn: () => api4.alerts(brandId, open) });
  const ack = useMutation({ mutationFn: (id: string) => api4.ackAlert(id), onSuccess: () => void qc.invalidateQueries({ queryKey: ["m-alerts"] }) });
  const detail = (a: MoneyAlert) => {
    // traduz pelo codigo da API quando houver traducao; senao usa o texto tecnico atual
    if (a.code && t.has(`codes.${a.code}`)) {
      try {
        return t(`codes.${a.code}`, (a.params ?? {}) as Record<string, string | number>);
      } catch {
        /* cai no fallback */
      }
    }
    return Object.entries(a.details ?? {})
      .filter(([, v]) => ["string", "number", "boolean"].includes(typeof v))
      .slice(0, 4)
      .map(([k, v]) => `${k}: ${String(v)}`)
      .join(" · ");
  };
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <select className="input w-auto" value={open ? "1" : "0"} onChange={(e) => setOpen(e.target.value === "1")}>
          <option value="1">{t("onlyOpen")}</option>
          <option value="0">{t("all")}</option>
        </select>
      </div>
      {ack.error && <p className="text-sm text-red-300">{errText(ack.error)}</p>}
      <Wrap q={q}>
        {(d) =>
          d.items.length === 0 ? <Empty>{t("empty")}</Empty> : (
            <ul className="card divide-y divide-line/40">
              {d.items.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                  <Pill tone={a.ackAt ? "gray" : "orange"}>{t.has(`kind.${a.kind}`) ? t(`kind.${a.kind}`) : a.kind}</Pill>
                  <span className="text-xs text-muted">{a.at.slice(0, 16).replace("T", " ")}</span>
                  <span className="min-w-[160px] flex-1 text-xs text-muted">{a.player?.externalId} {detail(a)}</span>
                  {a.ackAt ? <span className="text-xs text-up">{t("acked")}</span> : (
                    <button className="btn-ghost px-3 py-1.5 text-xs" disabled={!has("dashboard.read") || ack.isPending} onClick={() => ack.mutate(a.id)}>{t("ack")}</button>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </Wrap>
    </div>
  );
}

export function ChargebacksTab({ brandId }: { brandId?: string }) {
  const t = useTranslations("chargebacks");
  const fmt = useFmt();
  const { locale, chinese } = useApp();
  const { openPlayer } = usePlayerDrawer();
  const [days, setDays] = useState(30);
  const q = useQuery({ queryKey: ["chargebacks", brandId, days], queryFn: () => api4.chargebacks(brandId, days) });
  const metricHead = <><Th right>{t("count")}</Th><Th right>{t("deposits")}</Th><Th right>{t("rate")}</Th></>;
  const metrics = (r: { chargebacks: number; deposits: number; rate: number | null }) =>
    <><Td right>{r.chargebacks}</Td><Td right>{r.deposits}</Td><Td right>{fmt.pct(r.rate, 2)}</Td></>;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{t("definition")}</p>
        <DaysSelect value={days} onChange={setDays} />
      </div>
      <Wrap q={q}>
        {(data) => <>
          {data.brands.map((brand) => (
            <section key={brand.id} className="space-y-3">
              <h2 className="text-lg font-semibold">{brand.name}</h2>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                <Stat label={t("total")} value={fmt.money(brand.totalBase)} />
                <Stat label={t("count")} value={brand.chargebacks} />
                <Stat label={t("rate")} value={fmt.pct(brand.rate, 2)} />
              </div>
              {brand.byPayment.length > 0 && (
                <Table min={480} head={<><Th>{t("method")}</Th><Th>{t("gateway")}</Th>{metricHead}</>}>
                  {brand.byPayment.map((r) => (
                    <tr key={JSON.stringify([r.method, r.gateway])}><Td>{r.method ?? "—"}</Td><Td>{r.gateway ?? "—"}</Td>{metrics(r)}</tr>
                  ))}
                </Table>
              )}
              {brand.bySource.length > 0 && (
                <Table min={400} head={<><Th>{t("source")}</Th>{metricHead}</>}>
                  {brand.bySource.map((r) => <tr key={r.source}><Td>{t(`origins.${r.source}`)}</Td>{metrics(r)}</tr>)}
                </Table>
              )}
            </section>
          ))}
          <section className="space-y-3">
            <h2 className="text-lg font-semibold">{t("recent")}</h2>
            {data.recent.length === 0 ? <p className="text-sm text-muted">{t("empty")}</p> : (
              <Table head={<><Th>{t("date")}</Th><Th>{t("brand")}</Th><Th>{t("player")}</Th><Th right>{t("amount")}</Th><Th>{t("reason")}</Th></>}>
                {data.recent.map((r) => (
                  <tr key={r.id}>
                    <Td>{dateTime(r.at, locale)}</Td>
                    <Td>{data.brands.find((b) => b.id === r.brandId)?.name}</Td>
                    <Td>
                      <button className="text-accent underline" onClick={() => openPlayer(r.playerId)}>{r.externalId}</button>
                      {r.repeated && <span className="ml-2"><Pill tone="yellow">{t("repeated")}</Pill></span>}
                    </Td>
                    <Td right>{r.amount && r.currency ? money(r.amount, r.currency, locale, { chinese }) : "—"}</Td>
                    <Td>{r.reason || "—"}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </section>
        </>}
      </Wrap>
    </div>
  );
}
