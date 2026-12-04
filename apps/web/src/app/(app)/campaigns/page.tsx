"use client";
import { AiCampaignComposer, AiMediaPicker } from "@/components/ai-workflows";
import { aiWorkflowsApi, type AiCampaignDraft, type AiMediaChannel } from "@/lib/data";
import { ForecastPanel, DeliveredView } from "@/components/forecast";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { CalendarClock, FlaskConical, Megaphone, Plus, Send, ShieldCheck, TrendingUp, Users } from "lucide-react";
import { TEMPERATURES, TEMPERATURE_COLORS, type Temperature } from "@crm/shared/browser";
import { channelsApi, ds, CampaignPreviewPending, type Campaign, type SmsEstimate, type CampaignReachPreview } from "@/lib/data";
import { req } from "@/lib/data/http";
import { ChannelPicker, ChannelsReportTable, EMPTY_CHANNELS, channelsError, channelsPayload, type ChannelsFormValue } from "@/components/channels";
import { useApp } from "@/components/providers";
import { Modal, PageTitle, Skeleton, TempBadge } from "@/components/ui";
import { Field, Pill, QueryError, ReadOnlyNote, Stat, previewText, useBrandFilter, type Tone } from "@/components/p2";
import { dateTime, money, num } from "@/lib/format";
import { cn } from "@/lib/cn";
import { BmCampaignModal, BmCampaignsPanel } from "@/components/bm";
import { CampaignCost, DEFAULT_SMART, SmartOptionsField, smartPayload } from "@/components/wa-economy";

const statusTone: Record<Campaign["status"], Tone> = { draft: "gray", scheduled: "blue", running: "orange", paused: "red", done: "green", cancelled: "gray" };
const SOURCES = ["", "influencer", "ad", "organic"] as const;

