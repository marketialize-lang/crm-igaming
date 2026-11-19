"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { ArrowRightLeft, Dices, Gauge, Languages, Target, HeartHandshake } from "lucide-react";
import { ds, type Team, type TeamKind } from "@/lib/data";
import { useApp } from "@/components/providers";
import { Modal, PageTitle, Skeleton } from "@/components/ui";
import { Field, Pill, QueryError, ReadOnlyNote, useBrandFilter } from "@/components/p2";
import { num } from "@/lib/format";
import { cn } from "@/lib/cn";

const ROUTING: Team["routing"][] = ["round_robin", "by_language", "by_load"];
const ROUTING_ICON = { round_robin: Dices, by_language: Languages, by_load: Gauge } as const;
/** Termos que os operadores chineses usam para as duas filas (iguais nos 3 idiomas). */
const ZH: Record<TeamKind, string> = { conversion: "转化", retention: "维护" };
const LANG_LABEL: Record<string, string> = { "pt-BR": "PT", en: "EN", "zh-CN": "中", es: "ES", hi: "HI" };

export default function TeamsPage() {
  const t = useTranslations("teams");
  const brandId = useBrandFilter();
  const q = useQuery({ queryKey: ["teams", brandId], queryFn: () => ds.listTeams(brandId) });
  const [transfer, setTransfer] = useState(false);
  const { can } = useApp();

  return (
    <div>
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        actions={
          <button className="btn-ghost" onClick={() => setTransfer(true)} disabled={!can("users.manage")}>
            <ArrowRightLeft size={15} /> {t("transfer")}
          </button>
        }
      />
      <ReadOnlyNote />
      {q.isLoading && <Skeleton className="h-72" />}
      {q.error && <QueryError error={q.error} />}
      <div className="grid gap-5 xl:grid-cols-2">
        {q.data?.map((tm) => (
          <TeamCard key={tm.id} team={tm} />
        ))}
      </div>
      {transfer && q.data && <TransferModal teams={q.data} onClose={() => setTransfer(false)} />}
    </div>
  );
}

