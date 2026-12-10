"use client";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Coins, Gift, Plus, ShieldCheck, Trophy } from "lucide-react";
import { useApp } from "@/components/providers";
import { PageTitle } from "@/components/ui";
import { Field, QueryError, ReadOnlyNote, Stat, useBrandFilter } from "@/components/p2";
import { req } from "@/lib/data/http";
import { money, num, percent } from "@/lib/format";

const locales=["pt-BR","en","zh-CN","es"] as const;
type Kind="challenge"|"levels"|"coins"|"shop"|"tournament"|"roulette";
type Mechanic={id:string;brandId:string;kind:Kind;title:Record<string,string>;config:Record<string,unknown>;startsAt:string;endsAt:string|null;totalBudget:string;playerBudget:string;controlPct:number;active:boolean;depositRewardEnabled:boolean;participants:number;controls:number;treated:number;spent:string;blocked:number};
type Ledger={id:string;playerId:string;unit:"coin"|"point";amount:string;reason:"challenge"|"coins"|"level"|"tournament"|"roulette"|"purchase"|"gift"|"expiry"|"adjustment";expiresAt:string|null;createdAt:string};
const kinds:Kind[]=["challenge","levels","coins","shop","tournament","roulette"];
const examples:Record<Kind,string>={
  challenge:'{"task":"consecutive_logins","target":5,"rewardCoins":20,"dailyParticipationMinutes":30,"coinExpiryDays":90}',
  levels:'{"levels":[{"threshold":0,"name":"Bronze","benefits":{}},{"threshold":100,"name":"Silver","benefits":{}}],"dailyParticipationMinutes":30}',
  coins:'{"pointsPerEvent":1,"coinExpiryDays":90,"dailyParticipationMinutes":30}',
  shop:'{"items":[{"id":"free-rounds-5","title":{"pt-BR":"5 rodadas","en":"5 rounds","zh-CN":"5 次旋转","es":"5 giros"},"costCoins":50,"stock":100,"perPlayerLimit":1,"reward":{"type":"free_rounds","quantity":5}}]}',
  tournament:'{"metric":"spin","prizes":[{"rank":1,"coins":100},{"rank":2,"coins":50}],"dailyParticipationMinutes":30}',
  roulette:'{"dailyLimit":1,"prizes":[{"id":"small","title":{"pt-BR":"10 moedas","en":"10 coins","zh-CN":"10 枚金币","es":"10 monedas"},"weight":70,"coins":10},{"id":"large","title":{"pt-BR":"50 moedas","en":"50 coins","zh-CN":"50 枚金币","es":"50 monedas"},"weight":30,"coins":50}]}'
};
const dateValue=(v:string|null, locale:string)=>v?new Intl.DateTimeFormat(locale,{dateStyle:"short",timeStyle:"short"}).format(new Date(v)):"—";

