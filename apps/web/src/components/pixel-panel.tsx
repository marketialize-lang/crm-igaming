"use client";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Activity, AlertTriangle, FlaskConical, KeyRound, RotateCw, Send, ShieldCheck } from "lucide-react";
import { f3, type MetaPixelConfig, type PixelInput } from "@/lib/data/fase3";
import type { CapiLogStatus } from "@crm/shared/browser";
import { useApp } from "./providers";
import { BrandTabs, useBrandForPage } from "./brand-tabs";
import { Skeleton, Toggle } from "./ui";
import { Field, Pill, QueryError, Stat, type Tone } from "./p2";
import { useErrText } from "./influencers";
import { dateTime, percent } from "@/lib/format";
import { cn } from "@/lib/cn";

const LOG_TONE: Record<CapiLogStatus, Tone> = { enviado: "green", erro: "red", suprimido: "gray", retentando: "yellow" };

/** Configuracoes > Pixel da Meta (Conversions API) por casa: token nunca reexibido, modo teste, base legal, log e saude. */
export function PixelPanel() {
  const t = useTranslations("pixel");
  const { can } = useApp();
  const [brandId] = useBrandForPage();
  const q = useQuery({ queryKey: ["pixel", brandId], queryFn: () => f3.pixel(brandId!), enabled: !!brandId, retry: false });
  if (!can("pixel.manage")) return <div className="card p-6 text-sm text-muted">{t("noPermission")}</div>;
  return (
    <div className="space-y-5">
      <BrandTabs />
      {q.isLoading && <Skeleton className="h-72" />}
      {q.error && <QueryError error={q.error} />}
      {q.data && brandId && (
        <>
          <PixelForm key={brandId} brandId={brandId} cfg={q.data} />
          <Health brandId={brandId} />
          <Log brandId={brandId} />
        </>
      )}
    </div>
  );
}

