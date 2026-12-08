"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { geoCentroid, geoGraticule10, geoOrthographic, geoPath } from "d3-geo";
import { feature, mesh } from "topojson-client";
import type { Feature, FeatureCollection } from "geojson";
import countriesData from "world-atlas/countries-50m.json";
import isoCountries from "i18n-iso-countries";
import enCountries from "i18n-iso-countries/langs/en.json";
import ptCountries from "i18n-iso-countries/langs/pt.json";
import esCountries from "i18n-iso-countries/langs/es.json";
import zhCountries from "i18n-iso-countries/langs/zh.json";
import { Activity, Check, CircleHelp, Globe2, MapPin, Radio, RotateCcw, Wallet } from "lucide-react";
import type { Brand, DashboardSummary, Locale } from "@crm/shared/browser";
import { useRouter } from "next/navigation";
import { useApp } from "@/components/providers";
import { money, num } from "@/lib/format";

isoCountries.registerLocale(enCountries);
isoCountries.registerLocale(ptCountries);
isoCountries.registerLocale(esCountries);
isoCountries.registerLocale(zhCountries);

type CountryFeature = Feature;
type WorldTopology = Parameters<typeof feature>[0];
const topology = countriesData as unknown as WorldTopology;
const countriesObject = topology.objects.countries;
const countries = feature(topology, countriesObject) as FeatureCollection;
const borders = mesh(topology, countriesObject as unknown as Parameters<typeof mesh>[1], (a, b) => a !== b);
const countryByCode = new Map<string, { feature: CountryFeature; coordinates: [number, number] }>();
for (const country of countries.features) {
  const numeric = String((country as { id?: string | number }).id ?? "").padStart(3, "0");
  const code = isoCountries.numericToAlpha2(numeric);
  if (code) countryByCode.set(code, { feature: country, coordinates: geoCentroid(country as never) as [number, number] });
}

type Operation = { country: string; brands: Brand[]; deposits: number };
type RealtimeStatus = "connecting" | "connected" | "reconnecting" | "disconnected" | "demo";

function countryName(code: string, locale: Locale) {
  const displayLocale = locale === "zh-CN" ? "zh" : locale === "pt-BR" ? "pt" : locale;
  return isoCountries.getName(code, displayLocale) ?? new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
}

