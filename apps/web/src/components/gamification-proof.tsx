"use client";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useApp } from "@/components/providers";
import { QueryError } from "@/components/p2";
import { req } from "@/lib/data/http";
import { money } from "@/lib/format";

type ProofRow={id:string;kind:string;title:Record<string,string>;treated:number;control:number;treatedProfit:number;controlProfit:number;incrementalProfit:number;cost:number;netIncrementalProfit:number;costCoverage:boolean};
export function GamificationProof({brandId}:{brandId:string|null}){
  const t=useTranslations("gamification");const {locale,chinese}=useApp();
  const q=useQuery({queryKey:["gamification-proof",brandId],queryFn:()=>req<ProofRow[]>("GET",`/gamification/proof${brandId?`?brandId=${encodeURIComponent(brandId)}`:""}`)});
  const rows=q.data??[];
  return <section className="mt-8"><h2 className="mb-3 text-lg font-semibold">{t("profitTitle")}</h2>{q.error&&<QueryError error={q.error}/>}<div className="overflow-x-auto rounded-xl border border-line"><table className="w-full text-left text-xs"><thead className="bg-panel2 text-muted"><tr>{["mechanic","arms","incremental","cost","net"].map(k=><th key={k} className="px-3 py-2">{t(`proof.${k}`)}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id} className="border-t border-line"><td className="px-3 py-2">{r.title[locale]??r.title["pt-BR"]}</td><td className="px-3 py-2">{r.treated} / {r.control}</td><td className="px-3 py-2">{money(r.incrementalProfit,"BRL",locale,{chinese})}</td><td className="px-3 py-2">{money(r.cost,"BRL",locale,{chinese})}</td><td className={`px-3 py-2 font-semibold ${r.netIncrementalProfit>=0?"text-green-600":"text-danger"}`}>{money(r.netIncrementalProfit,"BRL",locale,{chinese})}{!r.costCoverage&&<p className="mt-1 font-normal text-amber-600">{t("costCoverageWarning")}</p>}</td></tr>)}</tbody></table>{!rows.length&&!q.isLoading&&<p className="p-4 text-sm text-muted">{t("proof.empty")}</p>}</div></section>;
}
