"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from "recharts";
import { ArrowUpRight, AlertTriangle, Clock, Flame, Hourglass, Users2, Wallet, Repeat, Radio } from "lucide-react";
import { TEMPERATURE_COLORS, TEMPERATURE_ICONS, type DashboardSummary } from "@crm/shared/browser";
import { ds } from "@/lib/data";
import { useApp } from "@/components/providers";
import { Delta, Skeleton } from "@/components/ui";
import { money, num, percent, duration, dateShort } from "@/lib/format";
import { cn } from "@/lib/cn";
import { LiveFeed } from "@/components/live-feed";
import { HelpButton } from "@/components/help-button";
import { AiAnalysisCard } from "@/components/ai-analyses";
import { AskDataBox, ManagerPanel, TokenBalanceNotice } from "@/components/ai";
import { PeriodFilter, usePeriodSelection } from "@/components/period-filter";
import { OperationsGlobe } from "@/components/operations-globe";

export default function DashboardPage() {
  const t = useTranslations("dashboard");
  const tf = useTranslations("periodFilter");
  const tu = useTranslations("units");
  const tt = useTranslations("temp");
  const ts = useTranslations("source");
  const router = useRouter();
  const { user, brandId, brand, locale, chinese } = useApp();
  const period = usePeriodSelection(brand?.settings.timezone ?? user.timezone);
  const q = useQuery({
    queryKey: ["dashboard", brandId, period.value.from, period.value.to, period.value.timezone],
    queryFn: () => ds.dashboard({ brandId: brandId || undefined, from: period.value.from, to: period.value.to, timezone: period.value.timezone }),
    refetchInterval: 30_000,
  });
  const d = q.data;
  const cur = d?.baseCurrency ?? "USD";
  const m = (v: string | number, compact = false) => money(v, cur, locale, { chinese, compact });
  const units = { d: tu("d"), h: tu("h"), min: tu("min"), s: tu("s") };
  const rangeHint = d ? `${d.selectedPeriod.from} — ${d.selectedPeriod.to} · ${d.selectedPeriod.timezone}` : "";
  const chartDays = d ? groupDepositRows(d.depositsByDay, period.value.grain) : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title-h font-display text-4xl leading-none md:text-5xl">
            {t("hello", { name: user.name })} <span className="text-accent">👋</span>
          </h1>
          <p className="page-title-sub mt-1.5 text-sm text-muted">{brand ? t("subtitleBrand", { brand: brand.name }) : t("subtitleAll")}</p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-up opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-up" />
          </span>
          {t("live")} · {t("baseCurrency", { cur })}
          <HelpButton />
        </div>
      </div>

      <PeriodFilter value={period.value} onPreset={period.setPreset} onFrom={period.setFrom} onTo={period.setTo} onTimezone={period.setTimezone} onGrain={period.setGrain} />

      {d && <OperationsGlobe summary={d} locale={locale} currency={d.baseCurrency} timezone={period.value.timezone} />}

      <div className="grid gap-4 xl:grid-cols-2">
        <ManagerPanel />
        <TokenBalanceNotice />
        <AskDataBox />
        {brandId && <AiAnalysisCard key={brandId} kind="owner_analysis" brandId={brandId} />}
      </div>

      {!d ? (
        <div className="grid gap-4 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-36" />
          ))}
        </div>
      ) : (
        <>
          {/* Linha 1: 4 numeros + barras */}
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
            <div className="grid grid-cols-2 gap-4" data-tour="dash-stats">
              <Stat highlight icon={<Wallet size={16} />} label={t("periodStats.deposits")} value={m(d.selectedPeriod.deposits)} delta={null} hint={rangeHint} />
              <Stat icon={<Flame size={16} />} label={t("periodStats.firstDeposits")} value={num(d.selectedPeriod.firstDeposits, locale, chinese)} delta={null} hint={rangeHint} />
              <Stat icon={<Users2 size={16} />} label={t("periodStats.registrations")} value={num(d.selectedPeriod.registrations, locale, chinese)} delta={null} hint={rangeHint} />
              <Stat icon={<Repeat size={16} />} label={t("periodStats.netDeposits")} value={d.selectedPeriod.netDeposits === null ? "—" : m(d.selectedPeriod.netDeposits)} delta={null} hint={rangeHint} />
            </div>
            <div className="card p-5" id="deposits">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="font-display text-2xl leading-none">{t("depositsByDay")}</h2>
                  <p className="text-xs text-muted">{rangeHint} · {tf(`grains.${period.value.grain}`)}</p>
                </div>
                <Link href="/board" className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black" aria-label={t("openBoard")}>
                  <ArrowUpRight size={18} />
                </Link>
              </div>
              <div className="h-56">
                <ResponsiveContainer>
                  <BarChart data={chartDays.map((x) => ({ ...x, v: Number(x.valueBase), label: dateShort(x.date, locale) }))} margin={{ left: 0, right: 4 }}>
                    <CartesianGrid vertical={false} stroke="#2A2A31" strokeDasharray="3 3" />
                    <XAxis dataKey="label" tick={{ fill: "#8A8F98", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "#8A8F98", fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={(v) => money(v, cur, locale, { compact: true, chinese })} width={84} />
                    <Tooltip cursor={{ fill: "#ffffff08" }} contentStyle={{ background: "#1E1E24", border: "1px solid #2A2A31", borderRadius: 12 }} labelStyle={{ color: "#ECECEF" }} formatter={(v: number) => [m(v), t("deposits")]} />
                    <Bar dataKey="v" radius={[6, 6, 0, 0]} fill="#5B8CFF" maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <Stat icon={<Wallet size={16} />} label={t("periodStats.depositCount")} value={num(d.selectedPeriod.depositCount, locale, chinese)} delta={null} hint={rangeHint} />
            <Stat icon={<Users2 size={16} />} label={t("periodStats.depositors")} value={num(d.selectedPeriod.depositors, locale, chinese)} delta={null} hint={rangeHint} />
            <Stat icon={<Wallet size={16} />} label={t("periodStats.averageTicket")} value={d.selectedPeriod.depositCount ? m(Number(d.selectedPeriod.deposits) / d.selectedPeriod.depositCount) : "—"} delta={null} hint={rangeHint} />
            <Stat icon={<Repeat size={16} />} label={t("periodStats.depositsPerDepositor")} value={d.selectedPeriod.depositors ? num(d.selectedPeriod.depositCount / d.selectedPeriod.depositors, locale, chinese) : "—"} delta={null} hint={rangeHint} />
            <Stat icon={<Wallet size={16} />} label={t("periodStats.withdrawals")} value={d.selectedPeriod.withdrawals === null ? "—" : m(d.selectedPeriod.withdrawals)} delta={null} hint={rangeHint} />
            <Stat icon={<AlertTriangle size={16} />} label={t("periodStats.chargebacks")} value={d.selectedPeriod.chargebacks === null ? "—" : m(d.selectedPeriod.chargebacks)} delta={null} hint={rangeHint} />
          </div>

          {/* Linha 2: dinheiro em risco, pendentes, 2o deposito, temperatura */}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <div className="card relative overflow-hidden p-5" data-tour="dash-risk">
              <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-accent/25 blur-3xl" />
              <div className="mb-2 flex items-center gap-2 text-sm text-muted">
                <AlertTriangle size={16} className="text-accent" /> {t("revenueAtRisk")}
              </div>
              <div className="font-display text-5xl leading-none text-accent">{m(d.revenueAtRiskBase)}</div>
              <p className="mt-2 text-xs text-muted">{t("revenueAtRiskDesc")}</p>
              <button onClick={() => router.push("/board?temp=morno,frio")} className="btn-ghost mt-4 w-full text-xs">
                {t("seeWhoIsCooling")}
              </button>
            </div>

            <div className="card p-5">
              <div className="mb-2 flex items-center gap-2 text-sm text-muted">
                <Hourglass size={16} /> {t("pending")}
              </div>
                <div className="font-display text-5xl leading-none">
                {num(d.selectedPeriod.pendingDeposits, locale, chinese)} <span className="text-2xl text-muted">{t("orders")}</span>
              </div>
              <p className="mt-2 text-xs text-muted">{t("pendingDesc", { value: m(d.selectedPeriod.pendingValue) })}</p>
              <div className="mt-4 flex items-center gap-2 rounded-xl bg-panel2 px-3 py-2 text-xs text-muted">
                <Clock size={14} /> {t("avgTtfd")}: <b className="text-white">{duration(d.selectedPeriod.avgTimeToFirstDepositSec, units)}</b>
              </div>
            </div>

            <SecondDeposit d={d} />

            <div className="card p-5" data-tour="dash-temperature">
              <h2 className="font-display text-2xl leading-none">{t("temperature")}</h2>
              <p className="mb-2 text-xs text-muted">{t("temperatureScope")}</p>
              <div className="flex items-center gap-2">
                <div className="h-32 w-32 shrink-0">
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie data={d.temperatureDistribution} dataKey="count" nameKey="temperature" innerRadius={34} outerRadius={60} paddingAngle={2} stroke="none" onClick={(x: { temperature?: string }) => x.temperature && router.push(`/board?temp=${x.temperature}`)}>
                        {d.temperatureDistribution.map((x) => (
                          <Cell key={x.temperature} fill={TEMPERATURE_COLORS[x.temperature]} className="cursor-pointer" />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={{ background: "#1E1E24", border: "1px solid #2A2A31", borderRadius: 12 }} itemStyle={{ color: "#ECECEF" }} formatter={(v: number, n: string) => [v, tt(n as never)]} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <ul className="min-w-0 flex-1 space-y-1 text-xs">
                  {d.temperatureDistribution.map((x) => (
                    <li key={x.temperature}>
                      <Link href={`/board?temp=${x.temperature}`} className="flex items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-panel2">
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: TEMPERATURE_COLORS[x.temperature] }} />
                        <span className="whitespace-nowrap">{TEMPERATURE_ICONS[x.temperature]} {tt(x.temperature)}</span>
                        <span className="ml-auto font-semibold">{num(x.count, locale, chinese)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          {/* Linha 3: funil, origens, casas, ao vivo */}
          <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-[1fr_1.2fr_1fr]">
            <Funnel d={d} />
            <div className="card p-5">
              <h2 className="font-display text-2xl leading-none">{t("topSources")}</h2>
              <p className="mb-3 text-xs text-muted">{t("topSourcesDesc")}</p>
              <div className="space-y-2">
                {d.topSources.map((s, i) => {
                  const max = Number(d.topSources[0]?.depositedBase ?? 1) || 1;
                  return (
                    <div key={s.label + i} className="rounded-xl bg-panel2 px-3 py-2">
                      <div className="flex items-center gap-2 text-sm">
                        <span className="w-4 text-xs text-muted">{i + 1}</span>
                        <span className="min-w-0 flex-1 truncate font-medium">{s.label || ts(s.type)}</span>
                        <span className="text-[10px] uppercase text-muted">{ts(s.type)}</span>
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
                          <div className="h-full rounded-full bg-chart" style={{ width: `${(Number(s.depositedBase) / max) * 100}%` }} />
                        </div>
                        <span className="w-20 text-right text-xs font-semibold">{m(s.depositedBase, true)}</span>
                        <span className="w-14 text-right text-[11px] text-muted">{t("ftdShort", { n: s.ftd })}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="space-y-4">
              {d.byBrand.length > 1 && (
                <div className="card p-5">
                  <h2 className="mb-3 font-display text-2xl leading-none">{t("byBrand")}</h2>
                  <div className="space-y-2">
                    {d.byBrand.map((b) => (
                      <div key={b.brandId} className="flex items-center gap-3 rounded-xl bg-panel2 px-3 py-2 text-sm">
                        <span className="min-w-0 flex-1 truncate font-medium">{b.name}</span>
                        <span className="text-xs text-muted">{t("ftdShort", { n: b.ftdPeriod })}</span>
                        <span className="w-24 text-right font-semibold">{m(b.depositsPeriodBase)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="card p-5" data-tour="dash-live-feed">
                <h2 className="mb-3 flex items-center gap-2 font-display text-2xl leading-none">
                  <Radio size={18} className="text-accent" /> {t("liveFeed")}
                </h2>
                <LiveFeed />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function groupDepositRows(rows: DashboardSummary["depositsByDay"], grain: "day" | "week" | "month") {
  const grouped = new Map<string, { date: string; valueBase: string; count: number }>();
  for (const row of rows) {
    const date = new Date(`${row.date}T12:00:00Z`);
    if (grain === "month") date.setUTCDate(1);
    if (grain === "week") date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    const key = date.toISOString().slice(0, 10);
    const current = grouped.get(key) ?? { date: key, valueBase: "0", count: 0 };
    current.valueBase = (Number(current.valueBase) + Number(row.valueBase)).toFixed(2);
    current.count += row.count;
    grouped.set(key, current);
  }
  return [...grouped.values()];
}

function Stat({ label, value, delta, hint, icon, highlight }: { label: string; value: string; delta: number | null; hint: string; icon: React.ReactNode; highlight?: boolean }) {
  return (
    <div className={cn("relative rounded-card p-4 md:p-5", highlight ? "bg-[#F4F4F6] text-black" : "card")}>
      <div className={cn("mb-4 flex items-center justify-between text-xs md:text-sm", highlight ? "text-black/60" : "text-muted")}>
        <span className="flex items-center gap-1.5">
          {icon}
          {label}
        </span>
        <span className={cn("flex h-7 w-7 items-center justify-center rounded-full", highlight ? "bg-accent text-black" : "bg-panel2 text-muted")}>
          <ArrowUpRight size={14} />
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-3xl leading-none md:text-4xl">{value}</span>
        <Delta value={delta} />
      </div>
      <div className={cn("mt-1 text-[11px]", highlight ? "text-black/50" : "text-muted")}>{hint}</div>
    </div>
  );
}

function SecondDeposit({ d }: { d: DashboardSummary }) {
  const t = useTranslations("dashboard");
  const { locale } = useApp();
  const s = d.selectedPeriod.secondDeposit;
  return (
    <div className={cn("card p-5", s.alert && "border-down/50")}>
      <div className="mb-2 flex items-center gap-2 text-sm text-muted">
        <Repeat size={16} /> {t("secondDeposit")}
      </div>
      <div className="flex items-end gap-3">
        <div className="font-display text-5xl leading-none">{percent(s.rate, locale, 0)}</div>
        <div className="pb-1 text-xs text-muted">{t("secondRate")}</div>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-line">
        <div className={cn("h-full rounded-full", s.alert ? "bg-down" : "bg-accent")} style={{ width: `${Math.min(100, (s.rate ?? 0) * 100)}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-muted">
        <span>{t("healthyRange")}</span>
        <span>{t("within48h")}: {percent(s.withinWindowRate, locale, 0)}</span>
      </div>
      <p className="mt-3 rounded-xl bg-panel2 px-3 py-2 text-xs">{s.eligible ? t("secondCohort", { returned: s.returnedCount, eligible: s.eligible }) : t("noMatureSecondCohort")}</p>
      <p className="mt-2 text-xs text-muted">{t("awaiting", { count: s.awaitingCount })}</p>
      {s.alert && <p className="mt-2 text-xs text-down">{t("secondAlert")}</p>}
    </div>
  );
}

function Funnel({ d }: { d: DashboardSummary }) {
  const t = useTranslations("dashboard");
  const { locale, chinese } = useApp();
  const steps = [
    { k: "funnelRegistered", v: d.funnel.registered },
    { k: "funnelFtd", v: d.funnel.ftd },
    { k: "funnelSecond", v: d.funnel.second },
    { k: "funnelThird", v: d.funnel.thirdPlus },
  ] as const;
  const max = steps[0].v || 1;
  return (
    <div className="card p-5">
      <h2 className="mb-1 font-display text-2xl leading-none">{t("funnel")}</h2>
      <p className="mb-4 text-xs text-muted">{t("funnelScope")}</p>
      <div className="space-y-3">
        {steps.map((s, i) => (
          <div key={s.k}>
            <div className="mb-1 flex justify-between text-xs">
              <span className="text-muted">{t(s.k)}</span>
              <span>
                <b>{num(s.v, locale, chinese)}</b>
                {i > 0 && <span className="ml-2 text-muted">{percent(steps[i - 1].v ? s.v / steps[i - 1].v : null, locale, 0)}</span>}
              </span>
            </div>
            <div className="h-7 overflow-hidden rounded-lg bg-panel2">
              <div className="h-full rounded-lg" style={{ width: `${Math.max(3, (s.v / max) * 100)}%`, background: ["#5B8CFF", "#FF8A00", "#FF6A00", "#FF3D00"][i] }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