export function OperationsGlobe({ summary, locale, currency, timezone }: { summary: DashboardSummary; locale: Locale; currency: string; timezone: string }) {
  const t = useTranslations("dashboard.operationsGlobe");
  const router = useRouter();
  const { brands, liveFeed, realtimeStatus } = useApp();
  const [rotation, setRotation] = useState(0);
  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef<{ x: number; rotation: number } | null>(null);
  const byBrand = useMemo(() => new Map(summary.byBrand.map((b) => [b.brandId, Number(b.depositsPeriodBase)])), [summary.byBrand]);
  const operations = useMemo(() => {
    const grouped = new Map<string, Operation>();
    for (const brand of brands) {
      const country = brand.settings.operationCountry?.toUpperCase();
      if (!country || !countryByCode.has(country)) continue;
      const entry = grouped.get(country) ?? { country, brands: [], deposits: 0 };
      entry.brands.push(brand);
      entry.deposits += byBrand.get(brand.id) ?? 0;
      grouped.set(country, entry);
    }
    return [...grouped.values()].sort((a, b) => b.deposits - a.deposits || a.country.localeCompare(b.country));
  }, [brands, byBrand]);
  const selected = selectedCountry ? operations.find((op) => op.country === selectedCountry) : null;
  const eventBrands = useMemo(() => new Map(brands.map((brand) => [brand.id, brand])), [brands]);
  const events = useMemo(() => liveFeed.slice(0, 7), [liveFeed]);
  const projection = useMemo(() => geoOrthographic().translate([250, 205]).scale(174).clipAngle(90).rotate([-rotation, -12]), [rotation]);
  const path = useMemo(() => geoPath(projection), [projection]);
  const graticulePath = path(geoGraticule10());
  const landPath = path(countries);
  const borderPath = path(borders);
  const selectedName = selected ? countryName(selected.country, locale) : null;
  const fmtMoney = (value: number | string) => money(value, currency, locale);
  const statusKey: Record<RealtimeStatus, string> = { connecting: "statusConnecting", connected: "statusConnected", reconnecting: "statusReconnecting", disconnected: "statusDisconnected", demo: "statusDemo" };
  const statusGood = realtimeStatus === "connected";

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (reducedMotion || dragging) return;
    const timer = window.setInterval(() => setRotation((value) => (value + 0.18) % 360), 40);
    return () => window.clearInterval(timer);
  }, [reducedMotion, dragging]);

  const endDrag = useCallback(() => {
    dragOrigin.current = null;
    setDragging(false);
  }, []);

  return (
    <section className="card relative overflow-hidden p-4 sm:p-6" aria-labelledby="operations-globe-title">
      <div className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full bg-[#ff6a00]/[0.07] blur-3xl" />
      <div className="relative flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-accent"><Globe2 size={17} /><span className="text-[11px] font-semibold uppercase tracking-[0.18em]">{t("eyebrow")}</span></div>
          <h2 id="operations-globe-title" className="mt-1 font-display text-2xl leading-none sm:text-3xl">{t("title")}</h2>
          <p className="mt-2 max-w-2xl text-xs leading-relaxed text-muted">{t("description")}</p>
        </div>
        <div className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs ${statusGood ? "border-up/30 bg-up/[0.08] text-up" : "border-line bg-black/20 text-muted"}`} title={t("statusScope")}>
          <span className={`h-2 w-2 rounded-full ${statusGood ? "bg-up" : realtimeStatus === "connecting" || realtimeStatus === "reconnecting" ? "animate-pulse bg-accent" : "bg-muted"}`} />
          {t(statusKey[realtimeStatus])}
          <span className="group relative inline-flex"><CircleHelp size={13} aria-label={t("statusHelp")} /><span className="pointer-events-none absolute right-0 top-5 z-20 hidden w-56 rounded-lg border border-line bg-panel p-2 text-[10px] leading-relaxed text-muted shadow-xl group-hover:block">{t("statusScope")}</span></span>
        </div>
      </div>

      <div className="relative mt-5 grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(320px,.85fr)]">
        <div className="relative flex min-h-[330px] flex-col overflow-hidden rounded-2xl border border-line bg-[#071019] sm:min-h-[400px]">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_47%,rgba(27,112,136,.23),transparent_58%)]" />
          <div className="pointer-events-none absolute inset-0 opacity-30" style={{ backgroundImage: "radial-gradient(1px 1px at 18% 23%,#c9e9ff 45%,transparent 100%),radial-gradient(1px 1px at 77% 19%,#c9e9ff 45%,transparent 100%),radial-gradient(1px 1px at 82% 64%,#c9e9ff 45%,transparent 100%),radial-gradient(1px 1px at 23% 73%,#c9e9ff 45%,transparent 100%),radial-gradient(1px 1px at 67% 84%,#c9e9ff 45%,transparent 100%)" }} />
          <svg
            className={`relative mx-auto mt-1 h-[min(72vw,390px)] w-full max-w-[590px] touch-none select-none ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
            viewBox="0 0 500 410" role="group" aria-label={t("globeAlt")} tabIndex={0}
            onPointerDown={(event) => { dragOrigin.current = { x: event.clientX, rotation }; setDragging(true); event.currentTarget.setPointerCapture(event.pointerId); }}
            onPointerMove={(event) => { if (dragOrigin.current) setRotation((dragOrigin.current.rotation - (event.clientX - dragOrigin.current.x) * 0.55 + 360) % 360); }}
            onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}
            onKeyDown={(event) => { if (event.key === "ArrowLeft") setRotation((r) => r - 8); if (event.key === "ArrowRight") setRotation((r) => r + 8); }}
          >
            <defs>
              <radialGradient id="globe-sea" cx="34%" cy="29%" r="73%"><stop stopColor="#1b5362" /><stop offset=".52" stopColor="#0d2a3c" /><stop offset="1" stopColor="#050d18" /></radialGradient>
              <radialGradient id="globe-shade" cx="40%" cy="34%" r="72%"><stop offset=".48" stopColor="#00121f" stopOpacity="0" /><stop offset=".84" stopColor="#020814" stopOpacity=".2" /><stop offset="1" stopColor="#020814" stopOpacity=".86" /></radialGradient>
              <linearGradient id="globe-rim" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#78f2e2" stopOpacity=".85" /><stop offset=".52" stopColor="#288daf" stopOpacity=".55" /><stop offset="1" stopColor="#708dff" stopOpacity=".2" /></linearGradient>
              <clipPath id="globe-sphere-clip"><circle cx="250" cy="205" r="174" /></clipPath>
              <filter id="globe-atmosphere"><feGaussianBlur stdDeviation="7" /></filter>
            </defs>
            <circle cx="250" cy="205" r="181" fill="#3cc8e7" opacity=".12" filter="url(#globe-atmosphere)" />
            <circle cx="250" cy="205" r="176" fill="none" stroke="#3ad3e2" strokeOpacity=".24" strokeWidth="4" />
            <circle cx="250" cy="205" r="174" fill="url(#globe-sea)" stroke="url(#globe-rim)" strokeWidth="1.4" />
            <g clipPath="url(#globe-sphere-clip)">
              {graticulePath && <path d={graticulePath} fill="none" stroke="#66b9d1" strokeOpacity=".24" strokeWidth=".65" />}
              <path d={landPath ?? ""} fill="#379b8b" fillOpacity=".82" stroke="none" />
              {borderPath && <path d={borderPath} fill="none" stroke="#a2e3c1" strokeOpacity=".35" strokeWidth=".35" />}
              {operations.map((op) => {
                const location = countryByCode.get(op.country);
                const point = location ? projection(location.coordinates) : null;
                if (!point || point[0] == null || point[1] == null) return null;
                const focused = selectedCountry === op.country;
                return <g key={op.country} role="button" tabIndex={0} aria-label={t("countryMarker", { country: countryName(op.country, locale), amount: fmtMoney(op.deposits) })} className="cursor-pointer outline-none" onClick={(event) => { event.stopPropagation(); setSelectedCountry(focused ? null : op.country); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); setSelectedCountry(focused ? null : op.country); } }}>
                  {focused && <circle cx={point[0]} cy={point[1]} r="17" fill="#ff7a12" fillOpacity=".22" />}
                  <circle cx={point[0]} cy={point[1]} r={focused ? 6.5 : 4.5} fill={focused ? "#ff8a2a" : "#7af0cf"} stroke="#061522" strokeWidth="2" />
                  <title>{`${countryName(op.country, locale)}: ${fmtMoney(op.deposits)}`}</title>
                </g>;
              })}
              <circle cx="250" cy="205" r="174" fill="url(#globe-shade)" />
            </g>
            <circle cx="250" cy="205" r="174" fill="none" stroke="url(#globe-rim)" strokeOpacity=".75" strokeWidth="1" />
          </svg>
          <div className="relative mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] px-4 py-3 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1.5"><MapPin size={12} className="text-up" />{t("configured", { count: num(operations.length, locale) })}</span>
            <span className="inline-flex items-center gap-2"><span className="inline-block h-2 w-2 rounded-full bg-[#7af0cf]" />{t("legendConfigured")}<span className="ml-2 inline-block h-2 w-2 rounded-full bg-[#ff8a2a]" />{t("legendSelected")}</span>
            <span className="inline-flex items-center gap-1"><RotateCcw size={11} />{t("dragHint")}</span>
          </div>
        </div>

        <div className="flex min-h-[330px] flex-col rounded-2xl border border-line bg-black/15 p-4 sm:min-h-[400px]">
          <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
            <div><p className="text-[10px] font-semibold uppercase tracking-widest text-muted">{t("periodTotal")}</p><p className="mt-1 font-display text-3xl leading-none text-white">{fmtMoney(summary.selectedPeriod.deposits)}</p></div>
            <div className="rounded-xl border border-line bg-panel2 p-2.5 text-accent"><Wallet size={18} /></div>
          </div>
          <p className="mt-2 text-[10px] text-muted">{summary.selectedPeriod.from} — {summary.selectedPeriod.to} · {timezone} · {currency}</p>

          <div className="mt-3 min-h-0 flex-1 overflow-auto">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-white"><Activity size={14} className="text-up" />{selectedName ?? t("countriesTitle")}</div>
            {selected ? <div className="mb-2 rounded-xl border border-accent/30 bg-accent/[0.06] p-3"><button className="float-right text-xs text-muted hover:text-white" onClick={() => setSelectedCountry(null)} aria-label={t("clearSelection")}>×</button><p className="text-2xl font-semibold text-accent">{fmtMoney(selected.deposits)}</p><p className="mt-1 text-xs text-muted">{t("brandCount", { count: num(selected.brands.length, locale) })}</p><div className="mt-2 flex flex-wrap gap-1">{selected.brands.map((brand) => <span key={brand.id} className="rounded-full border border-line px-2 py-0.5 text-[10px] text-muted">{brand.name}</span>)}</div></div> : null}
            {operations.length ? operations.slice(0, 5).map((op) => (
              <button key={op.country} onClick={() => setSelectedCountry(op.country)} className={`flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left hover:bg-white/[0.04] focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent ${selectedCountry === op.country ? "bg-white/[0.05]" : ""}`}>
                <span className="flex min-w-0 items-center gap-2"><span className={`h-2 w-2 shrink-0 rounded-full ${selectedCountry === op.country ? "bg-accent" : "bg-up"}`} /><span className="min-w-0"><span className="block truncate text-xs text-white">{countryName(op.country, locale)}</span><span className="text-[10px] text-muted">{t("brandCount", { count: num(op.brands.length, locale) })}</span></span></span>
                <span className="shrink-0 text-xs font-semibold text-[#89d9c4]">{fmtMoney(op.deposits)}</span>
              </button>
            )) : <div className="rounded-lg border border-dashed border-line p-3 text-xs leading-relaxed text-muted"><p>{t("noConfiguredCountry")}</p><button onClick={() => router.push("/settings")} className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-2 font-semibold text-black hover:brightness-110"><Check size={13} />{t("configureCountry")}</button></div>}
          </div>

          <div className="mt-3 border-t border-line pt-3">
            <div className="mb-2 flex items-center justify-between gap-2"><p className="flex items-center gap-2 text-xs font-semibold text-white"><Radio size={14} className="text-accent" />{t("recentTitle")}</p><span className="text-[10px] text-muted">{t("sessionOnly")}</span></div>
            {events.length ? <ul className="space-y-2">{events.slice(0, 4).map((event) => {
              const brand = eventBrands.get(event.brandId);
              const country = brand?.settings.operationCountry;
              const at = new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: timezone }).format(new Date(event.at));
              return <li key={event.id} className="flex items-center justify-between gap-2 text-[11px]"><span className="min-w-0 truncate text-muted"><span className={`mr-1 inline-block h-1.5 w-1.5 rounded-full ${event.type === "deposit" ? "bg-up" : "bg-accent"}`} />{t(event.type === "deposit" ? "eventDeposit" : "eventRegistration")}{brand ? ` · ${brand.name}` : ""}{country ? ` · ${countryName(country, locale)}` : ""} · {at}</span>{event.type === "deposit" && <span className="shrink-0 font-medium text-white">{event.amountBase == null ? t("unavailable") : fmtMoney(event.amountBase)}</span>}</li>;
            })}</ul> : <p className="text-[11px] leading-relaxed text-muted">{t("waitingEvents")}</p>}
          </div>
        </div>
      </div>
      <p className="relative mt-3 text-[10px] leading-relaxed text-muted">{t("methodNote", { timezone, currency })}</p>
    </section>
  );
}
