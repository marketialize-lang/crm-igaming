"use client";
import { useEffect, useState } from "react";
import pt from "../../../../messages/pt-BR.json";
import en from "../../../../messages/en.json";
import zh from "../../../../messages/zh-CN.json";
import es from "../../../../messages/es.json";

type Invite = { brand:string; locale:"pt-BR"|"en"|"zh-CN"|"es"; expiresAt:string; completed:boolean; webhookUrl:string; publicKey:string; secret:string; sample:Record<string,unknown> };
export default function PlatformSetupPage({ params }: { params:Promise<{token:string}> }) {
  const [token,setToken]=useState(""); const [invite,setInvite]=useState<Invite|null>(null); const [sample,setSample]=useState(""); const [result,setResult]=useState<string|null>(null); const [error,setError]=useState(false);
  const words={"pt-BR":pt.platformInvite,en:en.platformInvite,"zh-CN":zh.platformInvite,es:es.platformInvite}[invite?.locale??"zh-CN"];
  const t=(key:keyof typeof pt.platformInvite)=>words[key];
  useEffect(()=>{ void params.then(p=>setToken(p.token)); },[params]);
  useEffect(()=>{ if(!token)return; void fetch(`/api/v1/public/platform-setup/${encodeURIComponent(token)}`).then(async r=>{if(!r.ok)throw new Error(); const x=await r.json() as Invite;setInvite(x);setSample(JSON.stringify(x.sample,null,2));}).catch(()=>setError(true)); },[token]);
  async function check(){setResult(null);try{const r=await fetch(`/api/v1/public/platform-setup/${encodeURIComponent(token)}/test`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({sample:JSON.parse(sample)})});const x=await r.json();setResult(JSON.stringify(x,null,2));}catch{setResult(t("invalidJson"));}}
  const copy=async(v:string)=>navigator.clipboard.writeText(v);
  if(error)return <main className="mx-auto max-w-2xl p-8"><h1 className="text-2xl font-semibold">{t("expired")}</h1><p>{t("expiredDesc")}</p></main>;
  if(!invite)return <main className="mx-auto max-w-2xl p-8">{t("loading")}</main>;
  return <main className="mx-auto max-w-2xl space-y-5 p-6 md:p-10"><header><p className="text-sm text-muted">{t("title")}</p><h1 className="text-3xl font-semibold">{invite.brand}</h1><p className="mt-2 text-muted">{t("scope")}</p><p className="mt-1 text-sm">{t("expires").replace("{date}",new Date(invite.expiresAt).toLocaleString(invite.locale))}</p></header>
    <section className="card space-y-3 p-5"><h2 className="text-xl font-semibold">{t("endpoint")}</h2><Code value={invite.webhookUrl} copy={copy} label={t("copy")}/><h3>{t("publicKey")}</h3><Code value={invite.publicKey} copy={copy} label={t("copy")}/><h3>{t("secret")}</h3><Code value={invite.secret} copy={copy} label={t("copy")}/><p className="text-sm text-muted">{t("secretHelp")}</p><p className="text-sm text-muted">{t("signing")}</p></section>
    <section className="card space-y-3 p-5"><h2 className="text-xl font-semibold">{t("testTitle")}</h2><p className="text-sm text-muted">{t("testHelp")}</p><textarea className="input min-h-48 font-mono text-xs" value={sample} onChange={e=>setSample(e.target.value)}/><button className="btn-primary" onClick={check}>{t("testButton")}</button>{result&&<pre className="overflow-auto rounded-lg bg-panel2 p-3 text-xs">{result}</pre>}</section>
  </main>;
}
function Code({value,copy,label}:{value:string;copy:(v:string)=>void;label:string}){return <div className="flex gap-2"><code className="min-w-0 flex-1 break-all rounded bg-panel2 p-2 text-xs">{value}</code><button className="btn-ghost" onClick={()=>copy(value)}>{label}</button></div>}
