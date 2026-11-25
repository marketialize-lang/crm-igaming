"use client";
/** Lucro por jogo: jogos e provedores (stake, GGR, royalty, lucro real, RTP, selo do criador) + prioridade de jogos sem royalty por casa. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { gamesApi, type BrandPolicy } from "@/lib/data";
import { Empty, Skeleton, Toggle } from "./ui";
import { Field, Pill, QueryError } from "./p2";
import { useErrText, useFmt, useHas } from "./money-common";
import { cn } from "@/lib/cn";

function Table({ head, children, tour, min = 760 }: { head: ReactNode[]; children: ReactNode; tour?: string; min?: number }) {
  return (
    <div className="card overflow-x-auto" data-tour={tour}>
      <table className="w-full text-sm" style={{ minWidth: min }}>
        <thead><tr className="border-b border-line/60 text-[11px] uppercase tracking-wide text-muted">{head.map((h, i) => <th key={i} className={cn("px-3 py-3 font-medium", i === 0 ? "text-left" : "text-right")}>{h}</th>)}</tr></thead>
        <tbody className="[&>tr]:border-b [&>tr]:border-line/40">{children}</tbody>
      </table>
    </div>
  );
}
const Td = ({ children, right = true, className }: { children?: ReactNode; right?: boolean; className?: string }) => <td className={cn("px-3 py-2.5", right && "text-right", className)}>{children}</td>;

function PolicyRow({ p }: { p: BrandPolicy & { name: string } }) {
  const t = useTranslations("games");
  const err = useErrText();
  const qc = useQueryClient();
  const manage = useHas()("profit.manage");
  const [tol, setTol] = useState(String(p.rtpTolerancePp));
  const [cap, setCap] = useState(p.bonusCap === null ? "" : String(p.bonusCap));
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { setTol(String(p.rtpTolerancePp)); setCap(p.bonusCap === null ? "" : String(p.bonusCap)); }, [p.rtpTolerancePp, p.bonusCap]);
  const save = useMutation({
    mutationFn: (b: Partial<BrandPolicy>) => gamesApi.putPolicy(p.brandId, b),
    onSuccess: () => { setMsg(t("saved")); qc.invalidateQueries({ queryKey: ["games-overview"] }); },
    onError: (e) => setMsg(err(e)),
  });
  return (
    <div className="flex flex-wrap items-end gap-4 border-b border-line/40 py-3 last:border-0">
      <div className="min-w-[10rem] font-medium">{p.name}</div>
      <Toggle checked={p.prioritizeNoRoyalty} onChange={(v) => manage && save.mutate({ prioritizeNoRoyalty: v })} label={t("policy.prioritize")} />
      <Field label={t("policy.tolerance")} className="w-36">
        <input className="input text-right" type="number" step={0.1} min={0} max={5} disabled={!manage} value={tol} onChange={(e) => setTol(e.target.value)}
          onBlur={() => Number(tol) !== p.rtpTolerancePp && save.mutate({ rtpTolerancePp: Number(tol) })} />
      </Field>
      <Field label={t("policy.bonusCap")} className="w-40">
        <input className="input text-right" type="number" min={0} disabled={!manage} value={cap} placeholder={t("policy.none")} onChange={(e) => setCap(e.target.value)}
          onBlur={() => (cap === "" ? null : Number(cap)) !== p.bonusCap && save.mutate({ bonusCap: cap === "" ? null : Number(cap) })} />
      </Field>
      {msg && <span className="text-xs text-muted">{msg}</span>}
    </div>
  );
}

export function GamesView({ brandId }: { brandId?: string }) {
  const t = useTranslations("games");
  const fmt = useFmt();
  const q = useQuery({ queryKey: ["games-overview", brandId], queryFn: () => gamesApi.overview({ brandId }) });
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.error) return <QueryError error={q.error} />;
  const d = q.data!;
  const badge = <Pill tone="green">{t("creatorBadge")}</Pill>;
  return (
    <div className="space-y-5">
      <div className="card space-y-2 p-4" data-tour="games-policy">
        <div className="font-display text-lg">{t("policy.title")}</div>
        <p className="text-xs text-muted">{t("policy.hint")}</p>
        {d.policies.map((p) => <PolicyRow key={p.brandId} p={p} />)}
        <Link href="/profit" className="inline-block text-sm text-accent hover:underline" data-tour="games-scenario-link">{t("scenarioLink")}</Link>
      </div>

      <section className="space-y-2">
        <h3 className="font-display text-xl">{t("providers.title")}</h3>
        {!d.providers.length ? <Empty>{t("empty")}</Empty> : (
          <Table tour="games-providers" min={760} head={[t("providers.provider"), t("royaltyPct"), t("stake"), "GGR", t("royaltyCost"), t("realProfit"), t("gamesCount")]}>
            {d.providers.map((p) => (
              <tr key={p.provider}>
                <Td right={false}>{p.providerName} {p.creatorStudio && badge}</Td>
                <Td>{p.royaltyPct}%</Td><Td>{fmt.money(Number(p.stake))}</Td><Td>{fmt.money(Number(p.ggr))}</Td>
                <Td>{fmt.money(Number(p.royaltyCost))}</Td>
                <Td className={Number(p.realProfit) < 0 ? "text-red-300" : "text-emerald-300"}>{fmt.money(Number(p.realProfit))}</Td><Td>{p.games}</Td>
              </tr>
            ))}
          </Table>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="font-display text-xl">{t("games.title")}</h3>
        <p className="text-xs text-muted">{t("games.hint")}</p>
        {!d.games.length ? <Empty>{t("empty")}</Empty> : (
          <Table tour="games-table" min={900} head={[t("games.game"), t("providers.provider"), "RTP", t("royaltyPct"), t("stake"), "GGR", t("royaltyCost"), t("realProfit")]}>
            {d.games.map((g) => (
              <tr key={`${g.provider}|${g.gameId}`}>
                <Td right={false}>{g.gameName || g.gameId} {g.creatorStudio && badge}{g.category && <span className="ml-2 text-xs text-muted">{g.category}</span>}</Td>
                <Td>{g.providerName}</Td>
                <Td>{g.rtp ? `${g.rtp}%` : "—"}</Td>
                <Td>{g.royaltyPct}%</Td><Td>{fmt.money(Number(g.stake))}</Td><Td>{fmt.money(Number(g.ggr))}</Td><Td>{fmt.money(Number(g.royaltyCost))}</Td>
                <Td className={Number(g.realProfit) < 0 ? "text-red-300" : "text-emerald-300"}>{fmt.money(Number(g.realProfit))}</Td>
              </tr>
            ))}
          </Table>
        )}
      </section>
    </div>
  );
}