export default function CampaignsPage() {
  const t = useTranslations("campaigns");
  const { brands, locale, chinese, baseCurrency, can } = useApp();
  const brandId = useBrandFilter();
  const q = useQuery({ queryKey: ["campaigns", brandId], queryFn: () => ds.listCampaigns(brandId) });
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState<Temperature[] | null>(null);
  const [creatingBm, setCreatingBm] = useState(false);
  const list = q.data ?? [];
  const current = list.find((c) => c.id === selected) ?? list.find((c) => c.report) ?? null;

  // ?temperature=frio abre o assistente ja filtrado pela coluna do Kanban
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get("temperature");
    if (new URLSearchParams(window.location.search).get("new") === "1" && !v) setCreating([]);
    if (v && (TEMPERATURES as readonly string[]).includes(v)) setCreating([v as Temperature]);
  }, []);

  const withReport = list.filter((c) => c.report);
  const revenue = withReport.reduce((s, c) => s + Number(c.report!.revenueBase), 0);
  const incremental = withReport.reduce((s, c) => s + Number(c.report!.incrementalBase ?? 0), 0);
  const deposited = withReport.reduce((s, c) => s + c.report!.deposited, 0);

  return (
    <div>
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        actions={
          <div className="flex flex-wrap gap-2">
            <button className="btn-ghost" onClick={() => setCreatingBm(true)} disabled={!can("settings.manage")}>
              <Plus size={15} /> {t("newBm")}
            </button>
            <button className="btn-primary" data-tour="campaign-new" onClick={() => setCreating([])} disabled={!can("settings.manage")}>
              <Plus size={15} /> {t("new")}
            </button>
          </div>
        }
      />
      <ReadOnlyNote />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("kpi.campaigns")} value={list.length} sub={t("kpi.running", { n: list.filter((c) => c.status === "running" || c.status === "scheduled").length })} />
        <Stat label={t("kpi.deposited")} value={num(deposited, locale, chinese)} sub={t("kpi.depositedSub")} />
        <Stat label={t("kpi.revenue")} value={money(revenue, baseCurrency, locale, { chinese, compact: true })} accent sub={t("kpi.revenueSub")} />
        <Stat label={t("kpi.incremental")} value={<span className={incremental >= 0 ? "text-up" : "text-down"}>{money(incremental, baseCurrency, locale, { chinese, compact: true })}</span>} sub={t("kpi.incrementalSub")} />
      </div>

      {q.isLoading && <Skeleton className="h-60" />}
      {q.error && <QueryError error={q.error} />}
      {q.data && (
        <div className="grid gap-5 2xl:grid-cols-[1.25fr_1fr]">
          <div className="card overflow-x-auto" data-tour="campaign-list">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
                  <th className="px-5 py-3 font-medium">{t("col.name")}</th>
                  <th className="px-2 py-3 font-medium">{t("col.audience")}</th>
                  <th className="px-2 py-3 text-right font-medium">{t("col.sent")}</th>
                  <th className="px-2 py-3 text-right font-medium">{t("col.deposited")}</th>
                  <th className="px-2 py-3 text-right font-medium">{t("col.revenue")}</th>
                  <th className="px-5 py-3 text-right font-medium">{t("col.uplift")}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.id} onClick={() => setSelected(c.id)} className={cn("cursor-pointer border-b border-line/40 hover:bg-panel2/50", current?.id === c.id && "bg-accent/5")}>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <Megaphone size={14} className="shrink-0 text-accent" />
                        <span className="font-medium">{c.name}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-muted">
                        <Pill tone={statusTone[c.status]}>{t(`status.${c.status}`)}</Pill>
                        {brands.find((b) => b.id === c.brandId)?.name} · {c.scheduledAt ? dateTime(c.scheduledAt, locale) : "—"}
                      </div>
                    </td>
                    <td className="px-2 py-3">
                      <div className="flex flex-wrap gap-1">
                        {c.audience.temperatures.map((x) => (
                          <TempBadge key={x} t={x} />
                        ))}
                      </div>
                      <div className="mt-1 text-[11px] text-muted">
                        {c.audience.size !== null ? `${num(c.audience.size, locale, chinese)} · ` : ""}
                        {t("controlShort", { pct: c.controlPct })}
                      </div>
                    </td>
                    <td className="px-2 py-3 text-right tabular-nums">{c.report ? num(c.report.sent, locale, chinese) : "—"}</td>
                    <td className="px-2 py-3 text-right tabular-nums">{c.report ? num(c.report.deposited, locale, chinese) : "—"}</td>
                    <td className="px-2 py-3 text-right tabular-nums">{c.report ? money(c.report.revenueBase, baseCurrency, locale, { chinese, compact: true }) : "—"}</td>
                    <td className="px-5 py-3 text-right">{c.report?.upliftPp != null ? <span className={cn("pill", c.report.upliftPp >= 0 ? "bg-up/15 text-up" : "bg-down/15 text-down")}>{t("pp", { v: (c.report.upliftPp >= 0 ? "+" : "") + c.report.upliftPp })}</span> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.length === 0 && <div className="px-4 py-10 text-center text-sm text-muted">{t("empty")}</div>}
          </div>
          {current && <Report c={current} />}
        </div>
      )}
      <BmCampaignsPanel />
      {creatingBm && <BmCampaignModal defaultBrand={brandId ?? brands[0]?.id ?? ""} onClose={() => setCreatingBm(false)} />}
      {creating && <CampaignWizard initialTemps={creating} defaultBrand={brandId ?? brands[0]?.id ?? ""} onClose={() => setCreating(null)} />}
    </div>
  );
}