function PixelForm({ brandId, cfg }: { brandId: string; cfg: MetaPixelConfig }) {
  const t = useTranslations("pixel");
  const { locale } = useApp();
  const qc = useQueryClient();
  const err = useErrText();
  const [f, setF] = useState({
    enabled: cfg.enabled, provider: cfg.simulatedOnly ? ("simulated" as const) : cfg.provider, pixelId: cfg.pixelId ?? "", accessToken: "", apiVersion: cfg.apiVersion ?? "",
    modoTeste: cfg.modoTeste, testEventCode: cfg.testEventCode ?? "", exigirConsentimentoAds: cfg.exigirConsentimentoAds, aceiteBaseLegal: false,
    frescorMinutos: cfg.frescorMinutos, websiteUrl: cfg.websiteUrl ?? "", eventMap: { ...cfg.eventMap },
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // A Meta so mostra o teste com test_event_code (sem ele o envio de teste e recusado: sem_codigo_de_teste)
  const canTest = cfg.configured && cfg.enabled && cfg.modoTeste && !!cfg.testEventCode;
  const needsLegal = f.enabled && !f.exigirConsentimentoAds && !cfg.baseLegalAceite;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (needsLegal && !f.aceiteBaseLegal) return setMsg({ ok: false, text: t("legalRequired") });
    setBusy(true);
    try {
      const body: PixelInput = {
        enabled: f.enabled, provider: f.provider, pixelId: f.pixelId.trim(), modoTeste: f.modoTeste, exigirConsentimentoAds: f.exigirConsentimentoAds,
        frescorMinutos: f.frescorMinutos, testEventCode: f.modoTeste && f.testEventCode.trim() ? f.testEventCode.trim() : null, websiteUrl: f.websiteUrl.trim() || null,
        eventMap: f.eventMap, ...(f.accessToken.trim() ? { accessToken: f.accessToken.trim() } : {}), ...(f.apiVersion.trim() ? { apiVersion: f.apiVersion.trim() } : {}),
        ...(f.aceiteBaseLegal ? { aceiteBaseLegal: true } : {}),
      };
      const r = await f3.savePixel(brandId, body);
      qc.setQueryData(["pixel", brandId], r);
      setMsg({ ok: true, text: t("saved") });
    } catch (e2) {
      setMsg({ ok: false, text: err(e2) });
    } finally {
      setBusy(false);
    }
  }
  async function test(source: "cadastro" | "deposito") {
    setMsg(null);
    try {
      await f3.testPixel(brandId, source);
      setMsg({ ok: true, text: t("testSent") });
      setTimeout(() => qc.invalidateQueries({ queryKey: ["pixel-log", brandId] }), 2500);
    } catch (e) {
      setMsg({ ok: false, text: err(e) });
    }
  }

  return (
    <form onSubmit={save} className="grid gap-5 xl:grid-cols-[1.3fr_1fr]">
      <section className="card space-y-4 p-5" data-tour="pixel-config">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-3xl leading-none">
              {t("titleA")} <span className="text-accent">{t("titleB")}</span>
            </h2>
            <p className="mt-1 text-sm text-muted">{t("intro")}</p>
          </div>
          <Toggle checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} label={<span className="text-sm">{f.enabled ? t("on") : t("off")}</span>} />
        </div>
        <p className="flex items-start gap-2 rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-xs text-yellow-100">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {cfg.aviso}
        </p>
        {cfg.simulatedOnly && <p className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">{t("simulatedOnly")}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("provider")}>
            <select className="input" value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value as "graph" | "simulated" })} disabled={cfg.simulatedOnly}>
              <option value="graph">{t("graph")}</option>
              <option value="simulated">{t("simulated")}</option>
            </select>
          </Field>
          <Field label={t("pixelId")}>
            <input className="input font-mono" value={f.pixelId} onChange={(e) => setF({ ...f, pixelId: e.target.value.replace(/\D/g, "") })} inputMode="numeric" placeholder="123456789012345" />
          </Field>
          <Field label={t("token")} hint={cfg.hasAccessToken ? t("tokenSaved") : t("tokenHint")} className="sm:col-span-2">
            <div className="relative">
              <KeyRound size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input className="input pl-9 font-mono" type="password" autoComplete="off" value={f.accessToken} onChange={(e) => setF({ ...f, accessToken: e.target.value })} placeholder={cfg.hasAccessToken ? "••••••••••••••••" : "EAAB…"} />
            </div>
          </Field>
          <Field label={t("website")}>
            <input className="input" type="url" value={f.websiteUrl} onChange={(e) => setF({ ...f, websiteUrl: e.target.value })} placeholder="https://casa.com" />
          </Field>
          <Field label={t("freshness")} hint={t("freshnessHint")}>
            <input className="input" type="number" min={1} max={10080} value={f.frescorMinutos} onChange={(e) => setF({ ...f, frescorMinutos: Math.max(1, Math.min(10080, Number(e.target.value))) })} />
          </Field>
        </div>

        <div className="rounded-2xl border border-line p-4">
          <Toggle checked={f.modoTeste} onChange={(v) => setF({ ...f, modoTeste: v })} label={<span className="flex items-center gap-1.5 text-sm font-semibold"><FlaskConical size={14} className="text-sky-300" /> {t("testMode")}</span>} />
          <p className="mt-1 text-[11px] text-muted">{t("testModeHint")}</p>
          {f.modoTeste && <input className="input mt-2 font-mono" value={f.testEventCode} onChange={(e) => setF({ ...f, testEventCode: e.target.value.trim() })} placeholder="TEST12345" aria-label="test_event_code" />}
        </div>

        <div>
          <span className="label">{t("events")}</span>
          <div className="grid gap-2 sm:grid-cols-2">
            {(["cadastro", "deposito", "ftd", "segundoDeposito"] as const).map((k) => (
              <div key={k} className="flex items-center gap-2 text-xs">
                <span className="w-28 shrink-0 text-muted">{t(`ev.${k}`)}</span>
                {k === "cadastro" ? (
                  <select className="input py-1.5 text-xs" value={f.eventMap.cadastro ?? ""} onChange={(e) => setF({ ...f, eventMap: { ...f.eventMap, cadastro: (e.target.value || null) as MetaPixelConfig["eventMap"]["cadastro"] } })}>
                    <option value="CompleteRegistration">CompleteRegistration</option>
                    <option value="Lead">Lead</option>
                    <option value="">{t("dontSend")}</option>
                  </select>
                ) : (
                  <input className="input py-1.5 font-mono text-xs" value={f.eventMap[k] ?? ""} onChange={(e) => setF({ ...f, eventMap: { ...f.eventMap, [k]: e.target.value.trim() || null } })} placeholder={t("dontSend")} />
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="space-y-5">
        <div className="card space-y-3 p-5">
          <div className="flex items-center gap-2 font-semibold">
            <ShieldCheck size={16} className="text-accent" /> {t("privacyTitle")}
          </div>
          <Toggle checked={f.exigirConsentimentoAds} onChange={(v) => setF({ ...f, exigirConsentimentoAds: v })} label={<span className="text-sm">{t("requireConsent")}</span>} />
          <p className="text-[11px] text-muted">{t("requireConsentHint")}</p>
          {cfg.baseLegalAceite ? (
            <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              {t("legalAccepted", { by: cfg.baseLegalAceite.userName, at: dateTime(cfg.baseLegalAceite.at, locale), v: cfg.baseLegalAceite.version })}
            </p>
          ) : (
            !f.exigirConsentimentoAds && (
              <label className={cn("flex items-start gap-2 rounded-xl border p-3 text-xs", needsLegal ? "border-accent/50 bg-accent/5" : "border-line")}>
                <input type="checkbox" className="mt-0.5" checked={f.aceiteBaseLegal} onChange={(e) => setF({ ...f, aceiteBaseLegal: e.target.checked })} />
                <span>
                  {cfg.baseLegal.text} <span className="text-muted">({cfg.baseLegal.version})</span>
                </span>
              </label>
            )
          )}
          <p className="text-[11px] text-muted">{t("suppressions")}</p>
        </div>
        <div className="card space-y-3 p-5">
          <div className="flex items-center gap-2 font-semibold">
            <Send size={16} className="text-accent" /> {t("testTitle")}
          </div>
          <p className="text-xs text-muted">{t("testText")}</p>
          <div className="flex gap-2">
            <button type="button" className="btn-ghost flex-1" onClick={() => test("cadastro")} disabled={!canTest}>{t("testReg")}</button>
            <button type="button" className="btn-ghost flex-1" onClick={() => test("deposito")} disabled={!canTest}>{t("testDep")}</button>
          </div>
          {!cfg.configured ? <p className="text-[11px] text-muted">{t("saveFirst")}</p> : !canTest && <p className="text-[11px] text-yellow-200">{t("testNeedsCode")}</p>}
        </div>
        {msg && <p className={cn("rounded-lg border px-3 py-2 text-sm", msg.ok ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" : "border-red-500/30 bg-red-500/10 text-red-300")}>{msg.text}</p>}
        <button className="btn-primary w-full py-2.5" disabled={busy}>{busy ? "…" : t("save")}</button>
      </section>
    </form>
  );
}

function Health({ brandId }: { brandId: string }) {
  const t = useTranslations("pixel.health");
  const { locale } = useApp();
  const q = useQuery({ queryKey: ["pixel-health", brandId], queryFn: () => f3.pixelHealth(brandId), refetchInterval: 30_000 });
  if (!q.data) return null;
  const h = q.data;
  const sup = (w: typeof h.h24) => Object.values(w.suprimido).reduce((s, n) => s + n, 0);
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <Stat label={t("success24")} value={percent(h.h24.taxaSucesso, locale, 0)} accent sub={t("sent", { n: h.h24.enviado })} />
      <Stat label={t("errors24")} value={<span className={h.h24.erro ? "text-red-300" : ""}>{h.h24.erro}</span>} sub={t("retrying", { n: h.h24.retentando })} />
      <Stat label={t("suppressed24")} value={sup(h.h24)} sub={Object.entries(h.h24.suprimido).map(([k, v]) => `${k} ${v}`).join(" · ") || "—"} />
      <Stat label={t("success7d")} value={percent(h.d7.taxaSucesso, locale, 0)} sub={t("sent", { n: h.d7.enviado })} />
      <Stat label={t("lastError")} value={<Activity size={22} className={h.ultimoErro ? "text-red-300" : "text-emerald-400"} />} sub={h.ultimoErro ? `${dateTime(h.ultimoErro.at, locale)} · ${h.ultimoErro.errorCode ?? h.ultimoErro.motivo ?? ""}` : t("none")} />
    </div>
  );
}

function Log({ brandId }: { brandId: string }) {
  const t = useTranslations("pixel.log");
  const { locale } = useApp();
  const qc = useQueryClient();
  const err = useErrText();
  const [status, setStatus] = useState<CapiLogStatus | "">("");
  const [teste, setTeste] = useState<"" | "0" | "1">("");
  const [error, setError] = useState<string | null>(null);
  const q = useInfiniteQuery({
    queryKey: ["pixel-log", brandId, status, teste],
    queryFn: ({ pageParam }) => f3.pixelLog(brandId, { status: status || undefined, teste: teste || undefined, cursor: pageParam, limit: 50 }),
    initialPageParam: null as string | null,
    getNextPageParam: (p) => p.nextCursor,
  });
  useEffect(() => setError(null), [status, teste]);
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  async function resend(id: string) {
    setError(null);
    try {
      await f3.resendPixel(brandId, id);
      setTimeout(() => qc.invalidateQueries({ queryKey: ["pixel-log", brandId] }), 2000);
    } catch (e) {
      setError(err(e));
    }
  }
  return (
    <section className="card p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-2xl leading-none">{t("title")}</h3>
        <div className="flex gap-1.5">
          <select className="input w-auto py-1 text-xs" value={status} onChange={(e) => setStatus(e.target.value as CapiLogStatus | "")}>
            <option value="">{t("allStatus")}</option>
            {(["enviado", "erro", "suprimido", "retentando"] as const).map((s) => (
              <option key={s} value={s}>{t(`st.${s}`)}</option>
            ))}
          </select>
          <select className="input w-auto py-1 text-xs" value={teste} onChange={(e) => setTeste(e.target.value as "" | "0" | "1")}>
            <option value="">{t("allModes")}</option>
            <option value="0">{t("prod")}</option>
            <option value="1">{t("test")}</option>
          </select>
        </div>
      </div>
      {error && <p className="mb-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      {q.isLoading && <Skeleton className="h-32" />}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead>
            <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="py-2 pr-2 font-medium">{t("when")}</th>
              <th className="px-2 py-2 font-medium">{t("event")}</th>
              <th className="px-2 py-2 font-medium">{t("player")}</th>
              <th className="px-2 py-2 font-medium">{t("status")}</th>
              <th className="px-2 py-2 font-medium">{t("reason")}</th>
              <th className="py-2 pl-2 text-right font-medium" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line/40">
                <td className="py-2 pr-2 text-xs text-muted">{dateTime(r.updatedAt ?? r.createdAt, locale)}</td>
                <td className="px-2 py-2 text-xs">
                  <span className="font-mono">{r.eventName ?? "—"}</span>
                  <span className="text-muted"> · {r.source}</span>
                  {r.teste && <Pill tone="blue">{t("test")}</Pill>}
                </td>
                <td className="px-2 py-2 font-mono text-xs text-muted">{r.externalPlayerId ?? "—"}</td>
                <td className="px-2 py-2"><Pill tone={LOG_TONE[r.status]}>{t(`st.${r.status}`)}</Pill></td>
                <td className="px-2 py-2 text-xs text-muted">{[r.motivo, r.errorCode, ...r.metaMessages].filter(Boolean).join(" · ") || "—"}</td>
                <td className="py-2 pl-2 text-right">
                  {r.canResend && (
                    <button className="btn-ghost px-2 py-1 text-xs" onClick={() => resend(r.id)}>
                      <RotateCw size={12} /> {t("resend")}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {q.data && rows.length === 0 && <p className="py-6 text-center text-sm text-muted">{t("empty")}</p>}
      {q.hasNextPage && (
        <button className="btn-ghost mt-3 w-full" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
          {t("more")}
        </button>
      )}
    </section>
  );
}