function TeamCard({ team }: { team: Team }) {
  const t = useTranslations("teams");
  const { locale, chinese, can } = useApp();
  const qc = useQueryClient();
  const zhLabel = locale === "zh-CN" ? null : ZH[team.kind];
  const Icon = team.kind === "conversion" ? Target : HeartHandshake;
  const maxPortfolio = Math.max(1, ...team.members.map((m) => m.portfolio));
  const active = team.members.filter((m) => m.active).length;

  async function setRouting(routing: Team["routing"]) {
    await ds.updateTeam(team.id, { routing });
    qc.invalidateQueries({ queryKey: ["teams"] });
  }

  return (
    <section className="card space-y-5 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className={cn("flex h-12 w-12 items-center justify-center rounded-2xl", team.kind === "conversion" ? "bg-accent/15 text-accent" : "bg-emerald-500/15 text-emerald-300")}>
            <Icon size={22} />
          </div>
          <div>
            <h2 className="font-display text-3xl leading-none">
              {t(`kind.${team.kind}`)} {zhLabel && <span className="font-['Noto_Sans_SC'] text-xl font-black normal-case tracking-normal text-muted">{zhLabel}</span>}
            </h2>
            <p className="mt-1 text-xs text-muted">{t(`kindText.${team.kind}`)}</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        <Big label={t("queue")} value={num(team.queue, locale, chinese)} accent />
        <Big label={t("convertedToday")} value={num(team.convertedToday, locale, chinese)} />
        <Big label={t("activeAgents")} value={`${active}/${team.members.length}`} />
      </div>

      <div>
        <span className="label">{t("routing")}</span>
        <div className="grid gap-2 sm:grid-cols-3">
          {ROUTING.map((r) => {
            const RIcon = ROUTING_ICON[r];
            return (
              <button key={r} type="button" onClick={() => setRouting(r)} disabled={!can("users.manage")} className={cn("rounded-2xl border p-3 text-left transition disabled:cursor-not-allowed", team.routing === r ? "border-accent bg-accent/10" : "border-line hover:border-[#3a3a44]")}>
                <div className="flex items-center gap-1.5 text-sm font-semibold">
                  <RIcon size={14} className="text-accent" /> {t(`routingOpt.${r}`)}
                </div>
                <p className="mt-1 text-[11px] text-muted">{t(`routingText.${r}`)}</p>
              </button>
            );
          })}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[460px] text-sm">
          <thead>
            <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
              <th className="py-2 pr-2 font-medium">{t("agent")}</th>
              <th className="px-2 py-2 font-medium">{t("languages")}</th>
              <th className="px-2 py-2 font-medium">{t("portfolio")}</th>
              <th className="py-2 pl-2 text-right font-medium">{t("contactedToday")}</th>
            </tr>
          </thead>
          <tbody>
            {team.members.map((m) => (
              <tr key={m.id} className={cn("border-b border-line/40", !m.active && "opacity-50")}>
                <td className="py-2.5 pr-2">
                  <div className="flex items-center gap-2">
                    <span className={cn("h-2 w-2 rounded-full", m.active ? "bg-emerald-400" : "bg-line")} />
                    <span className="font-medium">{m.name}</span>
                    {!m.active && <Pill>{t("away")}</Pill>}
                  </div>
                </td>
                <td className="px-2 py-2.5">
                  <div className="flex gap-1">
                    {m.languages.map((l) => (
                      <span key={l} className="rounded-md border border-line px-1.5 text-[10px] text-muted">
                        {LANG_LABEL[l] ?? l.toUpperCase()}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="px-2 py-2.5">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-24 overflow-hidden rounded-full bg-white/10">
                      <div className="h-full rounded-full bg-accent" style={{ width: `${(m.portfolio / maxPortfolio) * 100}%` }} />
                    </div>
                    <span className="tabular-nums text-xs">{num(m.portfolio, locale, chinese)}</span>
                  </div>
                </td>
                <td className="py-2.5 pl-2 text-right tabular-nums">{num(m.contactedToday, locale, chinese)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Big({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-2xl border border-line bg-panel2/50 p-3">
      <div className={cn("font-display text-3xl leading-none", accent && "text-accent")}>{value}</div>
      <div className="mt-1 text-[10px] uppercase tracking-wide text-muted">{label}</div>
    </div>
  );
}

/** Transferir carteira: quando um atendente sai de ferias ou da empresa, os jogadores dele vao para outro. */
function TransferModal({ teams, onClose }: { teams: Team[]; onClose: () => void }) {
  const t = useTranslations("teams");
  const tc = useTranslations("common");
  const qc = useQueryClient();
  const { locale, chinese } = useApp();
  const members = useMemo(() => {
    const m = new Map<string, { name: string; portfolio: number }>();
    teams.forEach((tm) => tm.members.forEach((x) => m.set(x.id, { name: x.name, portfolio: (m.get(x.id)?.portfolio ?? 0) + x.portfolio })));
    return [...m.entries()];
  }, [teams]);
  const [from, setFrom] = useState(members[0]?.[0] ?? "");
  const [to, setTo] = useState(members[1]?.[0] ?? "");
  const [team, setTeam] = useState<TeamKind | "">("");
  const [result, setResult] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (!from || !to || from === to) return setError(t("transferSame"));
    try {
      const r = await ds.transferPortfolio({ fromUserId: from, toUserId: to, team: team || undefined });
      setResult(r.moved);
      qc.invalidateQueries({ queryKey: ["teams"] });
      qc.invalidateQueries({ queryKey: ["conversations"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <Modal open onClose={onClose} title={t("transfer")}>
      {result !== null ? (
        <div className="space-y-4">
          <p className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">{t("transferDone", { n: num(result, locale, chinese) })}</p>
          <div className="flex justify-end">
            <button className="btn-primary" onClick={onClose}>
              {tc("close")}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-muted">{t("transferText")}</p>
          <Field label={t("from")}>
            <select className="input" value={from} onChange={(e) => setFrom(e.target.value)}>
              {members.map(([id, m]) => (
                <option key={id} value={id}>
                  {m.name} · {num(m.portfolio, locale, chinese)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("to")}>
            <select className="input" value={to} onChange={(e) => setTo(e.target.value)}>
              {members.map(([id, m]) => (
                <option key={id} value={id}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("whichQueue")}>
            <select className="input" value={team} onChange={(e) => setTeam(e.target.value as TeamKind | "")}>
              <option value="">{t("bothQueues")}</option>
              <option value="conversion">{t("kind.conversion")}</option>
              <option value="retention">{t("kind.retention")}</option>
            </select>
          </Field>
          {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
          <div className="flex justify-end gap-2">
            <button className="btn-ghost" onClick={onClose}>
              {tc("cancel")}
            </button>
            <button className="btn-primary" onClick={submit}>
              <ArrowRightLeft size={14} /> {t("transferSubmit")}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