export default function GamificationPage(){
  const t=useTranslations("gamification");const {brands,locale,chinese,user,baseCurrency}=useApp();const brandId=useBrandFilter();const activeBrandId=brandId??brands[0]?.id??"";const qc=useQueryClient();
  const [open,setOpen]=useState(false);const [kind,setKind]=useState<Kind>("challenge");
  const q=useQuery({queryKey:["gamification",activeBrandId],queryFn:()=>req<Mechanic[]>("GET",`/gamification?brandId=${encodeURIComponent(activeBrandId)}`),enabled:!!activeBrandId});
  const ledgerQ=useQuery({queryKey:["gamification-history",activeBrandId],queryFn:()=>req<Ledger[]>("GET",`/gamification/history?brandId=${encodeURIComponent(activeBrandId)}`),enabled:!!activeBrandId});
  const create=useMutation({mutationFn:(b:unknown)=>req<Mechanic>("POST","/gamification",b),onSuccess:()=>{qc.invalidateQueries({queryKey:["gamification"]});qc.invalidateQueries({queryKey:["gamification-proof"]});setOpen(false);}});
  const toggle=useMutation({mutationFn:({id,active}:{id:string;active:boolean})=>req("PATCH",`/gamification/${id}`,{active}),onSuccess:()=>qc.invalidateQueries({queryKey:["gamification"]})});
  const settle=useMutation({mutationFn:(id:string)=>req("POST",`/gamification/${id}/settle`,{}),onSuccess:()=>{qc.invalidateQueries({queryKey:["gamification-history"]});qc.invalidateQueries({queryKey:["gamification-proof"]});}});
  const list=q.data??[];const manage=(user.permissions as string[]).includes("profit.manage");
  const controls=useMemo(()=>q.data?.reduce((s,x)=>s+x.controls,0)??0,[q.data]);
  function submit(form:FormData){
    let config:Record<string,unknown>;try{config=JSON.parse(String(form.get("config")??"{}"));}catch{create.reset();return;}
    const title=Object.fromEntries(locales.map(l=>[l,String(form.get(`title-${l}`)??"").trim()]));
    const start=new Date(String(form.get("startsAt"))).toISOString();const end=String(form.get("endsAt")??"");
    create.mutate({brandId:activeBrandId,kind,title,config,startsAt:start,endsAt:end?new Date(end).toISOString():null,totalBudget:Number(form.get("totalBudget")),playerBudget:Number(form.get("playerBudget")),controlPct:Number(form.get("controlPct")),active:form.get("active")==="on",depositRewardEnabled:form.get("depositRewardEnabled")==="on"});
  }
  return <div>
    <PageTitle title={t("title")} subtitle={t("subtitle")} actions={manage?<button className="btn-primary" onClick={()=>setOpen(v=>!v)}><Plus size={15}/>{t("new")}</button>:undefined}/>
    <ReadOnlyNote/>
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label={t("mechanics")} value={num(list.length,locale,chinese)}/><Stat label={t("participants")} value={num(list.reduce((s,x)=>s+x.participants,0),locale,chinese)}/><Stat label={t("controlParticipants")} value={num(controls,locale,chinese)}/><Stat label={t("spent")} value={money(list.reduce((s,x)=>s+Number(x.spent),0),baseCurrency,locale,{chinese})} accent/></div>
    <div className="mb-5 flex gap-2 rounded-xl border border-line bg-panel p-3 text-xs text-muted"><ShieldCheck size={16} className="shrink-0 text-accent"/><span>{t("rgNote")}</span></div>
    <a className="mb-5 inline-flex rounded-lg border border-line px-3 py-2 text-sm" href="/free-missions">{t("existingMissions")}</a>
    {open&&<form onSubmit={e=>{e.preventDefault();submit(new FormData(e.currentTarget));}} className="card mb-5 grid gap-4 p-5 md:grid-cols-2">
      <div className="md:col-span-2 text-sm font-semibold">{t("new")}</div>
      <Field label={t("kind")}><select className="input w-full" value={kind} onChange={e=>setKind(e.target.value as Kind)}>{kinds.map(k=><option key={k} value={k}>{t(`kind.${k}`)}</option>)}</select></Field>
      <Field label={t("controlPct")}><input name="controlPct" type="number" min="0" max="50" step="0.1" defaultValue="10" required className="input w-full"/></Field>
      {locales.map(l=><Field key={l} label={`${t("titleField")} · ${t(`locale.${l}`)}`}><input name={`title-${l}`} maxLength={120} required className="input w-full"/></Field>)}
      <Field label={t("startsAt")}><input name="startsAt" type="datetime-local" required className="input w-full"/></Field>
      <Field label={t("endsAt")}><input name="endsAt" type="datetime-local" className="input w-full"/></Field>
      <Field label={t("totalBudget")}><input name="totalBudget" type="number" min="0" step="0.01" required className="input w-full"/></Field>
      <Field label={t("playerBudget")}><input name="playerBudget" type="number" min="0" step="0.01" required className="input w-full"/></Field>
      <Field label={t("config")}><textarea name="config" defaultValue={examples[kind]} rows={7} spellCheck={false} className="input w-full font-mono text-xs" key={kind}/></Field>
      <div className="space-y-3 text-sm"><label className="flex items-center gap-2"><input type="checkbox" name="active"/>{t("active")}</label><label className="flex items-center gap-2"><input type="checkbox" name="depositRewardEnabled"/>{t("depositOptIn")}</label><p className="rounded-lg border border-amber-400/40 bg-amber-500/5 p-3 text-xs text-muted">{t("depositWarning")}</p></div>
      {create.isError&&<p className="md:col-span-2 text-sm text-danger">{t("error")}</p>}
      <div className="md:col-span-2 flex justify-end"><button className="btn-primary" disabled={create.isPending}>{t("save")}</button></div>
    </form>}
    {q.error&&<QueryError error={q.error}/>}
    {!q.isLoading&&!list.length&&<div className="rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">{t("empty")}</div>}
    <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">{list.map(m=><article key={m.id} className="card flex flex-col gap-4 p-5">
      <div className="flex items-start justify-between gap-3"><div className="flex items-center gap-2">{m.kind==="tournament"?<Trophy size={18}/>:m.kind==="coins"||m.kind==="levels"?<Coins size={18}/>:<Gift size={18}/>}<div><h2 className="font-semibold">{m.title[locale]??m.title["pt-BR"]}</h2><p className="text-xs text-muted">{t(`kind.${m.kind}`)}</p></div></div>{manage&&<button className="btn-ghost px-2 py-1 text-xs" disabled={toggle.isPending} onClick={()=>toggle.mutate({id:m.id,active:!m.active})}>{m.active?t("pause"):t("resume")}</button>}</div>
      <p className="text-xs text-muted">{t("progress")} {String(m.config.task??m.config.metric??"")}{m.config.target?` · ${t("target")}: ${m.config.target}`:""}</p>
      {m.kind==="roulette"&&Array.isArray(m.config.prizes)&&<div className="space-y-1 text-xs">{(m.config.prizes as {id:string;title:Record<string,string>;weight:number}[]).map(p=><div key={p.id} className="flex justify-between"><span>{p.title?.[locale]??p.title?.["pt-BR"]??p.id}</span><span>{percent(p.weight/(m.config.prizes as {weight:number}[]).reduce((a,x)=>a+x.weight,0),locale)}</span></div>)}</div>}
      <div className="grid grid-cols-2 gap-2 text-xs"><div className="rounded-lg bg-panel2 p-2"><b>{num(m.treated,locale,chinese)}</b><div className="text-muted">{t("treated")}</div></div><div className="rounded-lg bg-panel2 p-2"><b>{num(m.controls,locale,chinese)} · {percent(m.participants?m.controls/m.participants:null,locale)}</b><div className="text-muted">{t("control")}</div></div><div className="rounded-lg bg-panel2 p-2"><b>{num(m.blocked,locale,chinese)}</b><div className="text-muted">{t("suppressed")}</div></div><div className="rounded-lg bg-panel2 p-2"><b>{money(Number(m.spent),baseCurrency,locale,{chinese})} / {money(Number(m.totalBudget),baseCurrency,locale,{chinese})}</b><div className="text-muted">{t("budget")}</div></div></div>
      <p className="mt-auto border-t border-line pt-3 text-xs text-muted">{t("playerBudget")}: {money(Number(m.playerBudget),baseCurrency,locale,{chinese})} · {m.controlPct}% · {dateValue(m.startsAt,locale)} – {dateValue(m.endsAt,locale)}</p>
      {manage&&m.kind==="tournament"&&m.endsAt&&Date.parse(m.endsAt)<=Date.now()&&<button className="btn-secondary" disabled={settle.isPending} onClick={()=>settle.mutate(m.id)}><Trophy size={14}/>{t("settle")}</button>}
    </article>)}</div>
    <section className="mt-8"><h2 className="mb-3 text-lg font-semibold">{t("historyTitle")}</h2>{ledgerQ.error&&<QueryError error={ledgerQ.error}/>}<div className="overflow-x-auto rounded-xl border border-line"><table className="w-full text-left text-xs"><thead className="bg-panel2 text-muted"><tr>{["date","player","unit","amount","reason","expires"].map(k=><th key={k} className="px-3 py-2">{t(k)}</th>)}</tr></thead><tbody>{(ledgerQ.data??[]).map(x=><tr key={x.id} className="border-t border-line"><td className="px-3 py-2">{dateValue(x.createdAt,locale)}</td><td className="px-3 py-2 font-mono">{x.playerId.slice(0,8)}</td><td className="px-3 py-2">{x.unit}</td><td className="px-3 py-2">{num(Number(x.amount),locale,chinese)}</td><td className="px-3 py-2">{t(`reason.${x.reason}`)}</td><td className="px-3 py-2">{dateValue(x.expiresAt,locale)}</td></tr>)}</tbody></table>{!ledgerQ.isLoading&&!(ledgerQ.data??[]).length&&<p className="p-4 text-sm text-muted">{t("emptyHistory")}</p>}</div></section>
  </div>;
}
