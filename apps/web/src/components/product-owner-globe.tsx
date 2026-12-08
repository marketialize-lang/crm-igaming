"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { geoCentroid, geoGraticule10, geoOrthographic, geoPath } from "d3-geo";
import { feature, mesh } from "topojson-client";
import type { FeatureCollection } from "geojson";
import countriesData from "world-atlas/countries-50m.json";
import isoCountries from "i18n-iso-countries";
import enCountries from "i18n-iso-countries/langs/en.json";
import ptCountries from "i18n-iso-countries/langs/pt.json";
import esCountries from "i18n-iso-countries/langs/es.json";
import zhCountries from "i18n-iso-countries/langs/zh.json";
import type { Locale } from "@crm/shared/browser";
import type { ProductOwnerOverview } from "@/lib/data/types";
import { countryLabel } from "@/lib/product-owner-format";

isoCountries.registerLocale(enCountries);
isoCountries.registerLocale(ptCountries);
isoCountries.registerLocale(esCountries);
isoCountries.registerLocale(zhCountries);

type WorldTopology = Parameters<typeof feature>[0];
const topology = countriesData as unknown as WorldTopology;
const world = feature(topology, topology.objects.countries) as FeatureCollection;
const borders = mesh(topology, topology.objects.countries as unknown as Parameters<typeof mesh>[1], (a, b) => a !== b);
const locations = new Map<string, { coordinates: [number, number] }>();
for (const item of world.features) {
  const numeric = String((item as { id?: string | number }).id ?? "").padStart(3, "0");
  const code = isoCountries.numericToAlpha2(numeric);
  if (code) locations.set(code, { coordinates: geoCentroid(item as never) as [number, number] });
}

