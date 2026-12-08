"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Activity, Globe2, MapPin, Radio, Wallet } from "lucide-react";
import type { Brand, DashboardSummary, Locale } from "@crm/shared/browser";
import { useApp } from "@/components/providers";
import { money, num } from "@/lib/format";

type CountryPin = { code: string; lat: number; lon: number };
const PINS: CountryPin[] = [
  { code: "BR", lat: -10, lon: -52 }, { code: "CO", lat: 4, lon: -73 }, { code: "MX", lat: 23, lon: -102 },
  { code: "US", lat: 38, lon: -97 }, { code: "CA", lat: 57, lon: -106 }, { code: "AR", lat: -35, lon: -64 },
  { code: "CL", lat: -33, lon: -71 }, { code: "PE", lat: -10, lon: -76 }, { code: "GB", lat: 54, lon: -2 },
  { code: "ES", lat: 40, lon: -4 }, { code: "DE", lat: 51, lon: 10 }, { code: "ZA", lat: -29, lon: 24 },
  { code: "NG", lat: 9, lon: 8 }, { code: "KE", lat: 0, lon: 38 }, { code: "IN", lat: 22, lon: 79 },
  { code: "PK", lat: 30, lon: 70 }, { code: "CN", lat: 35, lon: 103 }, { code: "PH", lat: 12, lon: 122 },
  { code: "TH", lat: 16, lon: 101 }, { code: "VN", lat: 16, lon: 107 }, { code: "MY", lat: 4, lon: 102 },
  { code: "ID", lat: -2, lon: 118 }, { code: "AU", lat: -25, lon: 134 }, { code: "JP", lat: 37, lon: 138 },
];

type Operation = { country: string; brands: Brand[]; deposits: number };

function project(pin: CountryPin, rotation: number) {
  const lat = pin.lat * Math.PI / 180;
  const lon = (pin.lon + rotation) * Math.PI / 180;
  const depth = Math.cos(lat) * Math.cos(lon);
  return { x: 250 + 192 * Math.cos(lat) * Math.sin(lon), y: 250 - 192 * Math.sin(lat), depth };
}

