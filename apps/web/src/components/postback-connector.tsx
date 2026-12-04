"use client";
import { useCallback,useEffect,useState } from "react";
import { useTranslations } from "next-intl";
import { CopyButton } from "@/components/ui";
import { req } from "@/lib/data/http";

type PostbackConfig={configured:boolean;urls:Array<{event:string;url:string}>;signatureRequired:boolean;allowedIps:string[];mappings:Record<string,Record<string,string>>;signingSecret?:string};
export function PostbackConnector({brandId}:{brandId:string}){
  const t=useTranslations("integrations.postback");
  const [data,setData]=useState<PostbackConfig|null>(null); const [mapping,setMapping]=useState("{}"); const [ips,setIps]=useState(""); const [signed,setSigned]=useState(false); const [secret,setSecret]=useState(""); const [error,setError]=useState(""); const [saved,setSaved]=useState(false);
  const load=useCallback(async()=>{try{const d=await req<PostbackConfig>("GET",`/brands/${brandId}/postback`);setData(d);setMapping(JSON.stringify(d.mappings,null,2));setIps(d.allowedIps.join(", "));setSigned(d.signatureRequired);}catch(e){setError(e instanceof Error?e.message:String(e));}},[brandId]);
  useEffect(()=>{void load();},[load]);
  async function save(){setError("");setSaved(false);try{const d=await req<PostbackConfig>("POST",`/brands/${brandId}/postback`,{mappings:JSON.parse(mapping),allowedIps:ips.split(",").map(x=>x.trim()).filter(Boolean),signatureRequired:signed});setData(d);setMapping(JSON.stringify(d.mappings,null,2));setSecret(d.signingSecret??"");setSaved(true);}catch(e){setError(e instanceof Error?e.message:String(e));}}
  return <section className="card space-y-4 p-5" data-tour="postback-setup"><div><h2 className="font-display text-2xl">{t("title")}</h2><p className="mt-1 text-sm text-muted">{t("description")}</p></div>
    <label className="block"><span className="label">{t("mapping")}</span><textarea className="input min-h-48 font-mono text-xs" value={mapping} onChange={e=>setMapping(e.target.value)}/></label>
    <div className="grid gap-3 sm:grid-cols-2"><label className="block"><span className="label">{t("ips")}</span><input className="input" value={ips} onChange={e=>setIps(e.target.value)} placeholder="203.0.113.10, 2001:db8::1"/></label><label className="flex items-center gap-2 pt-5 text-sm"><input type="checkbox" checked={signed} onChange={e=>setSigned(e.target.checked)}/>{t("signing")}</label></div>
    <button className="btn-primary" onClick={save}>{t("save")}</button>{saved&&<p className="text-sm text-up">{t("saved")}</p>}{error&&<p role="alert" className="text-sm text-down">{t("error")}</p>}
    {secret&&<div className="rounded-xl border border-amber-400/40 p-3"><p className="text-sm font-medium">{t("secretOnce")}</p><code className="block break-all text-xs">{secret}</code><CopyButton text={secret} label={t("copy")}/></div>}
    {data?.configured&&<div className="space-y-2"><h3 className="text-sm font-medium">{t("urls")}</h3>{data.urls.map(x=><div key={x.event} className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-2"><span className="w-24 text-xs">{t(`events.${x.event}`)}</span><code className="min-w-0 flex-1 break-all text-xs">{x.url}</code><CopyButton text={x.url} label={t("copy")}/></div>)}</div>}
    <p className="text-xs text-muted">{t("pipeline")}</p>
  </section>;
}
