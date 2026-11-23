"use client";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Columns3, Plus, ShieldAlert, Star, UserPlus } from "lucide-react";
import { f3, isModuleLocked, type RankingSort, type UnknownRef } from "@/lib/data/fase3";
import { useApp } from "@/components/providers";
import { PageTitle, Skeleton } from "@/components/ui";
import { Pill, QueryError, Stat, useBrandFilter } from "@/components/p2";
import { InfluencerForm, LockedNote, SealPill, useAdvanced, useErrText } from "@/components/influencers";
import { dateTime, money, num, percent } from "@/lib/format";
import { cn } from "@/lib/cn";

const thisMonth = () => new Date().toISOString().slice(0, 7);

export default function InfluencersPage() {
  const t = useTranslations("inf");
  const { brands, can } = useApp();
  const brandId = useBrandFilter();
  const router = useRouter();
  const [tab, setTab] = useState<"ranking" | "unknown" | "fraud">("ranking");
  const [creating, setCreating] = useState<{ refId?: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const unknownQ = useQuery({ queryKey: ["unknown-refs", brandId], queryFn: () => f3.unknownRefs(brandId) });

  return (
    <div>
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        actions={
          <button className="btn-primary" data-tour="influencer-new" onClick={() => setCreating({})} disabled={!can("influencers.manage")}>
            <Plus size={15} /> {t("new")}
          </button>
        }
      />
      {notice && <p className="mb-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">{notice}</p>}
      <div className="mb-5 inline-flex rounded-xl border border-line bg-panel p-0.5" role="tablist">
        {(["ranking", "unknown", "fraud"] as const).map((k) => (
          <button key={k} role="tab" data-tour={`influencer-tab-${k}`} aria-selected={tab === k} onClick={() => setTab(k)} className={cn("flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-sm", tab === k ? "bg-white text-black" : "text-muted hover:text-white")}>
            {t(`tabs.${k}`)}
            {k === "unknown" && (unknownQ.data?.length ?? 0) > 0 && <span className="rounded-full bg-accent px-1.5 text-[10px] font-bold text-black">{unknownQ.data!.length}</span>}
          </button>
        ))}
      </div>
      {tab === "ranking" && <Ranking />}
      {tab === "unknown" && <UnknownRefs q={unknownQ} onCreate={(refId) => setCreating({ refId })} />}
      {tab === "fraud" && <FraudCases />}
      {creating && (
        <InfluencerForm
          defaultBrand={brandId ?? brands[0]?.id ?? ""}
          refId={creating.refId}
          onClose={() => setCreating(null)}
          onSaved={(id, retro) => {
            setCreating(null);
            setNotice(retro ? t("retroLinked", { n: retro }) : null);
            router.push(`/influencers/${id}${retro ? `?retro=${retro}` : ""}`);
          }}
        />
      )}
    </div>
  );
}

function Ranking() {
  const t = useTranslations("inf");
  const { locale, chinese, baseCurrency, brands } = useApp();
  const brandId = useBrandFilter();
  const advanced = useAdvanced();
  const [period, setPeriod] = useState(thisMonth());
  const [sort, setSort] = useState<RankingSort>("ngr");
  const q = useQuery({ queryKey: ["ranking", brandId, period, sort], queryFn: () => f3.ranking({ brandId, period, sort }) });
  const items = q.data?.items ?? [];
  const ftds = items.reduce((s, x) => s + x.ftds, 0);
  const regs = items.reduce((s, x) => s + x.cadastros, 0);
  const dep = items.reduce((s, x) => s + Number(x.depositadoBase), 0);
  const comm = items.reduce((s, x) => s + Number(x.comissao ?? 0), 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("kpi.active")} value={items.filter((x) => x.influencer.status === "ativo").length} sub={t("kpi.total", { n: items.length })} />
        <Stat label={t("kpi.ftds")} value={num(ftds, locale, chinese)} sub={t("kpi.regs", { n: num(regs, locale, chinese) })} accent />
        <Stat label={t("kpi.deposited")} value={money(dep, baseCurrency, locale, { chinese, compact: true })} sub={t("kpi.period", { p: period })} />
        <Stat label={t("kpi.commission")} value={money(comm, baseCurrency, locale, { chinese, compact: true })} sub={t("kpi.commissionSub")} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input w-auto py-1.5 text-xs" type="month" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} aria-label={t("period")} />
        <select className="input w-auto py-1.5 text-xs" value={sort} onChange={(e) => setSort(e.target.value as RankingSort)} aria-label={t("sortBy")}>
          {(["ngr", "comissao", "depositado", "ftds", "cadastros"] as const).map((k) => (
            <option key={k} value={k}>
              {t(`sort.${k}`)}
            </option>
          ))}
        </select>
        {!advanced && <span className="text-[11px] text-muted">{t("sealLockedHint")}</span>}
      </div>
      {q.isLoading && <Skeleton className="h-60" />}
      {q.error && <QueryError error={q.error} />}
      {q.data && (
        <div className="card overflow-x-auto" data-tour="influencer-ranking">
          <table className="w-full min-w-[1000px] text-sm">
            <thead>
              <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">#</th>
                <th className="px-2 py-3 font-medium">{t("col.influencer")}</th>
                <th className="px-2 py-3 font-medium">{t("col.seal")}</th>
                <th className="px-2 py-3 text-right font-medium">{t("col.regs")}</th>
                <th className="px-2 py-3 text-right font-medium">FTD</th>
                <th className="px-2 py-3 text-right font-medium">{t("col.conv")}</th>
                <th className="px-2 py-3 text-right font-medium">{t("col.second")}</th>
                <th className="px-2 py-3 text-right font-medium">D30</th>
                <th className="px-2 py-3 text-right font-medium">{t("col.deposited")}</th>
                <th className="px-2 py-3 text-right font-medium">NGR</th>
                <th className="px-2 py-3 text-right font-medium">{t("col.commission")}</th>
                <th className="px-2 py-3 text-right font-medium">{t("col.cpf")}</th>
                <th className="px-5 py-3 text-right font-medium">ROI</th>
              </tr>
            </thead>
            <tbody>
              {items.map((x, i) => (
                <tr key={x.influencer.id} className="border-b border-line/40 hover:bg-panel2/50">
                  <td className="px-5 py-3 font-display text-xl text-muted">{i + 1}</td>
                  <td className="px-2 py-3">
                    <Link href={`/influencers/${x.influencer.id}`} className="font-medium hover:text-accent">
                      {x.influencer.name}
                    </Link>
                    <div className="flex items-center gap-1.5 text-[11px] text-muted">
                      <span className="font-mono">{x.influencer.refId}</span>
                      {!brandId && <span>· {brands.find((b) => b.id === x.brandId)?.name}</span>}
                      {x.influencer.status !== "ativo" && <Pill>{t(`status.${x.influencer.status}`)}</Pill>}
                    </div>
                  </td>
                  <td className="px-2 py-3"><SealPill q={x.selo} locked={!advanced} /></td>
                  <td className="px-2 py-3 text-right tabular-nums">{num(x.cadastros, locale, chinese)}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{num(x.ftds, locale, chinese)}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{percent(x.conversao, locale, 0)}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{percent(x.taxaSegundoDeposito, locale, 0)}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{percent(x.retencaoD30, locale, 0)}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{money(x.depositadoBase, baseCurrency, locale, { chinese, compact: true })}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{x.ngr !== null ? money(x.ngr, x.moedaAcordo ?? baseCurrency, locale, { chinese, compact: true }) : "—"}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{x.comissao !== null ? money(x.comissao, x.moedaAcordo ?? baseCurrency, locale, { chinese, compact: true }) : "—"}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{x.custoPorFtd !== null ? money(x.custoPorFtd, x.moedaAcordo ?? baseCurrency, locale, { chinese }) : "—"}</td>
                  <td className={cn("px-5 py-3 text-right tabular-nums", x.roi !== null && (x.roi >= 0 ? "text-up" : "text-down"))}>{x.roi !== null ? `${(x.roi * 100).toFixed(0)}%` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {items.length === 0 && (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-muted">
              <Star size={22} />
              {t("empty")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function UnknownRefs({ q, onCreate }: { q: UseQueryResult<UnknownRef[]>; onCreate: (refId: string) => void }) {
  const t = useTranslations("inf.unknown");
  const { locale, chinese, can, brands } = useApp();
  return (
    <div className="space-y-3">
      <p className="max-w-3xl text-sm text-muted">{t("intro")}</p>
      {q.isLoading && <Skeleton className="h-40" />}
      {q.error && <QueryError error={q.error} />}
      {q.data && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">ref_id</th>
                <th className="px-2 py-3 text-right font-medium">{t("players")}</th>
                <th className="px-2 py-3 text-right font-medium">FTD</th>
                <th className="px-2 py-3 font-medium">{t("seen")}</th>
                <th className="px-5 py-3 text-right font-medium" />
              </tr>
            </thead>
            <tbody>
              {q.data.map((r) => (
                <tr key={r.brandId + r.refId} className="border-b border-line/40">
                  <td className="px-5 py-3">
                    <span className="font-mono font-semibold">{r.refId}</span>
                    <div className="text-[11px] text-muted">{brands.find((b) => b.id === r.brandId)?.name}</div>
                  </td>
                  <td className="px-2 py-3 text-right tabular-nums">{num(r.players, locale, chinese)}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{num(r.ftds, locale, chinese)}</td>
                  <td className="px-2 py-3 text-xs text-muted">
                    {dateTime(r.firstSeen, locale)} → {dateTime(r.lastSeen, locale)}
                  </td>
                  <td className="px-5 py-3">
                    <div className="flex justify-end gap-1.5">
                      <Link href={`/board?inf=${encodeURIComponent(r.refId)}`} className="btn-ghost px-2.5 py-1 text-xs">
                        <Columns3 size={13} /> Kanban
                      </Link>
                      <button className="btn-primary px-2.5 py-1 text-xs" onClick={() => onCreate(r.refId)} disabled={!can("influencers.manage")}>
                        <UserPlus size={13} /> {t("register")}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {q.data.length === 0 && <div className="px-4 py-10 text-center text-sm text-muted">{t("empty")}</div>}
        </div>
      )}
    </div>
  );
}

function FraudCases() {
  const t = useTranslations("inf.fraud");
  const { brands, locale, can } = useApp();
  const brandId = useBrandFilter() ?? brands[0]?.id ?? "";
  const qc = useQueryClient();
  const err = useErrText();
  const [status, setStatus] = useState<"aberto" | "confirmado" | "descartado" | "todos">("aberto");
  const q = useQuery({ queryKey: ["fraud", brandId, status], queryFn: () => f3.fraudCases(brandId, status), enabled: !!brandId, retry: false });
  const [error, setError] = useState<string | null>(null);
  async function decide(playerId: string, d: "confirmar" | "descartar") {
    setError(null);
    try {
      await f3.decideFraud(playerId, d);
      qc.invalidateQueries({ queryKey: ["fraud"] });
    } catch (e) {
      setError(err(e));
    }
  }
  if (q.error && isModuleLocked(q.error)) return <LockedNote>{t("locked")}</LockedNote>;
  const signalText = (sig: unknown) =>
    (Array.isArray(sig) ? sig : Object.keys((sig as object) ?? {})).map((x) => (typeof x === "string" ? x : String((x as { tipo?: string; type?: string }).tipo ?? (x as { type?: string }).type ?? "?"))).join(", ");
  return (
    <div className="space-y-3">
      <p className="max-w-3xl text-sm text-muted">{t("intro")}</p>
      <div className="flex gap-1.5">
        {(["aberto", "confirmado", "descartado", "todos"] as const).map((k) => (
          <button key={k} onClick={() => setStatus(k)} className={cn("chip", status === k && "border-accent text-white")}>
            {t(`status.${k}`)}
          </button>
        ))}
      </div>
      {q.isLoading && <Skeleton className="h-40" />}
      {q.error && !isModuleLocked(q.error) && <QueryError error={q.error} />}
      {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      {q.data && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">{t("player")}</th>
                <th className="px-2 py-3 font-medium">{t("influencer")}</th>
                <th className="px-2 py-3 font-medium">{t("signals")}</th>
                <th className="px-2 py-3 font-medium">{t("opened")}</th>
                <th className="px-5 py-3 text-right font-medium" />
              </tr>
            </thead>
            <tbody>
              {q.data.map((c) => (
                <tr key={c.playerId} className="border-b border-line/40">
                  <td className="px-5 py-3 font-mono text-xs">
                    {c.externalId}
                    <div className="text-muted">{c.phoneMasked}</div>
                  </td>
                  <td className="px-2 py-3 text-xs">{c.influencer ? `${c.influencer.refId} · ${c.influencer.name}` : "—"}</td>
                  <td className="px-2 py-3 text-xs">
                    <span className="flex items-center gap-1 text-yellow-200">
                      <ShieldAlert size={12} /> {signalText(c.signals)}
                    </span>
                  </td>
                  <td className="px-2 py-3 text-xs text-muted">{dateTime(c.openedAt, locale)}</td>
                  <td className="px-5 py-3">
                    {c.decision ? (
                      <Pill tone={c.decision === "confirmar" ? "red" : "gray"}>{t(`decision.${c.decision}`)}</Pill>
                    ) : (
                      <div className="flex justify-end gap-1.5">
                        <button className="btn-danger px-2.5 py-1 text-xs" onClick={() => decide(c.playerId, "confirmar")} disabled={!can("influencers.approve")}>
                          {t("confirm")}
                        </button>
                        <button className="btn-ghost px-2.5 py-1 text-xs" onClick={() => decide(c.playerId, "descartar")} disabled={!can("influencers.approve")}>
                          {t("dismiss")}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {q.data.length === 0 && <div className="px-4 py-10 text-center text-sm text-muted">{t("empty")}</div>}
        </div>
      )}
    </div>
  );
}
