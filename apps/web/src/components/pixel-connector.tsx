"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Copy, MousePointerClick, Radio } from "lucide-react";
import { ds } from "@/lib/data";
import { useApp } from "./providers";

export function PixelConnector({ brandId }: { brandId: string }) {
  const t = useTranslations("integrations.pixel");
  const { can } = useApp();
  const qc = useQueryClient();
  const state = useQuery({ queryKey: ["pixel-setup", brandId], queryFn: () => ds.getPixelSetup(brandId), enabled: can("settings.manage") });
  const [origins, setOrigins] = useState("");
  useEffect(() => { if (state.data) setOrigins(state.data.origins.join("\n")); }, [state.data]);
  const configure = useMutation({ mutationFn: (recordingMinutes: number) => ds.configurePixel(brandId, { origins: origins.split(/[\n,]/).map((x) => x.trim()).filter(Boolean), recordingMinutes }), onSuccess: () => qc.invalidateQueries({ queryKey: ["pixel-setup", brandId] }) });
  if (!can("settings.manage")) return null;
  const data = state.data;
  const run = (minutes = 0) => configure.mutate(minutes);
  return <section className="card space-y-4 p-5" data-tour="pixel-connector">
    <div className="flex items-center gap-2"><MousePointerClick className="text-accent" size={18} /><h2 className="font-display text-2xl">{t("title")}</h2></div>
    <p className="text-sm text-muted">{t("description")}</p>
    <label className="block space-y-1"><span className="label">{t("origins")}</span><textarea className="input min-h-20" value={origins} onChange={(e) => setOrigins(e.target.value)} placeholder="https://www.casa.example" /><span className="text-xs text-muted">{t("originsHint")}</span></label>
    <div className="flex flex-wrap gap-2"><button className="btn-secondary" onClick={() => run()} disabled={configure.isPending}>{t("save")}</button><button className="btn-secondary" onClick={() => run(15)} disabled={configure.isPending}><Radio size={14} />{t("record")}</button></div>
    {state.isLoading && <p className="text-xs text-muted">{t("loading")}</p>}
    {configure.error && <p role="alert" className="text-sm text-red-300">{t("error")}</p>}
    {data?.snippet && <div className="space-y-2"><h3 className="text-sm font-medium">{t("snippet")}</h3><div className="flex gap-2"><code className="block min-w-0 flex-1 break-all rounded-lg bg-panel2 p-3 text-xs">{data.snippet}</code><button className="btn-secondary self-start" title={t("copy")} aria-label={t("copy")} onClick={() => navigator.clipboard.writeText(data.snippet!)}><Copy size={14} /></button></div></div>}
    <div className="rounded-lg border border-line bg-panel2 p-3"><h3 className="mb-2 text-sm font-medium">{t("funnel")}</h3><dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5"><div><dt className="text-muted">{t("views")}</dt><dd>{data?.funnel.views ?? 0}</dd></div><div><dt className="text-muted">{t("signups")}</dt><dd>{data?.funnel.signups ?? 0}</dd></div><div><dt className="text-muted">{t("logins")}</dt><dd>{data?.funnel.logins ?? 0}</dd></div><div><dt className="text-muted">{t("unconfirmed")}</dt><dd>{data?.funnel.unconfirmed_deposits ?? 0}</dd></div><div><dt className="text-muted">{t("confirmed")}</dt><dd>{data?.funnel.confirmed_deposits ?? 0}</dd></div></dl><p className="mt-2 text-xs text-amber-200">{t("depositWarning")}</p></div>
    {data?.recordingUntil && <p role="status" className="text-xs text-emerald-300">{t("recordingUntil", { date: new Date(data.recordingUntil).toLocaleString() })}</p>}
    {data?.recordingHints.length ? <details><summary className="cursor-pointer text-sm">{t("hints", { n: data.recordingHints.length })}</summary><ul className="mt-2 space-y-1 text-xs text-muted">{data.recordingHints.map((hint) => <li key={hint.event_id}>{hint.page_path} · {hint.selector_hint?.tag} · {(hint.selector_hint?.fieldNames ?? []).join(", ")}</li>)}</ul></details> : null}
  </section>;
}
