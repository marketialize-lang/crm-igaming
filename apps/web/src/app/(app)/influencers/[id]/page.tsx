"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, Columns3, FileText, Link2, Plus, Scissors } from "lucide-react";
import { TEMPERATURES, TEMPERATURE_COLORS } from "@crm/shared/browser";
import { AiAnalysisCard } from "@/components/ai-analyses";
import { f3 } from "@/lib/data/fase3";
import { useApp } from "@/components/providers";
import { CopyButton, Modal, Skeleton, TempBadge } from "@/components/ui";
import { Field, Pill, QueryError, Stat } from "@/components/p2";
import { DealEditor, LockedNote, SealPill, StatementModal, StatusPill, useAdvanced, useDealText, useErrText } from "@/components/influencers";
import { StatementLinkPanel } from "@/components/statement-link-panel";
import { dateShort, money, num } from "@/lib/format";
import { cn } from "@/lib/cn";

export default function InfluencerPage() {
  const t = useTranslations("inf.detail");
  const ti = useTranslations("inf");
  const { id } = useParams<{ id: string }>();
  const { locale, chinese, can } = useApp();
  const advanced = useAdvanced();
  const dealText = useDealText();
  const [period, setPeriod] = useState(() => {
    // T28: o link "ver no painel" da análise abre no mesmo período (?period=AAAA-MM)
    const fromUrl = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("period") : null;
    return fromUrl && /^20\d{2}-(0[1-9]|1[0-2])$/.test(fromUrl) ? fromUrl : new Date().toISOString().slice(0, 7);
  });
  const inf = useQuery({ queryKey: ["influencer", id], queryFn: () => f3.getInfluencer(id) });
  const ov = useQuery({ queryKey: ["inf-overview", id, period], queryFn: () => f3.overview(id, period) });
  const [dealOpen, setDealOpen] = useState(false);
  const [statement, setStatement] = useState<{ id: string | null; period: string } | null>(null);
  const [retro, setRetro] = useState(0);
  useEffect(() => setRetro(Number(new URLSearchParams(window.location.search).get("retro") ?? 0)), []);

  if (inf.error) return <QueryError error={inf.error} />;
  const d = inf.data;
  const o = ov.data;
  const cur = o?.cards.moeda ?? d?.currency ?? "USD";
  const maxDay = Math.max(1, ...(o?.daily ?? []).map((x) => x.cadastros));
  const tempTotal = Object.values(o?.temperature ?? {}).reduce((s, n) => s + n, 0);

  return (
    <div className="space-y-5">
      <Link href="/influencers" className="inline-flex items-center gap-1 text-xs text-muted hover:text-white">
        <ArrowLeft size={13} /> {t("back")}
      </Link>
      {!d ? (
        <Skeleton className="h-24" />
      ) : (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg border border-accent/50 bg-accent/10 px-2 py-0.5 font-mono text-sm text-accent">{d.refId}</span>
              <CopyButton text={d.refId} label="" />
              <Pill tone={d.status === "ativo" ? "green" : "gray"}>{ti(`status.${d.status}`)}</Pill>
              <SealPill q={o?.cards.selo} locked={!advanced} />
            </div>
            <h1 className="mt-2 font-display text-5xl leading-none">{d.name}</h1>
            <p className="mt-1 text-sm text-muted">
              {[d.publicName, ...d.socials.map((s) => `${s.network} ${s.handle}`), d.country, d.contact].filter(Boolean).join(" · ")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input className="input w-auto py-1.5 text-xs" type="month" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} aria-label={ti("period")} />
            <Link href={`/board?inf=${d.id}`} className="btn-ghost">
              <Columns3 size={15} /> {t("kanban")}
            </Link>
          </div>
        </div>
      )}
      {retro > 0 && <p className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">{ti("retroLinked", { n: retro })}</p>}

      {d && <AiAnalysisCard key={id + period} kind="partner_analysis" brandId={d.brandId} partnerId={id} period={period}
        onStatement={() => setStatement({ id: o?.statements.find((item) => item.period === period)?.id ?? null, period })} />}
      {ov.isLoading && <Skeleton className="h-32" />}
      {o && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
            <Stat label={t("cards.regs")} value={num(o.cards.cadastros, locale, chinese)} />
            <Stat label="FTD" value={num(o.cards.ftds, locale, chinese)} accent />
            <Stat label={t("cards.second")} value={num(o.cards.segundosDepositos, locale, chinese)} />
            <Stat label={t("cards.players")} value={num(o.cards.jogadores, locale, chinese)} />
            <Stat label="NGR" value={o.cards.ngr !== null ? money(o.cards.ngr, cur, locale, { chinese, compact: true }) : "—"} />
            <Stat label={t("cards.commission")} value={o.cards.comissao !== null ? money(o.cards.comissao, cur, locale, { chinese, compact: true }) : "—"} sub={o.cards.previa ? t("cards.preview") : undefined} />
          </div>

          <div className="grid gap-5 xl:grid-cols-[1.6fr_1fr]">
            {/* serie diaria: cadastros (barra) e FTDs (barra laranja) */}
            <section className="card p-5">
              <h3 className="mb-3 font-display text-xl leading-none">{t("daily")}</h3>
              <div className="flex h-36 items-end gap-[3px]">
                {o.daily.map((x) => (
                  <div key={x.day} className="group relative flex h-full flex-1 flex-col justify-end gap-[2px]" title={`${dateShort(x.day, locale)} · ${x.cadastros} / ${x.ftds}`}>
                    <div className="rounded-t bg-white/15" style={{ height: `${(x.cadastros / maxDay) * 100}%`, minHeight: x.cadastros ? 3 : 1 }} />
                    <div className="rounded-sm bg-accent" style={{ height: `${(x.ftds / maxDay) * 100}%`, minHeight: x.ftds ? 3 : 0 }} />
                  </div>
                ))}
              </div>
              <div className="mt-2 flex gap-4 text-[11px] text-muted">
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-white/30" /> {t("cards.regs")}</span>
                <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-accent" /> FTD</span>
              </div>
            </section>
            <section className="card p-5">
              <h3 className="mb-3 font-display text-xl leading-none">{t("temperature")}</h3>
              <div className="mb-3 flex h-3 overflow-hidden rounded-full bg-white/10">
                {TEMPERATURES.map((k) => (o.temperature[k] ? <div key={k} style={{ width: `${(o.temperature[k]! / Math.max(1, tempTotal)) * 100}%`, background: TEMPERATURE_COLORS[k] }} /> : null))}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {TEMPERATURES.filter((k) => o.temperature[k]).map((k) => (
                  <Link key={k} href={`/board?inf=${id}&temp=${k}`} className="flex items-center gap-1">
                    <TempBadge t={k} /> <span className="text-xs tabular-nums">{o.temperature[k]}</span>
                  </Link>
                ))}
              </div>
            </section>
          </div>
        </>
      )}

      {d && can("influencers.approve") && <StatementLinkPanel key={id} id={id} />}
      <Links id={id} />

      <div className="grid gap-5 xl:grid-cols-2">
        <section className="card space-y-3 p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-2xl leading-none">{t("deal")}</h3>
            <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => setDealOpen(true)} disabled={!can("influencers.manage")}>
              <Plus size={13} /> {t("newDeal")}
            </button>
          </div>
          {d?.deals.length ? (
            <ol className="space-y-2">
              {[...d.deals].sort((a, b) => b.version - a.version).map((x, i) => (
                <li key={x.id} className={cn("rounded-xl border px-3 py-2 text-sm", i === 0 ? "border-accent/50 bg-accent/5" : "border-line text-muted")}>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                    <span>v{x.version} · {t("since", { d: x.startsOn })} · {x.currency}</span>
                    {i === 0 && <Pill tone="orange">{t("current")}</Pill>}
                  </div>
                  <div className="mt-0.5">{dealText(x.terms, x.currency)}</div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted">{t("noDeal")}</p>
          )}
          {!advanced && <LockedNote>{t("dealLocked")}</LockedNote>}
        </section>

        <section className="card space-y-3 p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-2xl leading-none">{t("statements")}</h3>
            <button className="btn-ghost px-3 py-1.5 text-xs" onClick={() => setStatement({ id: null, period })}>
              <FileText size={13} /> {t("previewPeriod", { p: period })}
            </button>
          </div>
          {o?.statements.length ? (
            <div className="space-y-1.5">
              {o.statements.map((s) => (
                <button key={s.id} onClick={() => setStatement({ id: s.id, period: s.period })} className="flex w-full items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-left text-sm hover:border-accent/50">
                  <span className="font-mono text-xs">{s.number}</span>
                  <span className="flex items-center gap-2">
                    <span className="tabular-nums">{money(s.total, s.currency, locale, { chinese })}</span>
                    <StatusPill s={s.status} />
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted">{t("noStatements")}</p>
          )}
          {o && o.children.length > 0 && (
            <div className="border-t border-line/60 pt-3">
              <div className="label">{t("children")}</div>
              {o.children.map((c) => (
                <Link key={c.id} href={`/influencers/${c.id}`} className="flex items-center justify-between rounded-lg px-2 py-1.5 text-sm hover:bg-panel2">
                  <span><span className="font-mono text-xs text-muted">{c.refId}</span> {c.name}</span>
                  <span className="text-xs text-muted">{c.ftds} FTD · {c.jogadores}</span>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>

      {dealOpen && d && <DealEditor influencerId={id} currency={d.deals.at(-1)?.currency ?? d.currency} current={[...d.deals].sort((a, b) => b.version - a.version)[0]?.terms ?? null} onClose={() => setDealOpen(false)} />}
      {statement && <StatementModal id={statement.id} influencerId={id} period={statement.period} onClose={() => setStatement(null)} />}
    </div>
  );
}

function Links({ id }: { id: string }) {
  const t = useTranslations("inf.links");
  const { locale, chinese, can } = useApp();
  const qc = useQueryClient();
  const err = useErrText();
  const q = useQuery({ queryKey: ["inf-links", id], queryFn: () => f3.links(id) });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ subId: "", baseUrl: "", coupon: "", shorten: true });
  const [error, setError] = useState<string | null>(null);
  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await f3.addLink(id, { subId: f.subId.trim(), ...(f.baseUrl.trim() ? { baseUrl: f.baseUrl.trim() } : {}), ...(f.coupon.trim() ? { coupon: f.coupon.trim().toUpperCase() } : {}), shorten: f.shorten });
      qc.invalidateQueries({ queryKey: ["inf-links", id] });
      setOpen(false);
      setF({ subId: "", baseUrl: f.baseUrl, coupon: "", shorten: true });
    } catch (e2) {
      setError(err(e2));
    }
  }
  return (
    <section className="card space-y-3 p-5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-2xl leading-none">{t("title")}</h3>
          <p className="mt-1 text-xs text-muted">{t("intro")}</p>
        </div>
        <button className="btn-primary px-3 py-1.5 text-xs" onClick={() => setOpen(true)} disabled={!can("influencers.manage")}>
          <Plus size={13} /> {t("new")}
        </button>
      </div>
      {q.isLoading && <Skeleton className="h-20" />}
      {q.error && <QueryError error={q.error} />}
      {q.data && q.data.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
                <th className="py-2 pr-2 font-medium">{t("sub")}</th>
                <th className="px-2 py-2 font-medium">{t("link")}</th>
                <th className="px-2 py-2 font-medium">{t("coupon")}</th>
                <th className="px-2 py-2 text-right font-medium">{t("clicks")}</th>
                <th className="px-2 py-2 text-right font-medium">{t("players")}</th>
                <th className="px-2 py-2 text-right font-medium">FTD</th>
                <th className="py-2 pl-2 text-right font-medium" />
              </tr>
            </thead>
            <tbody>
              {q.data.map((l) => (
                <tr key={l.id} className="border-b border-line/40">
                  <td className="py-2 pr-2 font-mono text-xs">{l.subId}</td>
                  <td className="px-2 py-2">
                    <div className="flex items-center gap-1">
                      <Link2 size={12} className="shrink-0 text-accent" />
                      <code className="max-w-[18rem] truncate text-xs">{l.shortUrl ?? l.url}</code>
                      <CopyButton text={l.shortUrl ?? l.url} label="" />
                    </div>
                  </td>
                  <td className="px-2 py-2">
                    {l.coupon ? (
                      <span className="flex items-center gap-1">
                        <code className="rounded border border-dashed border-accent/50 px-1.5 text-xs">{l.coupon}</code>
                        <CopyButton text={l.coupon} label="" />
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{num(l.clicks, locale, chinese)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{num(l.players, locale, chinese)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{num(l.ftds, locale, chinese)}</td>
                  <td className="py-2 pl-2 text-right">
                    <Link href={`/board?inf=${id}&sub=${encodeURIComponent(l.subId)}`} className="btn-ghost px-2 py-1 text-xs">
                      <Columns3 size={12} /> Kanban
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {q.data?.length === 0 && <p className="text-sm text-muted">{t("empty")}</p>}
      <Modal open={open} onClose={() => setOpen(false)} title={t("new")}>
        <form onSubmit={create} className="space-y-3">
          <Field label={t("sub")} hint={t("subHint")}>
            <input className="input font-mono" value={f.subId} onChange={(e) => setF({ ...f, subId: e.target.value.replace(/[^A-Za-z0-9_-]/g, "") })} placeholder="youtube-nov" required maxLength={64} />
          </Field>
          <Field label={t("baseUrl")} hint={t("baseUrlHint")}>
            <input className="input" type="url" value={f.baseUrl} onChange={(e) => setF({ ...f, baseUrl: e.target.value })} placeholder="https://casa.com/cadastro" />
          </Field>
          <Field label={t("coupon")} hint={t("couponHint")}>
            <input className="input font-mono uppercase" value={f.coupon} onChange={(e) => setF({ ...f, coupon: e.target.value.replace(/[^A-Za-z0-9_-]/g, "") })} placeholder="ANA10" maxLength={64} />
          </Field>
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={f.shorten} onChange={(e) => setF({ ...f, shorten: e.target.checked })} /> <Scissors size={12} /> {t("shorten")}
          </label>
          {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
          <div className="flex justify-end">
            <button className="btn-primary">{t("create")}</button>
          </div>
        </form>
      </Modal>
    </section>
  );
}