export function OperationsGlobe({ summary, locale, currency, timezone }: { summary: DashboardSummary; locale: Locale; currency: string; timezone: string }) {
  const t = useTranslations("dashboard.operationsGlobe");
  const { brands, liveFeed } = useApp();
  const [rotation, setRotation] = useState(0);
  const [selectedCountry, setSelectedCountry] = useState<string | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const byBrand = useMemo(() => new Map(summary.byBrand.map((b) => [b.brandId, Number(b.depositsPeriodBase)])), [summary.byBrand]);
  const operations = useMemo(() => {
    const grouped = new Map<string, Operation>();
    for (const brand of brands) {
      const country = brand.settings.operationCountry?.toUpperCase();
      if (!country) continue;
      const entry = grouped.get(country) ?? { country, brands: [], deposits: 0 };
      entry.brands.push(brand);
      entry.deposits += byBrand.get(brand.id) ?? 0;
      grouped.set(country, entry);
    }
    return [...grouped.values()].sort((a, b) => b.deposits - a.deposits || a.country.localeCompare(b.country));
  }, [brands, byBrand]);
  const operationsByCountry = useMemo(() => new Map(operations.map((op) => [op.country, op])), [operations]);
  const names = useMemo(() => new Intl.DisplayNames([locale], { type: "region" }), [locale]);
  const events = useMemo(() => liveFeed
    .filter((item) => item.msg.type === "deposit.confirmed" && Date.now() - item.at < 24 * 60 * 60 * 1000)
    .slice(0, 8)
    .map((item) => item.msg.type === "deposit.confirmed" ? { ...item.msg, localId: item.id } : null)
    .filter((event): event is NonNullable<typeof event> => event !== null), [liveFeed]);
  const eventBrands = useMemo(() => new Map(brands.map((brand) => [brand.id, brand])), [brands]);
  const countryPins = operations.filter((op) => PINS.some((pin) => pin.code === op.country));
  const unpinnedCount = operations.length - countryPins.length;
  const selected = selectedCountry ? operationsByCountry.get(selectedCountry) : null;

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    let frame = 0;
    let previous = 0;
    let elapsed = 0;
    const animate = (now: number) => {
      if (previous) elapsed += now - previous;
      previous = now;
      if (elapsed > 75) {
        setRotation((value) => (value + elapsed * 0.003) % 360);
        elapsed = 0;
      }
      frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [reducedMotion]);

  const selectedTitle = selectedCountry ? names.of(selectedCountry) ?? selectedCountry : null;
  const fmtMoney = (value: number | string) => money(value, currency, locale);

  return (
    <section className="card relative overflow-hidden p-4 sm:p-5" aria-labelledby="operations-globe-title">
      <div className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full bg-[#ff6a00]/[0.07] blur-3xl" />
      <div className="relative flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-accent"><Globe2 size={17} /><span className="text-[11px] font-semibold uppercase tracking-[0.18em]">{t("eyebrow")}</span></div>
          <h2 id="operations-globe-title" className="mt-1 font-display text-2xl leading-none sm:text-3xl">{t("title")}</h2>
          <p className="mt-2 max-w-2xl text-xs leading-relaxed text-muted">{t("description")}</p>
        </div>
        <div className="inline-flex items-center gap-2 rounded-full border border-line bg-black/20 px-3 py-1.5 text-xs text-muted">
          <span className="relative flex h-2 w-2"><span className="absolute h-full w-full animate-ping rounded-full bg-up opacity-60" /><span className="relative h-2 w-2 rounded-full bg-up" /></span>
          {t("liveLabel")}
        </div>
      </div>

      <div className="relative mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.05fr)_minmax(300px,.95fr)]">
        <div className="relative min-h-[290px] overflow-hidden rounded-2xl border border-line bg-[#0c1118] sm:min-h-[350px]">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_48%_48%,rgba(15,107,120,.15),transparent_65%)]" />
          <svg className="absolute inset-0 m-auto h-[min(100%,360px)] max-h-full w-full" viewBox="0 0 500 500" role="img" aria-label={t("globeAlt")}>
            <defs>
              <radialGradient id="operation-globe-fill" cx="34%" cy="30%" r="72%"><stop offset="0" stopColor="#1b3340" /><stop offset=".64" stopColor="#0d1c27" /><stop offset="1" stopColor="#070c12" /></radialGradient>
              <linearGradient id="operation-globe-edge" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#2fe0bc" stopOpacity=".6" /><stop offset="1" stopColor="#4587ff" stopOpacity=".08" /></linearGradient>
              <clipPath id="operation-globe-clip"><circle cx="250" cy="250" r="205" /></clipPath>
              <filter id="operation-globe-glow"><feGaussianBlur stdDeviation="5" result="blur" /><feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
            </defs>
            <circle cx="250" cy="250" r="205" fill="url(#operation-globe-fill)" stroke="url(#operation-globe-edge)" strokeWidth="1.5" />
            <g clipPath="url(#operation-globe-clip)" fill="none" stroke="#68bec2" strokeOpacity=".18">
              <ellipse cx="250" cy="250" rx="203" ry="72" /><ellipse cx="250" cy="250" rx="203" ry="142" />
              <ellipse cx="250" cy="250" rx="105" ry="203" /><ellipse cx="250" cy="250" rx="171" ry="203" />
              <path d="M45 250h410M250 45v410" strokeOpacity=".12" />
            </g>
            <g clipPath="url(#operation-globe-clip)" fill="#388c88" fillOpacity=".26" stroke="#67c8b3" strokeOpacity=".24" strokeWidth="1.5">
              <path d="M93 145l27-29 36-10 15 12 31 5 13 17-9 18-24 2-11 18-18 6-4 25-13 10-5 28-16 2-8-18-18-12-6-24-18-14 8-19-7-17 15-10z" />
              <path d="M169 265l23 6 14 20-5 22 15 21-7 22-15 27-4 37-15 20-11-20-5-33-16-30 3-23-11-27 11-22-4-21 16 1z" />
              <path d="M224 129l21-13 25 5 16-10 23 14 18-3 26 18-5 17-21 3-12 21-17 3-7-15-22 2-14-14-21 3-8-14-15-1-7-16z" />
              <path d="M271 203l24-10 30 8 13 22-8 26-18 12-10 31-20 16-16-14-8-27-17-20 7-26z" />
              <path d="M355 285l25-11 27 13 16 26-8 28-21 11-25-7-19-20 1-24z" />
              <path d="M393 167l14-8 18 10-2 17-15 9-13-9z" />
            </g>
            {countryPins.map((op) => {
              const pin = PINS.find((point) => point.code === op.country)!;
              const point = project(pin, rotation);
              if (point.depth < -0.08) return null;
              const focused = selectedCountry === op.country;
              const pulse = events.some((event) => eventBrands.get(event.brandId)?.settings.operationCountry === op.country);
              const radius = focused ? 7 : pulse ? 5.5 : 4;
              return (
                <g key={op.country} role="button" tabIndex={0} aria-label={t("countryMarker", { country: names.of(op.country) ?? op.country, amount: fmtMoney(op.deposits) })}
                  onClick={() => setSelectedCountry(focused ? null : op.country)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedCountry(focused ? null : op.country); } }}
                  className="cursor-pointer outline-none">
                  {pulse && <circle cx={point.x} cy={point.y} r="13" fill="#38e2af" fillOpacity=".12" />}
                  <circle cx={point.x} cy={point.y} r={radius + 4} fill="#38e2af" fillOpacity={focused ? ".18" : ".08"} />
                  <circle cx={point.x} cy={point.y} r={radius} fill={focused ? "#ff8a2a" : "#48e0ad"} stroke="#071016" strokeWidth="2" filter="url(#operation-globe-glow)" />
                  <title>{`${names.of(op.country) ?? op.country}: ${fmtMoney(op.deposits)}`}</title>
                </g>
              );
            })}
          </svg>
          <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1.5"><MapPin size={12} className="text-up" />{t("configured", { count: num(operations.length, locale) })}</span>
            {unpinnedCount > 0 && <span>{t("notMapped", { count: num(unpinnedCount, locale) })}</span>}
          </div>
        </div>

        <div className="flex min-h-[290px] flex-col rounded-2xl border border-line bg-black/15 p-4 sm:min-h-[350px]">
          <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-muted">{t("periodTotal")}</p>
              <p className="mt-1 font-display text-3xl leading-none text-white">{fmtMoney(summary.selectedPeriod.deposits)}</p>
            </div>
            <div className="rounded-xl border border-line bg-panel2 p-2.5 text-accent"><Wallet size={18} /></div>
          </div>
          <p className="mt-2 text-[10px] text-muted">{summary.selectedPeriod.from} — {summary.selectedPeriod.to} · {timezone} · {currency}</p>

          {selected && selectedTitle ? (
            <div className="mt-3 rounded-xl border border-accent/30 bg-accent/[0.06] p-3">
              <button className="float-right text-xs text-muted hover:text-white" onClick={() => setSelectedCountry(null)} aria-label={t("clearSelection")}>×</button>
              <p className="text-xs font-semibold text-white">{selectedTitle}</p>
              <p className="mt-1 text-2xl font-semibold text-accent">{fmtMoney(selected.deposits)}</p>
              <p className="mt-1 text-xs text-muted">{t("brandCount", { count: num(selected.brands.length, locale) })}</p>
              <div className="mt-2 flex flex-wrap gap-1">{selected.brands.map((b) => <span key={b.id} className="rounded-full border border-line px-2 py-0.5 text-[10px] text-muted">{b.name}</span>)}</div>
            </div>
          ) : (
            <div className="mt-3 min-h-0 flex-1 overflow-auto">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-white"><Activity size={14} className="text-up" />{t("countriesTitle")}</div>
              {operations.length ? operations.slice(0, 5).map((op) => (
                <button key={op.country} onClick={() => setSelectedCountry(op.country)} className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left hover:bg-white/[0.04] focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent">
                  <span className="min-w-0"><span className="block truncate text-xs text-white">{names.of(op.country) ?? op.country}</span><span className="text-[10px] text-muted">{t("brandCount", { count: num(op.brands.length, locale) })}</span></span>
                  <span className="shrink-0 text-xs font-semibold text-[#89d9c4]">{fmtMoney(op.deposits)}</span>
                </button>
              )) : <p className="rounded-lg border border-dashed border-line p-3 text-xs leading-relaxed text-muted">{t("noConfiguredCountry")}</p>}
            </div>
          )}

          <div className="mt-3 border-t border-line pt-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-xs font-semibold text-white"><Radio size={14} className="text-accent" />{t("recentTitle")}</p>
              <span className="text-[10px] text-muted">{t("confirmedOnly")}</span>
            </div>
            {events.length ? <ul className="space-y-2">
              {events.slice(0, 3).map((event) => {
                const brand = eventBrands.get(event.brandId);
                const code = brand?.settings.operationCountry;
                const at = new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: timezone }).format(new Date(event.occurredAt));
                return <li key={event.localId} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="min-w-0 truncate text-muted"><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-up" />{brand?.name ?? "—"}{code ? ` · ${names.of(code) ?? code}` : ""} · {at}</span>
                  <span className="shrink-0 font-medium text-white">{event.amountBase == null ? t("unavailable") : fmtMoney(event.amountBase)}</span>
                </li>;
              })}
            </ul> : <p className="text-[11px] leading-relaxed text-muted">{t("waitingEvents")}</p>}
          </div>
        </div>
      </div>
      <p className="relative mt-3 text-[10px] leading-relaxed text-muted">{t("methodNote", { timezone, currency })}</p>
    </section>
  );
}
