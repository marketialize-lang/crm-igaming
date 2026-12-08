"use client";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, Plus, Save, Thermometer, Palette, Globe2, Languages } from "lucide-react";
import { TEMPERATURE_COLORS, TEMPERATURE_ICONS, validateRules, type Brand, type BrandSettings, type Locale, type TemperatureRules } from "@crm/shared/browser";
import { ds } from "@/lib/data";
import { useApp } from "@/components/providers";
import { BrandTabs, useBrandForPage } from "@/components/brand-tabs";
import { CostsPanel } from "@/components/profit";
import { Modal, PageTitle, Toggle } from "@/components/ui";
import { LOCALE_OPTIONS } from "@/i18n/config";
import { LicensePanel } from "@/components/license-panel";
import { SecurityPanel } from "@/components/security-panel";
import { PixelPanel } from "@/components/pixel-panel";
import { HelpButton } from "@/components/help-button";
import { cn } from "@/lib/cn";
import { req } from "@/lib/data/http";

const CURRENCIES = ["USD", "BRL", "INR", "PHP", "MXN", "EUR", "USDT", "IDR", "VND", "THB", "MYR", "NGN", "KES", "ARS", "CLP", "COP", "PEN", "BDT", "PKR"];

function BrandSettingsPanel() {
  const t = useTranslations("settings");
  const locale = useLocale();
  const tc = useTranslations("common");
  const tt = useTranslations("temp");
  const { brands, can, setBrandId } = useApp();
  const qc = useQueryClient();
  const [brandId] = useBrandForPage();
  const brand = brands.find((b) => b.id === brandId);
  const [name, setName] = useState("");
  const [s, setS] = useState<BrandSettings | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [cloneOpen, setCloneOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [cloneName, setCloneName] = useState("");
  const [templateOpen, setTemplateOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [templateCurrency, setTemplateCurrency] = useState("USD");
  const [templateCountry, setTemplateCountry] = useState("BR");
  const [templateDomain, setTemplateDomain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const timezones = useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone");
    } catch {
      return ["UTC", "America/Sao_Paulo", "Asia/Manila", "Asia/Kolkata", "America/New_York"];
    }
  }, []);
  const operationCountries = useMemo(() => {
    const codes = "AD,AE,AF,AG,AI,AL,AM,AO,AQ,AR,AS,AT,AU,AW,AX,AZ,BA,BB,BD,BE,BF,BG,BH,BI,BJ,BL,BM,BN,BO,BQ,BR,BS,BT,BV,BW,BY,BZ,CA,CC,CD,CF,CG,CH,CI,CK,CL,CM,CN,CO,CR,CU,CV,CW,CX,CY,CZ,DE,DJ,DK,DM,DO,DZ,EC,EE,EG,EH,ER,ES,ET,FI,FJ,FK,FM,FO,FR,GA,GB,GD,GE,GF,GG,GH,GI,GL,GM,GN,GP,GQ,GR,GS,GT,GU,GW,GY,HK,HM,HN,HR,HT,HU,ID,IE,IL,IM,IN,IO,IQ,IR,IS,IT,JE,JM,JO,JP,KE,KG,KH,KI,KM,KN,KP,KR,KW,KY,KZ,LA,LB,LC,LI,LK,LR,LS,LT,LU,LV,LY,MA,MC,MD,ME,MF,MG,MH,MK,ML,MM,MN,MO,MP,MQ,MR,MS,MT,MU,MV,MW,MX,MY,MZ,NA,NC,NE,NF,NG,NI,NL,NO,NP,NR,NU,NZ,OM,PA,PE,PF,PG,PH,PK,PL,PM,PN,PR,PS,PT,PW,PY,QA,RE,RO,RS,RU,RW,SA,SB,SC,SD,SE,SG,SH,SI,SJ,SK,SL,SM,SN,SO,SR,SS,ST,SV,SX,SY,SZ,TC,TD,TF,TG,TH,TJ,TK,TL,TM,TN,TO,TR,TT,TV,TW,TZ,UA,UG,UM,US,UY,UZ,VA,VC,VE,VG,VI,VN,VU,WF,WS,YE,YT,ZA,ZM,ZW".split(",");
    const names = new Intl.DisplayNames([locale], { type: "region" });
    return codes.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name, locale));
  }, [locale]);

  useEffect(() => {
    if (brand) {
      setName(brand.name);
      setS(structuredClone(brand.settings));
    }
  }, [brand]);

  if (!brand || !s) return null;
  const ruleErrors = validateRules(s.temperatureRules);
  const setRule = (k: keyof TemperatureRules, v: number) => setS({ ...s, temperatureRules: { ...s.temperatureRules, [k]: v } });
  const editable = can("settings.manage");

  async function save() {
    setError(null);
    try {
      await ds.updateBrand(brand!.id, { name, settings: s! });
      await qc.invalidateQueries({ queryKey: ["brands"] });
      qc.invalidateQueries({ queryKey: ["board"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      setSaved(tc("saved"));
      setTimeout(() => setSaved(null), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  async function clone() {
    const b = await ds.cloneBrand(brand!.id, cloneName || `${brand!.name} 2`);
    await qc.invalidateQueries({ queryKey: ["brands"] });
    setCloneOpen(false);
    setCloneName("");
    setBrandId(b.id);
  }
  async function cloneTemplate() {
    setError(null);
    try {
      const b = await req<Brand>("POST", `/brands/${brand!.id}/clone-template`, { name: templateName, currency: templateCurrency.toUpperCase(), country: templateCountry.toUpperCase(), ...(templateDomain ? { domain: templateDomain } : {}) });
      await qc.invalidateQueries({ queryKey: ["brands"] });
      setTemplateOpen(false); setTemplateName(""); setTemplateDomain(""); setBrandId(b.id);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  async function createNew() {
    setCreateError(null);
    try {
      const b = await ds.createBrand({ name: cloneName || t("newBrandDefault") });
      await qc.invalidateQueries({ queryKey: ["brands"] });
      setNewOpen(false);
      setCloneName("");
      setBrandId(b.id);
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : String(e));
    }
  }

  const rules: { k: keyof TemperatureRules; unit: string; label: string }[] = [
    { k: "fireWindowHours", unit: "h", label: t("fireWindowHours") },
    { k: "fireMinDeposits7d", unit: "#", label: t("fireMinDeposits7d") },
    { k: "hotMaxDays", unit: "d", label: t("hotMaxDays") },
    { k: "warmMaxDays", unit: "d", label: t("warmMaxDays") },
    { k: "coldMaxDays", unit: "d", label: t("coldMaxDays") },
  ];
  const r = s.temperatureRules;

  return (
    <div className="space-y-5">
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        actions={
          <>
            <button className="btn-ghost" onClick={() => { setCreateError(null); setNewOpen(true); }} disabled={!can("brands.manage")}>
              <Plus size={15} /> {t("newBrand")}
            </button>
            <button className="btn-ghost" onClick={() => setCloneOpen(true)} disabled={!can("brands.manage")}>
              <Copy size={15} /> {t("clone")}
            </button>
            <button className="btn-ghost" onClick={() => { setTemplateName(""); setTemplateCurrency(String(brand!.settings.currency ?? "USD")); setTemplateCountry(String(brand!.settings.countries?.[0] ?? "BR")); setTemplateOpen(true); }} disabled={!can("brands.manage")}>
              <Copy size={15} /> {t("houseSetup.newFrom")}
            </button>
            <button className="btn-primary" onClick={save} disabled={!editable || ruleErrors.length > 0}>
              <Save size={15} /> {saved ?? tc("save")}
            </button>
          </>
        }
      />
      <BrandTabs />
      <HouseSetupPanel brandId={brand.id} />
      {error && <p className="rounded-xl border border-down/40 bg-down/10 px-3 py-2 text-sm text-down">{error}</p>}

      <div className="grid gap-5 xl:grid-cols-2">
        {/* regras de temperatura */}
        <div className="card p-5 xl:row-span-2" data-tour="temperature-rules">
          <h2 className="flex items-center gap-2 font-display text-2xl leading-none">
            <Thermometer size={18} className="text-accent" /> {t("temperatureRules")}
          </h2>
          <p className="mb-4 mt-1 text-xs text-muted">{t("rulesDesc")}</p>
          <div className="space-y-3">
            {rules.map((x) => (
              <div key={x.k} className="flex items-center gap-3">
                <label className="flex-1 text-sm">{x.label}</label>
                <input
                  type="number"
                  min={1}
                  className="input w-24 text-right"
                  value={s.temperatureRules[x.k]}
                  disabled={!editable}
                  onChange={(e) => setRule(x.k, Number(e.target.value))}
                />
                <span className="w-4 text-xs text-muted">{x.unit === "#" ? "" : x.unit}</span>
              </div>
            ))}
          </div>
          {ruleErrors.length > 0 && <p className="mt-3 rounded-xl bg-down/10 px-3 py-2 text-xs text-down">{t("rulesInvalid")}</p>}
          <div className="mt-5 space-y-1.5">
            <div className="text-[10px] uppercase tracking-wide text-muted">{t("preview")}</div>
            {[
              ["novo", t("pv.novo")],
              ["pegando_fogo", t("pv.fire", { h: r.fireWindowHours, n: r.fireMinDeposits7d })],
              ["quente", t("pv.hot", { d: r.hotMaxDays })],
              ["morno", t("pv.warm", { a: r.hotMaxDays + 1, b: r.warmMaxDays })],
              ["frio", t("pv.cold", { a: r.warmMaxDays + 1, b: r.coldMaxDays })],
              ["congelado", t("pv.frozen", { d: r.coldMaxDays })],
            ].map(([k, txt]) => (
              <div key={k} className="flex items-center gap-2 rounded-xl bg-panel2 px-3 py-2 text-xs">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: TEMPERATURE_COLORS[k as keyof typeof TEMPERATURE_COLORS] }} />
                <b className="w-32 shrink-0">
                  {TEMPERATURE_ICONS[k as keyof typeof TEMPERATURE_ICONS]} {tt(k as never)}
                </b>
                <span className="text-muted">{txt}</span>
              </div>
            ))}
          </div>
        </div>

        {/* geral */}
        <div className="card p-5">
          <h2 className="flex items-center gap-2 font-display text-2xl leading-none">
            <Globe2 size={18} className="text-accent" /> {t("general")}
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="label">{t("name")}</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} disabled={!editable} />
            </div>
            <div>
              <label className="label">{t("currency")}</label>
              <input className="input uppercase" list="currencies" value={s.currency} onChange={(e) => setS({ ...s, currency: e.target.value.toUpperCase() })} disabled={!editable} />
              <datalist id="currencies">
                {CURRENCIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="label">{t("timezone")}</label>
              <input className="input" list="timezones" value={s.timezone} onChange={(e) => setS({ ...s, timezone: e.target.value })} disabled={!editable} />
              <datalist id="timezones">
                {timezones.map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="label">{t("defaultLocale")}</label>
              <select className="input" value={s.defaultLocale} onChange={(e) => setS({ ...s, defaultLocale: e.target.value as Locale })} disabled={!editable}>
                {LOCALE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">{t("countries")}</label>
              <input
                className="input uppercase"
                value={s.countries.join(", ")}
                placeholder="BR, PH, MX"
                onChange={(e) => setS({ ...s, countries: e.target.value.toUpperCase().split(/[\s,]+/).filter(Boolean) })}
                disabled={!editable}
              />
            </div>
            <div>
              <label className="label">{t("operationCountry")}</label>
              <select className="input" value={s.operationCountry ?? ""} onChange={(e) => setS({ ...s, operationCountry: e.target.value || null })} disabled={!editable}>
                <option value="">{t("operationCountryUnset")}</option>
                {operationCountries.map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
              </select>
              <p className="mt-1 text-[11px] text-muted">{t("operationCountryDesc")}</p>
            </div>
            <div className="sm:col-span-2">
              <label className="label">{t("license")}</label>
              <input className="input" value={s.licenseInfo ?? ""} placeholder={t("licensePlaceholder")} onChange={(e) => setS({ ...s, licenseInfo: e.target.value })} disabled={!editable} />
              <p className="mt-1 text-[11px] text-muted">{t("countriesDesc")}</p>
            </div>
          </div>
        </div>

        {/* white-label e metricas chinesas */}
        <div className="card p-5">
          <h2 className="flex items-center gap-2 font-display text-2xl leading-none">
            <Palette size={18} className="text-accent" /> {t("whiteLabel")}
          </h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">{t("displayName")}</label>
              <input className="input" value={s.whiteLabel.displayName} onChange={(e) => setS({ ...s, whiteLabel: { ...s.whiteLabel, displayName: e.target.value } })} disabled={!editable} />
            </div>
            <div>
              <label className="label">{t("logoUrl")}</label>
              <input className="input" value={s.whiteLabel.logoUrl ?? ""} placeholder="https://…/logo.png" onChange={(e) => setS({ ...s, whiteLabel: { ...s.whiteLabel, logoUrl: e.target.value } })} disabled={!editable} />
            </div>
            {(["primaryColor", "accentColor"] as const).map((k) => (
              <div key={k}>
                <label className="label">{t(k)}</label>
                <div className="flex items-center gap-2">
                  <input type="color" className="h-9 w-12 cursor-pointer rounded-lg border border-line bg-transparent" value={s.whiteLabel[k]} onChange={(e) => setS({ ...s, whiteLabel: { ...s.whiteLabel, [k]: e.target.value } })} disabled={!editable} />
                  <input className="input font-mono text-xs" value={s.whiteLabel[k]} onChange={(e) => setS({ ...s, whiteLabel: { ...s.whiteLabel, [k]: e.target.value } })} disabled={!editable} />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-5 rounded-2xl border border-line bg-panel2 p-4">
            <div className="flex items-start gap-3">
              <Languages size={18} className="mt-0.5 text-accent" />
              <div className="flex-1">
                <Toggle checked={s.chineseMetricsMode} onChange={(v) => setS({ ...s, chineseMetricsMode: v })} label={<b>{t("chineseMetrics")}</b>} />
                <p className="mt-2 text-xs text-muted">{t("chineseMetricsDesc")}</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <Modal open={cloneOpen} onClose={() => setCloneOpen(false)} title={t("clone")}>
        <p className="mb-3 text-sm text-muted">{t("cloneDesc", { brand: brand.name })}</p>
        <label className="label">{t("cloneName")}</label>
        <input className="input" value={cloneName} onChange={(e) => setCloneName(e.target.value)} placeholder={`${brand.name} 2`} />
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setCloneOpen(false)}>
            {tc("cancel")}
          </button>
          <button className="btn-primary" onClick={clone}>
            <Copy size={14} /> {t("cloneSubmit")}
          </button>
        </div>
      </Modal>
      <Modal open={templateOpen} onClose={() => setTemplateOpen(false)} title={t("houseSetup.newFrom")}>
        <p className="mb-3 text-sm text-muted">{t("houseSetup.cloneDesc")}</p>
        <label className="label">{t("name")}</label><input className="input" value={templateName} onChange={e=>setTemplateName(e.target.value)} />
        <div className="mt-3 grid grid-cols-2 gap-3"><div><label className="label">{t("currency")}</label><input className="input" value={templateCurrency} onChange={e=>setTemplateCurrency(e.target.value)} /></div><div><label className="label">{t("houseSetup.country")}</label><input className="input" value={templateCountry} onChange={e=>setTemplateCountry(e.target.value)} maxLength={2} /></div></div>
        <label className="label mt-3">{t("houseSetup.domain")}</label><input className="input" value={templateDomain} onChange={e=>setTemplateDomain(e.target.value)} placeholder="casa.example" />
        <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={()=>setTemplateOpen(false)}>{tc("cancel")}</button><button className="btn-primary" onClick={cloneTemplate} disabled={!templateName.trim()}><Copy size={14}/>{t("houseSetup.createClone")}</button></div>
      </Modal>
      <Modal open={newOpen} onClose={() => setNewOpen(false)} title={t("newBrand")}>
        <label className="label">{t("name")}</label>
        <input className="input" value={cloneName} onChange={(e) => setCloneName(e.target.value)} placeholder={t("newBrandDefault")} />
        {createError && <p className="mt-3 rounded-xl border border-down/40 bg-down/10 px-3 py-2 text-sm text-down" role="alert">{createError}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setNewOpen(false)}>
            {tc("cancel")}
          </button>
          <button className="btn-primary" onClick={createNew}>
            <Plus size={14} /> {tc("create")}
          </button>
        </div>
      </Modal>
    </div>
  );
}

function HouseSetupPanel({brandId}:{brandId:string}) {
  const t=useTranslations("settings.houseSetup");
  const [url,setUrl]=useState(""); const [invite,setInvite]=useState<{expiresAt:string;completed:boolean;active:boolean}|null>(null); const [inviteLocale,setInviteLocale]=useState<Locale>("zh-CN"); const [name,setName]=useState(""); const [provider,setProvider]=useState(""); const [currency,setCurrency]=useState("USD"); const [settlement,setSettlement]=useState("0"); const [methods,setMethods]=useState("{}"); const [accounts,setAccounts]=useState<Array<{id:string;name:string;provider:string;currency:string;methods:Record<string,number>;settlement_days:number}>>([]); const [error,setError]=useState("");
  const refresh=useCallback(async()=>{try{setAccounts(await req("GET",`/brands/${brandId}/payment-accounts`));}catch(e){setError(e instanceof Error?e.message:String(e));}},[brandId]);
  const refreshInvite=useCallback(async()=>{try{setInvite(await req("GET",`/brands/${brandId}/platform-invites/latest`));}catch(e){setError(e instanceof Error?e.message:String(e));}},[brandId]);
  useEffect(()=>{void refresh();void refreshInvite();},[refresh,refreshInvite]);
  useEffect(()=>{if(!url)return;const id=setInterval(()=>void refreshInvite(),15000);return()=>clearInterval(id);},[url,refreshInvite]);
  async function createInvite(){setError("");try{const x=await req<{url:string;expiresAt:string}>("POST",`/brands/${brandId}/platform-invites`,{locale:inviteLocale});setUrl(x.url);await refreshInvite();}catch(e){setError(e instanceof Error?e.message:String(e));}}
  async function createAccount(){setError("");try{await req("POST","/payment-accounts",{brandId,name,provider,currency:currency.toUpperCase(),settlementDays:Number(settlement),methods:JSON.parse(methods)});setName("");setProvider("");await refresh();}catch(e){setError(e instanceof Error?e.message:String(e));}}
  return <section className="card my-5 space-y-4 p-5"><div><h2 className="font-display text-xl">{t("title")}</h2><p className="mt-1 text-sm text-muted">{t("description")}</p></div>
    <div className="flex flex-wrap items-center gap-2"><label className="text-xs"><span className="sr-only">{t("inviteLanguage")}</span><select className="input w-auto" value={inviteLocale} onChange={e=>setInviteLocale(e.target.value as Locale)}><option value="zh-CN">中文</option><option value="en">English</option><option value="pt-BR">Português</option><option value="es">Español</option></select></label><button className="btn-primary" onClick={createInvite}>{t("invite")}</button>{url&&<><input className="input min-w-64 flex-1" readOnly value={url}/><button className="btn-ghost" onClick={()=>void navigator.clipboard.writeText(url)}>{t("copy")}</button></>}{invite&&<span className="text-xs text-muted">{invite.completed?t("inviteCompleted"):invite.active?t("invitePending"):t("inviteExpired")}</span>}</div>
    <div className="grid gap-2 md:grid-cols-2"><input className="input" aria-label={t("accountName")} placeholder={t("accountName")} value={name} onChange={e=>setName(e.target.value)}/><input className="input" aria-label={t("provider")} placeholder={t("provider")} value={provider} onChange={e=>setProvider(e.target.value)}/><input className="input" aria-label={t("currency")} placeholder={t("currency")} value={currency} onChange={e=>setCurrency(e.target.value)}/><input className="input" type="number" min="0" max="365" aria-label={t("settlement")} placeholder={t("settlement")} value={settlement} onChange={e=>setSettlement(e.target.value)}/></div>
    <label className="block"><span className="label">{t("fees")}</span><textarea className="input min-h-16 font-mono text-xs" value={methods} onChange={e=>setMethods(e.target.value)}/></label><button className="btn-ghost" onClick={createAccount} disabled={!name.trim()||!provider.trim()}>{t("saveAccount")}</button>
    <div className="space-y-2">{accounts.map(a=><div key={a.id} className="rounded-lg border border-line p-3 text-sm">{a.name} · {a.provider} · {a.currency} · {t("settlementDays",{days:a.settlement_days})}<p className="text-xs text-muted">{JSON.stringify(a.methods)}</p></div>)}</div>
    {error&&<p className="text-sm text-down">{error}</p>}
  </section>;
}

/** Configuracoes: aba da casa (regras, moeda, white-label), Seguranca (2FA) e Licenca (plano, casas, modulos, arquivo de licenca). */
const TABS = ["brand", "pixel", "costs", "security", "license"] as const;
type Tab = (typeof TABS)[number];
const HELP_BY_TAB: Record<Tab, string> = { brand: "temperature-board", pixel: "meta-pixel", costs: "real-profit", security: "users-security", license: "license-updates" };
export default function SettingsPage() {
  const t = useTranslations("settings");
  const tai = useTranslations("ai.settings");
  const tpk = useTranslations("pocket");
  const [tab, setTab] = useState<Tab>("brand");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("tab");
    if (q === "license" || q === "security" || q === "pixel" || q === "costs") setTab(q);
  }, []);
  function choose(next: Tab) {
    setTab(next);
    const url = new URL(window.location.href);
    if (next !== "brand") url.searchParams.set("tab", next);
    else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url.toString());
  }
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <div className="inline-flex rounded-xl border border-line bg-panel p-0.5" role="tablist">
        {TABS.map((k) => (
          <button key={k} role="tab" data-tour={`settings-tab-${k}`} aria-selected={tab === k} onClick={() => choose(k)} className={cn("rounded-lg px-4 py-1.5 text-sm", tab === k ? "bg-white text-black" : "text-muted hover:text-white")}>
            {t(`tabs.${k}`)}
          </button>
        ))}
        <Link href="/settings/ai" data-tour="settings-tab-ai" className="rounded-lg px-4 py-1.5 text-sm text-muted hover:text-white">
          {tai("tab")}
        </Link>
        <Link href="/settings/pocket" data-tour="settings-tab-pocket" className="rounded-lg px-4 py-1.5 text-sm text-muted hover:text-white">
          {tpk("tab")}
        </Link>
      </div>
      <HelpButton tutorial={HELP_BY_TAB[tab]} />
      </div>
      {tab === "brand" ? <BrandSettingsPanel /> : tab === "pixel" ? <PixelPanel /> : tab === "costs" ? <CostsPanel /> : tab === "security" ? <SecurityPanel /> : <LicensePanel />}
    </div>
  );
}
