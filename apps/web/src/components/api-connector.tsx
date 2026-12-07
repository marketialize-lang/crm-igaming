"use client";
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { EVENT_TYPES } from "@crm/shared/browser";
import { apiConnections, type Profile, type Route, type Preview, type Input } from "@/lib/data/api-connections";
import { ApiRequestError } from "@/lib/data/types";
import { useApp } from "./providers";
import { Cable, FileUp, Play, Plus, RefreshCw, Download, Pause, Trash2 } from "lucide-react";

const route = ():Route=>({name:"API",path:"/",type:"cadastro",rowsPath:"",rules:[],constants:{},dateFormat:"iso",pageMode:"number",pageSize:100});
const initial = ():Profile=>({version:1,name:"API",baseUrl:"",auth:"bearer",authHeader:"X-API-Key",routes:[route()]});
const targets=["event_id","player_id","occurred_at","name","phone","email","country","currency","amount","transaction_id","method","gateway","ref_id","type","bet_id","stake","payout","category","bonus_grant_id","bonus_id","bonus_type","date","bets_count","bonus_stake","valid_stake","converted_amount","active","until","status","reason","ticket_id","channel","balance"];
const transforms=["","to_string","cents_to_decimal","unix_to_iso","unix_ms_to_iso","lowercase","uppercase","status_map"];
function download(profile:Profile){const url=URL.createObjectURL(new Blob([JSON.stringify(profile,null,2)],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="caiyuan-api.json";a.click();URL.revokeObjectURL(url);}

export function ApiConnector({brandId}:{brandId:string}){
 const t=useTranslations("integrations.apiConnector");
 const {user,brands,locale,license}=useApp();
 const eligible=user.role==="owner"||user.role==="admin";
 const qc=useQueryClient();
 const [p,setP]=useState<Profile>(initial),[credential,setCredential]=useState("");
 const [preset,setPreset]=useState("last30"),[from,setFrom]=useState(""),[to,setTo]=useState(""),[continuous,setContinuous]=useState(true),[auto,setAuto]=useState(false);
 const [preview,setPreview]=useState<Preview|null>(null),[tested,setTested]=useState(""),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [previewInput,setPreviewInput]=useState<Input|null>(null);
 const [period,setPeriod]=useState<{startAt:string;endAt:string|null;timezone:string}|null>(null);
 const [fields,setFields]=useState<Record<number,string[]>>({});
 const query=useQuery({queryKey:["api-connections",brandId],queryFn:()=>apiConnections.list(brandId),enabled:eligible&&!license?.hosted,refetchInterval:5000,retry:false});
 const timezone=brands.find(b=>b.id===brandId)?.settings.timezone??"UTC";
 const format=(value:string|null|undefined)=>value?new Intl.DateTimeFormat(locale,{timeZone:timezone,dateStyle:"medium",timeStyle:"medium"}).format(new Date(value)):"—";
 const signature=()=>JSON.stringify({p,credential,preset,from,to,continuous,auto});
 function edit(v:Profile){setP(v);setTested("");setPreviewInput(null);setConfirmed(false);}
 function editRoute(i:number,patch:Partial<Route>){edit({...p,routes:p.routes.map((r,j)=>j===i?{...r,...patch}:r)});}
 async function action(fn:()=>Promise<void>){setBusy(true);setError("");try{await fn();await qc.invalidateQueries({queryKey:["api-connections",brandId]});}catch(e){setError(e instanceof ApiRequestError&&t.has(`errors.${e.code}`)?t(`errors.${e.code}`):t("errors.general"));}finally{setBusy(false);}}
 async function getInput():Promise<Input>{const period=await apiConnections.period(brandId,{preset,...(preset==="custom"?{from,to}:{})});setPeriod(period);return {profile:p,credential:credential||undefined,startAt:period.startAt,endAt:period.endAt,intervalSeconds:60,followLive:continuous,enableAutomations:auto};}
 async function inspect(){await action(async()=>{const input=await getInput();const result=await apiConnections.preview(brandId,input);setPreviewInput(input);setPreview(result);setFields(Object.fromEntries(result.results.map(r=>[r.route,r.fields])));const next={...p,routes:p.routes.map((r,i)=>r.rules.length?r:{...r,rules:result.results[i]?.rules??[]})};setP(next);setConfirmed(false);setTested(JSON.stringify({p:next,credential,preset,from,to,continuous,auto}));});}
 async function connect(){await action(async()=>{if(tested!==signature()||!confirmed||!previewInput)throw new Error("preview");const created=await apiConnections.create(brandId,previewInput);setCredential("");setTested("");setPreviewInput(null);await apiConnections.toggle(brandId,created.id,true);await apiConnections.run(brandId,created.id);});}
 const ready=preview&&preview.results.every(r=>!r.error&&r.tested.every(x=>x.valid))&&tested===signature()&&confirmed;
 if(!eligible)return null;
 return <section className="card space-y-5 p-5" data-tour="api-connector">
  <div><h2 className="flex items-center gap-2 font-display text-2xl"><Cable size={20} className="text-accent"/>{t("title")}</h2><p className="mt-2 text-sm text-muted">{t("intro")}</p></div>
  {license?.hosted?<p role="alert" className="text-amber-200">{t("errors.api_requires_own_installation")}</p>:<>
  {(license?.plan==="demo"||license?.readOnly)&&<p role="status" className="text-sm text-amber-200">{t("licenseNeeded")} <Link className="underline" href="/settings?tab=license">{t("licenseLink")}</Link></p>}
  <fieldset disabled={busy} className="space-y-4"><legend className="mb-3 font-medium">{t("step1")}</legend>
   <div className="flex flex-wrap items-center gap-3"><label className="btn-ghost cursor-pointer"><FileUp size={15}/>{t("upload")}<input className="sr-only" type="file" accept=".json,application/json" onChange={e=>{const f=e.target.files?.[0];if(!f)return;void action(async()=>{if(f.size>500000)throw new Error("size");edit(await apiConnections.profile(brandId,JSON.parse(await f.text())));setPreview(null);setFields({});});e.target.value="";}}/></label><p className="text-xs text-muted">{t("fileHint")}</p></div>
   <div className="grid gap-3 md:grid-cols-2"><label className="label">{t("name")}<input className="input mt-1" value={p.name} onChange={e=>edit({...p,name:e.target.value})}/></label><label className="label">{t("baseUrl")}<input className="input mt-1" type="url" placeholder="https://api.example.com/v1" value={p.baseUrl} onChange={e=>edit({...p,baseUrl:e.target.value})}/></label>
   <label className="label">{t("auth")}<select className="input mt-1" value={p.auth} onChange={e=>edit({...p,auth:e.target.value as Profile["auth"]})}><option value="bearer">Bearer token</option><option value="header">API key</option><option value="none">{t("noAuth")}</option></select></label>
   {p.auth!=="none"&&<label className="label">{t("credential")}<input className="input mt-1" type="password" autoComplete="new-password" value={credential} onChange={e=>{setCredential(e.target.value);setPreviewInput(null);setTested("");setConfirmed(false);}}/></label>}
   {p.auth==="header"&&<label className="label">{t("authHeader")}<input className="input mt-1" value={p.authHeader} onChange={e=>edit({...p,authHeader:e.target.value})}/></label>}</div>
  </fieldset>
  <fieldset disabled={busy} className="space-y-4"><legend className="mb-3 font-medium">{t("step2")}</legend><p className="text-xs text-muted">{t("routeHint")}</p>
   {p.routes.map((r,i)=><div key={i} className="space-y-3 rounded-xl border border-line p-3">
    <div className="grid gap-3 md:grid-cols-3"><label className="label">{t("routeName")}<input className="input mt-1" value={r.name} onChange={e=>editRoute(i,{name:e.target.value})}/></label><label className="label">{t("path")}<input className="input mt-1" value={r.path} onChange={e=>editRoute(i,{path:e.target.value})}/></label><label className="label">{t("eventType")}<select className="input mt-1" value={r.type} onChange={e=>editRoute(i,{type:e.target.value,rules:[]})}>{EVENT_TYPES.map(v=><option key={v} value={v}>{v}</option>)}</select></label></div>
    <details><summary className="cursor-pointer text-sm">{t("advanced")}</summary><div className="mt-3 grid gap-3 md:grid-cols-2">
     {(["rowsPath","sinceParam","untilParam","pageParam","pageSizeParam","cursorPath"] as const).map(key=><label key={key} className="label">{t(key)}<input className="input mt-1" value={r[key]??""} onChange={e=>editRoute(i,{[key]:e.target.value||undefined})}/></label>)}
     <label className="label">{t("dateFormat")}<select className="input mt-1" value={r.dateFormat} onChange={e=>editRoute(i,{dateFormat:e.target.value as Route["dateFormat"]})}><option value="iso">ISO 8601</option><option value="unix_seconds">{t("dateFormats.unix_seconds")}</option><option value="unix_milliseconds">{t("dateFormats.unix_milliseconds")}</option></select></label>
     <label className="label">{t("pageMode")}<select className="input mt-1" value={r.pageMode} onChange={e=>editRoute(i,{pageMode:e.target.value as Route["pageMode"]})}><option value="number">{t("pageModes.number")}</option><option value="offset">{t("pageModes.offset")}</option><option value="cursor">{t("pageModes.cursor")}</option></select></label>
     <label className="label">{t("pageSize")}<input className="input mt-1" type="number" min={1} max={500} value={r.pageSize} onChange={e=>editRoute(i,{pageSize:Number(e.target.value)})}/></label>
     <label className="label md:col-span-2">{t("constants")}<textarea className="input mt-1 font-mono text-xs" defaultValue={JSON.stringify(r.constants)} onBlur={e=>{try{editRoute(i,{constants:JSON.parse(e.target.value)});}catch{setError(t("errors.api_profile_invalid"));}}}/></label>
    </div></details>
    {r.rules.length>0&&<div className="space-y-2"><p className="text-xs text-muted">{t("mappingHint")}</p>{r.rules.map((rule,j)=><div key={j} className="grid gap-2 md:grid-cols-4"><label className="sr-only" htmlFor={`api-from-${i}-${j}`}>{t("source")}</label><input id={`api-from-${i}-${j}`} className="input text-xs" list={`fields-${i}`} value={rule.from} onChange={e=>editRoute(i,{rules:r.rules.map((x,k)=>k===j?{...x,from:e.target.value}:x)})}/><label className="sr-only" htmlFor={`api-to-${i}-${j}`}>{t("destination")}</label><select id={`api-to-${i}-${j}`} className="input text-xs" value={rule.to} onChange={e=>editRoute(i,{rules:r.rules.map((x,k)=>k===j?{...x,to:e.target.value}:x)})}>{targets.map(v=><option key={v}>{v}</option>)}</select><label className="sr-only" htmlFor={`api-transform-${i}-${j}`}>{t("transform")}</label><select id={`api-transform-${i}-${j}`} className="input text-xs" value={rule.transform??""} onChange={e=>editRoute(i,{rules:r.rules.map((x,k)=>k===j?{...x,transform:e.target.value||undefined}:x)})}>{transforms.map(v=><option key={v} value={v}>{v||t("unchanged")}</option>)}</select><button className="btn-ghost text-xs" onClick={()=>editRoute(i,{rules:r.rules.filter((_,k)=>k!==j)})}>{t("removeField")}</button>{rule.transform==="status_map"&&<label className="label md:col-span-4">{t("statusMap")}<input className="input mt-1 font-mono text-xs" defaultValue={JSON.stringify(rule.map??{})} onBlur={e=>{try{const map=JSON.parse(e.target.value);editRoute(i,{rules:r.rules.map((x,k)=>k===j?{...x,map}:x)});}catch{setError(t("errors.api_profile_invalid"));}}}/></label>}</div>)}</div>}
    <datalist id={`fields-${i}`}>{(fields[i]??[]).map(f=><option key={f} value={f}/>)}</datalist>
    <div className="flex flex-wrap gap-2"><button className="btn-ghost text-xs" onClick={()=>editRoute(i,{rules:[...r.rules,{from:"",to:"player_id"}]})}>{t("addField")}</button>{p.routes.length>1&&<button className="btn-ghost text-xs" onClick={()=>edit({...p,routes:p.routes.filter((_,j)=>j!==i)})}>{t("removeRoute")}</button>}</div>
   </div>)}<button className="btn-ghost" disabled={p.routes.length>=23} onClick={()=>edit({...p,routes:[...p.routes,route()]})}><Plus size={14}/>{t("addRoute")}</button>
  </fieldset>
  <fieldset disabled={busy} className="space-y-3"><legend className="mb-3 font-medium">{t("step3")}</legend>
   <label className="label">{t("period")}<select className="input mt-1" value={preset} onChange={e=>{setPreset(e.target.value);setConfirmed(false);}}>{["now","today","week","month","last30","custom"].map(v=><option key={v} value={v}>{t(`periods.${v}`)}</option>)}</select></label>
   {preset==="custom"&&<div className="grid gap-3 md:grid-cols-2"><label className="label">{t("from")}<input className="input mt-1" type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label className="label">{t("to")}<input className="input mt-1" type="date" value={to} min={from} onChange={e=>setTo(e.target.value)}/></label></div>}
   <p className="text-xs text-muted">{t("timezone",{timezone})}</p>
   {preset!=="now"&&<label className="flex gap-2 text-sm"><input type="checkbox" checked={continuous} onChange={e=>setContinuous(e.target.checked)}/>{t("continuous")}</label>}
   <label className="flex gap-2 text-sm"><input type="checkbox" checked={auto} onChange={e=>{setAuto(e.target.checked);setConfirmed(false);}}/>{t("automations")}</label><p className="text-xs text-muted">{t("automationsHint")}</p>
   <button className="btn-primary" disabled={!p.baseUrl||preset==="custom"&&(!from||!to)} onClick={()=>void inspect()}><Play size={14}/>{busy?t("working"):t("preview")}</button>
  </fieldset>
  {preview&&<div className="space-y-3 rounded-xl border border-line p-4" aria-live="polite"><p className="text-sm">{t("window",{from:format(preview.from),to:format(preview.to)})}</p>
   {preview.results.map((r,i)=><div key={i} className="text-sm"><strong>{p.routes[i]?.name}</strong> · {r.error?t.has(`errors.${r.error}`)?t(`errors.${r.error}`):t("errors.general"):t("previewResult",{rows:r.rows,valid:r.tested.filter(x=>x.valid).length,checked:r.tested.length})}
    {!r.dateFilteredByApi&&<p className="text-xs text-amber-200">{t("dateCoverageHint")}</p>}
    {r.rows===0&&!r.error&&<p className="text-xs text-muted">{t("emptySource")}</p>}
    {r.tested.some(x=>!x.valid)&&<p className="text-xs text-amber-200">{t("missingFields",{fields:[...new Set(r.tested.flatMap(x=>x.fields))].join(", ")})}</p>}</div>)}
   <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{t("confirm")}</label>
   <button className="btn-primary" disabled={!ready||busy} onClick={()=>void connect()}><Cable size={14}/>{t("connect")}</button>
   {period&&<p className="text-xs text-muted">{t("pollHint")}</p>}
  </div>}
  {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
  {query.error&&<p role="alert" className="text-sm text-amber-200">{query.error instanceof ApiRequestError&&t.has(`errors.${query.error.code}`)?t(`errors.${query.error.code}`):t("errors.general")}</p>}
  <div className="space-y-3"><h3 className="font-medium">{t("connections")}</h3>{query.data?.length===0&&<p className="text-sm text-muted">{t("none")}</p>}
   {query.data?.map(c=><article key={c.id} className="space-y-3 rounded-xl border border-line p-4"><div className="flex flex-wrap justify-between gap-2"><strong>{c.name}</strong><span className="text-sm">{c.active?t("active"):t("paused")} · {t.has(`statuses.${c.last_status}`)?t(`statuses.${c.last_status}`):t("statuses.waiting")}</span></div>
    <p className="text-xs text-muted">{t("window",{from:format(c.start_at),to:c.end_at?format(c.end_at):t("ongoing")})} · {c.timezone}</p>
    <p className="text-xs text-muted">{t("lastRun",{date:format(c.last_run_at)})} · {t("syncedUntil",{date:format(c.synced_until)})}</p>
    {c.last_result.from&&<p className="text-xs text-muted">{t("lastWindow",{from:format(c.last_result.from),to:format(c.last_result.to)})}</p>}
    <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-5">{(["fetched","accepted","duplicate","rejected","outsidePeriod"] as const).map(k=><div key={k} className="rounded-lg bg-panel2 p-3"><p className="text-xs text-muted">{t(k)}</p><p className="text-lg tabular-nums">{c.last_result[k]??"—"}</p></div>)}</div>
    <p className="text-xs">{t("processing")}: {c.states.length?c.states.map(s=>`${t.has(`states.${s.status}`)?t(`states.${s.status}`):s.status}: ${s.count}`).join(" · "):t("noEvents")}</p>
    {c.states.map(s=><p key={s.status} className="text-xs text-muted">{t("eventWindow",{from:format(s.first_event),to:format(s.last_event),received:format(s.last_received)})}</p>)}
    {c.last_result.issues?.map((x,i)=><p key={i} className="text-xs text-amber-200">{t("rowIssue",{route:x.route,row:x.row})}</p>)}
    {c.last_status&&t.has(`errors.${c.last_status}`)&&<p role="alert" className="text-sm text-amber-200">{t(`errors.${c.last_status}`)}</p>}
    <div className="flex flex-wrap gap-2"><button className="btn-primary text-xs" disabled={busy} onClick={()=>void action(async()=>{await apiConnections.run(brandId,c.id);})}><RefreshCw size={13}/>{t("run")}</button><button className="btn-ghost text-xs" disabled={busy} onClick={()=>void action(async()=>{await apiConnections.toggle(brandId,c.id,!c.active);})}>{c.active?<Pause size={13}/>:<Play size={13}/>} {c.active?t("pause"):t("resume")}</button><button className="btn-ghost text-xs" disabled={busy} onClick={()=>void action(async()=>{download(await apiConnections.export(brandId,c.id));})}><Download size={13}/>{t("export")}</button><button className="btn-ghost text-xs" disabled={busy} onClick={()=>void action(async()=>{await apiConnections.remove(brandId,c.id);})}><Trash2 size={13}/>{t("remove")}</button></div>
   </article>)}
  </div>
  <p className="text-xs text-muted">{t("privacy")}</p>
  </>}
 </section>;
}