/** Relatorio campanha → dinheiro: funil, grupo de controle e efeito real (uplift). */
function Report({ c }: { c: Campaign }) {
  const t = useTranslations("campaigns.report");
  const { locale, chinese, baseCurrency } = useApp();
  const r = c.report;
  if (!r)
    return (
      <div className="card flex flex-col items-center justify-center gap-2 p-8 text-center text-sm text-muted">
        <CalendarClock size={22} className="text-accent" />
        <b className="text-white">{c.name}</b>
        {t("noData", { at: dateTime(c.scheduledAt, locale) })}
      </div>
    );
  const funnel = [
    { k: "targeted", v: r.targeted },
    { k: "delivered", v: r.delivered },
    { k: "read", v: r.read },
    { k: "clicked", v: r.clicked },
    { k: "deposited", v: r.deposited },
  ].map((x) => ({ ...x, name: t(`funnel.${x.k}`) }));
  const revenue = Number(r.revenueBase);
  return (
    <div className="card space-y-5 p-5">
      <div>
        <div className="text-[11px] uppercase tracking-wide text-muted">{t("title")}</div>
        <h3 className="font-display text-3xl leading-none">{c.name}</h3>
      </div>
      {/* Funil em HTML: cada etapa sempre aparece (trilho vazio quando o numero e zero), com o numero ao lado. */}
      <div className="space-y-2">
        {funnel.map((f, i) => {
          const max = Math.max(1, ...funnel.map((x) => x.v));
          const pct = (f.v / max) * 100;
          return (
            <div key={f.k} className="grid grid-cols-[92px_1fr_64px] items-center gap-3 text-xs">
              <span className="truncate text-right text-muted">{f.name}</span>
              <div className="h-7 overflow-hidden rounded-lg bg-white/[0.06]">
                <div className="h-full rounded-lg" style={{ width: `${f.v > 0 ? Math.max(pct, 1.5) : 0}%`, background: i === funnel.length - 1 ? "var(--accent)" : `rgba(255,106,0,${0.25 + i * 0.12})` }} />
              </div>
              <span className="text-right font-display text-lg leading-none tabular-nums">{num(f.v, locale, chinese)}</span>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-accent/40 bg-accent/10 p-4">
          <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-muted">
            <Send size={12} /> {t("treated")}
          </div>
          <div className="font-display text-4xl leading-none text-accent">{r.depositedTestPct !== null ? `${r.depositedTestPct.toFixed(1)}%` : "—"}</div>
          <div className="text-[11px] text-muted">{t("depositedOf", { n: num(r.targeted, locale, chinese) })}</div>
        </div>
        <div className="rounded-2xl border border-line p-4">
          <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-muted">
            <FlaskConical size={12} /> {t("control")}
          </div>
          <div className="font-display text-4xl leading-none">{r.depositedControlPct !== null ? `${r.depositedControlPct.toFixed(1)}%` : "—"}</div>
          <div className="text-[11px] text-muted">{t("controlOf", { n: num(r.control, locale, chinese) })}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-2xl border border-line bg-panel2/40 p-4 text-sm">
        <Row k={t("revenue")} v={money(revenue, baseCurrency, locale, { chinese })} />
        <Row k={t("uplift")} v={r.upliftPp !== null ? t("pp", { v: (r.upliftPp >= 0 ? "+" : "") + r.upliftPp }) : "—"} />
        <Row k={t("window")} v={t("days", { n: r.windowDays })} />
        {r.notSent !== undefined && <Row k={t("notSent")} v={num(r.notSent, locale, chinese)} />}
        <Row k={t("incremental")} v={r.incrementalBase !== null ? <b className={Number(r.incrementalBase) >= 0 ? "text-up" : "text-down"}>{money(r.incrementalBase, baseCurrency, locale, { chinese })}</b> : "—"} />
      </div>
      <CampaignChannels id={c.id} />
      <CampaignCost campaignId={c.id} enabled={c.status === "running" || c.status === "paused" || c.status === "done"} />
      <p className="flex items-start gap-2 text-[11px] text-muted">
        <TrendingUp size={14} className="mt-0.5 shrink-0 text-accent" />
        {t("explain")}
      </p>
    </div>
  );
}

/** Relatorio por canal da campanha. */
function CampaignChannels({ id }: { id: string }) {
  const t = useTranslations("channels.report");
  const q = useQuery({ queryKey: ["campaign-channels", id], queryFn: () => channelsApi.campaignReport(id), retry: false });
  return (
    <div>
      <h4 className="mb-2 text-[11px] uppercase tracking-wide text-muted">{t("byChannel")}</h4>
      <ChannelsReportTable q={q} />
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <>
      <span className="text-xs text-muted">{k}</span>
      <span className="text-right tabular-nums">{v}</span>
    </>
  );
}

function CampaignWizard({ initialTemps, defaultBrand, onClose }: { initialTemps: Temperature[]; defaultBrand: string; onClose: () => void }) {
  const t = useTranslations("campaigns.wizard");
  const ts = useTranslations("source");
  const tc = useTranslations("common");
  const { brands, locale, chinese } = useApp();
  const qc = useQueryClient();
  const [brandId, setBrandId] = useState(defaultBrand);
  // Aberto pelo link ?temperature= antes de as casas carregarem: assume a primeira casa assim que chegarem.
  useEffect(() => {
    if (!brandId && brands[0]) setBrandId(brands[0].id);
  }, [brandId, brands]);
  const [name, setName] = useState("");
  const [temps, setTemps] = useState<Temperature[]>(initialTemps.length ? initialTemps : ["frio"]);
  const [source, setSource] = useState<string>("");
  const [templateId, setTemplateId] = useState("");
  const [aiDraft, setAiDraft] = useState<AiCampaignDraft | null>(null);
  const [aiMediaId, setAiMediaId] = useState("");
  const draft = aiDraft?.status === "approved" ? aiDraft : null;

  const [bonusId, setBonusId] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [controlPct, setControlPct] = useState(10);
  const [when, setWhen] = useState<"now" | "later">("now");
  const [at, setAt] = useState("");
  const [smart, setSmart] = useState(DEFAULT_SMART);
  const [multi, setMulti] = useState<ChannelsFormValue>(EMPTY_CHANNELS);
  const supportsImage = draft ? draft.channel === "email" || draft.channel === "popup" : multi.channels.includes("email") || multi.channels.includes("popup");
  const mediaChannels: AiMediaChannel[] = draft
    ? [draft.channel as "email" | "popup"]
    : multi.channels.filter((channel): channel is "email" | "popup" => channel === "email" || channel === "popup");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingSend, setPendingSend] = useState<{ id: string; preview: CampaignReachPreview; est: SmsEstimate | null } | null>(null);

  const est = useQuery({ queryKey: ["audience", brandId, temps, source], queryFn: () => ds.estimateAudience({ brandId, temperatures: temps, source: source || null }), enabled: !!brandId });
  const tplQ = useQuery({ queryKey: ["templates", brandId], queryFn: () => ds.listTemplates(brandId) });
  const bonusQ = useQuery({ queryKey: ["bonuses", brandId], queryFn: () => ds.listBonuses(brandId) });
  const tpl = draft ? undefined : tplQ.data?.find((x) => x.id === templateId);
  const bonus = bonusQ.data?.find((x) => x.id === bonusId);
  const size = est.data?.size ?? 0;
  const control = Math.round((size * controlPct) / 100);
  const sample = useMemo(
    () => ({ nome: "Ana", bonus: bonus?.value ?? "100%", codigo_bonus: bonus?.code ?? "BEMVINDO", jogo_recomendado: "Fortune Tiger (RTP 96.8%)", valor_ultimo_deposito: "R$ 150", dias_sem_depositar: "9", link: "https://go.example/x7", casa: brands.find((b) => b.id === brandId)?.name ?? "", atendente: "Wei" }),
    [bonus, brands, brandId],
  );
  // Variaveis do modelo sem valor: a mensagem sairia com buraco ou com "{link}" literal.
  const tplText = tpl ? Object.values(tpl.bodies).join(" ") : "";
  const missingVars = [
    ...(/\{(bonus|codigo_bonus)\}/.test(tplText) && !bonusId ? ["bonus"] : []),
    ...(/\{link\}/.test(tplText) && !linkUrl.trim() ? ["link"] : []),
  ];
  const toggleTemp = (k: Temperature) => setTemps((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));

  async function submit() {
    setError(null);
    if (!name.trim()) return setError(t("errors.name"));
    if (!temps.length) return setError(t("errors.audience"));
    if (!templateId && !draft) return setError(t("errors.template"));
    if (when === "later" && (!at || Date.parse(at) < Date.now())) return setError(t("errors.when"));
    if (missingVars.length) return setError(t("missingVars", { vars: missingVars.map((v) => `{${v}}`).join(", ") }));
    if (!draft && channelsError(multi)) return setError(t("errors.freeOnly"));
    setBusy(true);
    try {
      await ds.createCampaign({ brandId, name: name.trim(), temperatures: temps, source: source || null, templateId, bonusId: bonusId || null, linkUrl: linkUrl.trim() || null, controlPct, scheduledAt: when === "later" ? new Date(at).toISOString() : null, smart: smartPayload(smart), multi: channelsPayload(multi, { body: true }), ...(draft ? { aiDraft: draft } : {}), ...(supportsImage && aiMediaId ? { aiMediaId } : {}) });
      qc.invalidateQueries({ queryKey: ["campaigns"] });
      onClose();
    } catch (e) {
      if (e instanceof CampaignPreviewPending) {
        qc.invalidateQueries({ queryKey: ["campaigns"] });
        setPendingSend({ id: e.campaignId, preview: e.preview, est: e.estimate });
      } else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function confirmSms() {
    if (!pendingSend) return;
    setBusy(true);
    setError(null);
    try {
      await req("POST", `/campaigns/${pendingSend.id}/send`);
      qc.invalidateQueries({ queryKey: ["campaigns"] });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function discardSms() {
    if (pendingSend) await req("POST", `/campaigns/${pendingSend.id}/cancel`).catch(() => undefined);
    qc.invalidateQueries({ queryKey: ["campaigns"] });
    onClose();
  }

  if (pendingSend) {
    const e = pendingSend.est;
    const p = pendingSend.preview;
    return (
      <Modal open onClose={discardSms} title={t("preview.title")}>
        <div className="space-y-3" data-tour="campaign-reach-preview">
          <p className="text-sm text-muted">{t("preview.desc", { channel: p.channel })}</p>
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-panel2 p-3 text-sm">
            <div>{t("preview.audience")}: <b>{num(p.test, locale, chinese)}</b></div>
            <div>{t("preview.eligible")}: <b className="text-up">{num(p.eligible, locale, chinese)}</b></div>
            <div>{t("preview.control")}: <b>{num(p.control, locale, chinese)}</b></div>
            <div>{t("preview.blockedTotal")}: <b>{num(Object.values(p.blocked).reduce((a, b) => a + b, 0), locale, chinese)}</b></div>
          </div>
          <div className="space-y-1 rounded-xl border border-line bg-panel2/50 p-3 text-xs">
            {Object.entries(p.blocked).map(([reason, count]) => <div key={reason} className="flex justify-between gap-3"><span>{t(`preview.reasons.${reason}`)}</span><b>{num(count, locale, chinese)}</b></div>)}
          </div>
          {e && <div className="space-y-1 rounded-xl border border-line bg-panel2 p-3 text-sm" data-tour="sms-campaign-estimate">
            <div>{t("smsEstimate.segments")}: <b>{e.segments}</b> ({e.encoding}) · {t("smsEstimate.billable")}: <b>{num(e.billable, locale, chinese)}</b></div>
            {e.totals.map((x) => <div key={x.currency}>{t("smsEstimate.total")}: <b>{x.cost.toFixed(2)} {x.currency}</b></div>)}
            <p className="text-[11px] text-muted">{t("smsEstimate.upperBound")}</p>
            {e.missingRates.length > 0 && <p className="rounded-xl border border-yellow-500/40 bg-yellow-500/10 p-3 text-xs text-yellow-100">{t("smsEstimate.missing", { list: e.missingRates.join(", ") })}</p>}
          </div>}
          {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
          <div className="flex justify-end gap-2">
            <button className="btn-ghost" onClick={discardSms}>
              {t("preview.discard")}
            </button>
            <button className="btn-primary" onClick={confirmSms} disabled={busy || !!e?.missingRates.length || p.eligible === 0}>
              <Send size={14} /> {busy ? "…" : t(when === "later" ? "preview.confirmSchedule" : "preview.confirm")}
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open onClose={onClose} title={t("title")} wide>
      <div className="grid gap-5 lg:grid-cols-[1fr_250px]">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("name")}>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder={t("namePh")} />
            </Field>
            <Field label={t("brand")}>
              <select className="input" value={brandId} onChange={(e) => { setBrandId(e.target.value); setAiDraft(null); setAiMediaId(""); }}>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div>
            <span className="label">{t("audience")}</span>
            <div className="flex flex-wrap gap-1.5">
              {TEMPERATURES.map((k) => (
                <button key={k} type="button" onClick={() => toggleTemp(k)} className={cn("rounded-full border px-1 py-0.5 transition", temps.includes(k) ? "border-transparent" : "border-transparent opacity-40 hover:opacity-80")} style={temps.includes(k) ? { boxShadow: `0 0 0 2px ${TEMPERATURE_COLORS[k]}` } : undefined}>
                  <TempBadge t={k} />
                </button>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select className="input w-auto py-1.5 text-xs" value={source} onChange={(e) => setSource(e.target.value)}>
                {SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {s ? ts(s) : t("anySource")}
                  </option>
                ))}
              </select>
              <span className="flex items-center gap-1 text-xs text-muted">
                <Users size={13} /> {est.isFetching ? "…" : t("estimate", { n: num(size, locale, chinese) })}
              </span>
            </div>
          </div>

          <div>
            <span className="label">{t("control")}</span>
            <div className="flex items-center gap-3">
              <input type="range" min={0} max={50} step={5} value={controlPct} onChange={(e) => setControlPct(Number(e.target.value))} className="flex-1 accent-[var(--accent,#FF6A00)]" />
              <span className="w-12 text-right font-display text-2xl leading-none text-accent">{controlPct}%</span>
            </div>
            <p className="mt-1 text-[11px] text-muted">{t("controlHint", { send: num(size - control, locale, chinese), hold: num(control, locale, chinese) })}</p>
          </div>

          <ForecastPanel brandId={brandId} filters={{ temperature: temps, ...(source ? { source } : {}) }} controlPct={controlPct} bonusId={bonusId || null} channel={multi.channels.includes("sms" as never) ? "sms" : undefined} />

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("template")}>
              <select className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                <option value="">{t("pickTemplate")}</option>
                {tplQ.data
                  ?.filter((x) => x.category !== "service")
                  .map((x) => (
                    <option key={x.id} value={x.id} disabled={x.status === "rejected"}>
                      {x.name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label={t("bonus")}>
              <select className="input" value={bonusId} onChange={(e) => setBonusId(e.target.value)}>
                <option value="">{t("noBonus")}</option>
                {bonusQ.data
                  ?.filter((b) => b.active)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} · {b.value}
                    </option>
                  ))}
              </select>
            </Field>
          </div>

          <Field label={t("link")} hint={t("linkHint")}>
            <input className="input" type="url" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="https://…" />
          </Field>
          <div>
            <span className="label">{t("when")}</span>
            <div className="flex flex-wrap items-center gap-2">
              {(["now", "later"] as const).map((k) => (
                <button key={k} type="button" onClick={() => setWhen(k)} className={cn("chip", when === k && "border-accent text-white")}>
                  {t(`whenOpt.${k}`)}
                </button>
              ))}
              {when === "later" && <input className="input w-auto" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />}
            </div>
          </div>
          {brandId && <AiCampaignComposer key={brandId} brandId={brandId} applied={draft} onApply={(value) => { setAiDraft(value); setAiMediaId(""); }} />}
          {!draft && <ChannelPicker brandId={brandId} value={multi} onChange={setMulti} bodyMode="optional" />}
          <p className="rounded-xl border border-amber-400/40 bg-amber-500/5 p-3 text-xs text-amber-100">{t("qrBulkRestriction")}</p>
          {supportsImage && <AiMediaPicker brandId={brandId} value={aiMediaId} onChange={setAiMediaId} channels={mediaChannels} />}
          <SmartOptionsField value={smart} onChange={setSmart} />
          {missingVars.length > 0 && <p className="rounded-xl border border-yellow-500/40 bg-yellow-500/10 p-3 text-[11px] text-yellow-100">{t("missingVars", { vars: missingVars.map((v) => `{${v}}`).join(", ") })}</p>}
          <p className="flex items-start gap-2 rounded-xl border border-line p-3 text-[11px] text-muted">
            <ShieldCheck size={14} className="mt-0.5 shrink-0 text-accent" /> {t("rules")}
          </p>
        </div>

        <div>
          <span className="label">{t("preview")}</span>
          <div className="rounded-[28px] border border-line bg-[#0b141a] p-3">
            <div className="ml-auto max-w-[95%] overflow-hidden rounded-xl rounded-tr-sm bg-[#005c4b] text-[13px] text-white">
              {supportsImage && aiMediaId && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={aiWorkflowsApi.imageUrl(aiMediaId)} alt="" className="max-h-64 w-full object-contain" />
              )}
              {!aiMediaId && tpl?.media?.type === "image" && "url" in tpl.media && tpl.media.url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={tpl.media.url} alt="" className="h-24 w-full object-cover" />
              )}
              <p className="whitespace-pre-line px-3 py-2">{draft ? (draft.variants[locale]?.text ?? Object.values(draft.variants)[0]?.text) : tpl ? previewText(tpl.bodies[locale as keyof typeof tpl.bodies] ?? tpl.bodies["pt-BR"] ?? Object.values(tpl.bodies)[0] ?? "", sample) : "…"}</p>

            </div>
          </div>
          <p className="mt-2 text-[11px] text-muted">{t("previewNote")}</p>
        </div>
      </div>
      {error && <p className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>
          {tc("cancel")}
        </button>
        <button className="btn-primary" onClick={submit} disabled={busy}>
          <Send size={14} /> {busy ? "…" : when === "now" ? t("sendNow") : t("schedule")}
        </button>
      </div>
    </Modal>
  );
}