export function ProductOwnerGlobe({ countries, locale, selected, onSelect, unavailable = false }: {
  countries: ProductOwnerOverview["countries"]; locale: Locale; selected: string | null; onSelect: (country: string | null) => void; unavailable?: boolean;
}) {
  const t = useTranslations("productOwner.globe");
  const [rotation, setRotation] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef<{ x: number; rotation: number } | null>(null);
  const projection = useMemo(() => geoOrthographic().translate([250, 205]).scale(174).clipAngle(90).rotate([-rotation, -12]), [rotation]);
  const path = useMemo(() => geoPath(projection), [projection]);
  const graticulePath = path(geoGraticule10());
  const landPath = path(world);
  const borderPath = path(borders);
  const active = useMemo(() => countries.filter((x) => locations.has(x.country)), [countries]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    update(); media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (reducedMotion || dragging) return;
    const timer = window.setInterval(() => setRotation((value) => (value + 0.12) % 360), 50);
    return () => window.clearInterval(timer);
  }, [reducedMotion, dragging]);

  const endDrag = useCallback(() => { dragOrigin.current = null; setDragging(false); }, []);
  return (
    <div className="relative flex min-h-[320px] flex-col overflow-hidden rounded-2xl border border-line bg-[#071019] sm:min-h-[420px]">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_47%,rgba(27,112,136,.23),transparent_58%)]" />
      <div className="pointer-events-none absolute inset-0 opacity-30" style={{ backgroundImage: "radial-gradient(1px 1px at 18% 23%,#c9e9ff 45%,transparent 100%),radial-gradient(1px 1px at 77% 19%,#c9e9ff 45%,transparent 100%),radial-gradient(1px 1px at 82% 64%,#c9e9ff 45%,transparent 100%),radial-gradient(1px 1px at 23% 73%,#c9e9ff 45%,transparent 100%),radial-gradient(1px 1px at 67% 84%,#c9e9ff 45%,transparent 100%)" }} />
      <div className="relative z-10 flex items-center justify-between gap-2 px-4 pt-4">
        <p className="text-[10px] font-semibold uppercase tracking-[.18em] text-accent">CAIYUAN · {t("title")}</p>
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] ${unavailable ? "border-line bg-panel2 text-muted" : "border-up/25 bg-up/[.07] text-up"}`}><i className={`h-1.5 w-1.5 rounded-full ${unavailable ? "bg-muted" : "animate-pulse bg-up"}`} />{unavailable ? t("unavailable") : t("status")}</span>
      </div>
      <svg
        className={`relative z-[1] mx-auto mt-1 h-[min(78vw,430px)] w-full max-w-[600px] touch-none select-none ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
        viewBox="0 0 500 410" role="group" aria-label={t("title")} tabIndex={0}
        onPointerDown={(event) => { dragOrigin.current = { x: event.clientX, rotation }; setDragging(true); event.currentTarget.setPointerCapture(event.pointerId); }}
        onPointerMove={(event) => { if (dragOrigin.current) setRotation((dragOrigin.current.rotation - (event.clientX - dragOrigin.current.x) * 0.55 + 360) % 360); }}
        onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}
        onKeyDown={(event) => { if (event.key === "ArrowLeft") setRotation((r) => r - 8); if (event.key === "ArrowRight") setRotation((r) => r + 8); }}
      >
        <defs>
          <radialGradient id="owner-globe-sea" cx="34%" cy="29%" r="73%"><stop stopColor="#1b5362" /><stop offset=".52" stopColor="#0d2a3c" /><stop offset="1" stopColor="#050d18" /></radialGradient>
          <radialGradient id="owner-globe-shade" cx="40%" cy="34%" r="72%"><stop offset=".48" stopColor="#00121f" stopOpacity="0" /><stop offset=".84" stopColor="#020814" stopOpacity=".2" /><stop offset="1" stopColor="#020814" stopOpacity=".86" /></radialGradient>
          <linearGradient id="owner-globe-rim" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#78f2e2" stopOpacity=".85" /><stop offset=".52" stopColor="#288daf" stopOpacity=".55" /><stop offset="1" stopColor="#708dff" stopOpacity=".2" /></linearGradient>
          <clipPath id="owner-globe-clip"><circle cx="250" cy="205" r="174" /></clipPath>
          <filter id="owner-globe-glow"><feGaussianBlur stdDeviation="7" /></filter>
        </defs>
        <circle cx="250" cy="205" r="181" fill="#3cc8e7" opacity=".12" filter="url(#owner-globe-glow)" />
        <circle cx="250" cy="205" r="176" fill="none" stroke="#3ad3e2" strokeOpacity=".24" strokeWidth="4" />
        <circle cx="250" cy="205" r="174" fill="url(#owner-globe-sea)" stroke="url(#owner-globe-rim)" strokeWidth="1.4" />
        <g clipPath="url(#owner-globe-clip)">
          {graticulePath && <path d={graticulePath} fill="none" stroke="#66b9d1" strokeOpacity=".24" strokeWidth=".65" />}
          <path d={landPath ?? ""} fill="#379b8b" fillOpacity=".82" />
          {borderPath && <path d={borderPath} fill="none" stroke="#a2e3c1" strokeOpacity=".35" strokeWidth=".35" />}
          {active.map((item) => {
            const location = locations.get(item.country);
            const point = location ? projection(location.coordinates) : null;
            if (!point || point[0] == null || point[1] == null) return null;
            const focused = selected === item.country;
            const weight = item.sales * 2 + item.trials + item.delivered * 2;
            const radius = focused ? 7 : Math.min(6.5, 3.5 + Math.log1p(weight) * .55);
            return <g key={item.country} role="button" tabIndex={0} aria-label={`${countryLabel(item.country, locale)} · ${item.trials} · ${item.sales}`} className="cursor-pointer outline-none" onClick={(event) => { event.stopPropagation(); onSelect(focused ? null : item.country); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); onSelect(focused ? null : item.country); } }}>
              {focused && <circle cx={point[0]} cy={point[1]} r="18" fill="#ff7a12" fillOpacity=".24">{!reducedMotion && <animate attributeName="r" values="13;20;13" dur="2.4s" repeatCount="indefinite" />}</circle>}
              <circle cx={point[0]} cy={point[1]} r={radius} fill={focused ? "#ff8a2a" : "#7af0cf"} stroke="#061522" strokeWidth="2" />
              <title>{`${countryLabel(item.country, locale)} · ${item.trials} · ${item.sales}`}</title>
            </g>;
          })}
          <circle cx="250" cy="205" r="174" fill="url(#owner-globe-shade)" />
        </g>
        <circle cx="250" cy="205" r="174" fill="none" stroke="url(#owner-globe-rim)" strokeOpacity=".75" strokeWidth="1" />
      </svg>
      <div className="relative z-10 mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-white/[.06] px-4 py-3 text-[10px] text-muted">
        <span>{t("countries", { count: active.length })}</span>
        <span className="inline-flex items-center gap-2"><i className="h-2 w-2 rounded-full bg-[#7af0cf]" />{t("activityLegend")}<i className="ml-2 h-2 w-2 rounded-full bg-[#ff8a2a]" />{t("selectedLegend")}</span>
        <span>{t("drag")}</span>
      </div>
    </div>
  );
}
