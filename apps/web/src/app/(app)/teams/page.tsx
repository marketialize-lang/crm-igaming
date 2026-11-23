"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { ArrowRightLeft, Dices, HeartHandshake, Plus, Target, UsersRound } from "lucide-react";
import { ds, type Team, type TeamKind } from "@/lib/data";
import { useApp } from "@/components/providers";
import { Modal, PageTitle, Skeleton } from "@/components/ui";
import { Field, Pill, QueryError, ReadOnlyNote, useBrandFilter } from "@/components/p2";
import { dateTime, num } from "@/lib/format";
import { cn } from "@/lib/cn";

/** Termos que os operadores chineses usam para as duas filas (iguais nos 3 idiomas). */
const ZH: Record<TeamKind, string> = { conversion: "转化", retention: "维护" };
const LANG_LABEL: Record<string, string> = { "pt-BR": "PT", pt: "PT", en: "EN", "zh-CN": "中", zh: "中", es: "ES", hi: "HI" };

export default function TeamsPage() {
  const t = useTranslations("teams");
  const brandId = useBrandFilter();
  const q = useQuery({ queryKey: ["teams", brandId], queryFn: () => ds.listTeams(brandId) });
  const [transfer, setTransfer] = useState(false);
  const [creating, setCreating] = useState<TeamKind | null>(null);
  const [editing, setEditing] = useState<Team | null>(null);
  const { can } = useApp();
  const manage = can("users.manage");
  const missing = (["conversion", "retention"] as const).filter((k) => q.data && !q.data.some((x) => x.kind === k));

  return (
    <div>
      <PageTitle
        title={t("titleA")}
        accent={t("titleB")}
        subtitle={t("subtitle")}
        actions={
          <>
            <button className="btn-ghost" data-tour="team-new" onClick={() => setCreating("conversion")} disabled={!manage}>
              <Plus size={15} /> {t("newTeam")}
            </button>
            <button className="btn-ghost" onClick={() => setTransfer(true)} disabled={!manage}>
              <ArrowRightLeft size={15} /> {t("transfer")}
            </button>
          </>
        }
      />
      <ReadOnlyNote />
      {q.isLoading && <Skeleton className="h-72" />}
      {q.error && <QueryError error={q.error} />}
      <div className="grid gap-5 xl:grid-cols-2">
        {q.data?.map((tm) => (
          <TeamCard key={tm.id} team={tm} onEdit={() => setEditing(tm)} />
        ))}
        {missing.map((k) => (
          <button key={k} onClick={() => setCreating(k)} disabled={!manage} className="card flex min-h-[200px] flex-col items-center justify-center gap-2 border-dashed p-6 text-sm text-muted hover:border-accent hover:text-white disabled:cursor-not-allowed">
            <Plus size={22} />
            {t("createKind", { kind: t(`kind.${k}`) })}
          </button>
        ))}
      </div>
      <div className="card mt-5 flex items-start gap-3 p-4 text-xs text-muted">
        <Dices size={16} className="mt-0.5 shrink-0 text-accent" />
        <span>{t("rouletteNote")}</span>
      </div>
      {transfer && q.data && <TransferModal teams={q.data} onClose={() => setTransfer(false)} />}
      {creating && <CreateTeamModal kind={creating} onClose={() => setCreating(null)} />}
      {editing && <MembersModal team={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TeamCard({ team, onEdit }: { team: Team; onEdit: () => void }) {
  const t = useTranslations("teams");
  const { locale, chinese, can } = useApp();
  const zhLabel = locale === "zh-CN" ? null : ZH[team.kind];
  const Icon = team.kind === "conversion" ? Target : HeartHandshake;
  const maxPortfolio = Math.max(1, ...team.members.map((m) => m.portfolio ?? 0));
  const active = team.members.filter((m) => m.active).length;
  const showContacts = team.members.some((m) => m.contactedToday !== null);

  return (
    <section className="card space-y-5 p-5" data-tour="team-card">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className={cn("flex h-12 w-12 items-center justify-center rounded-2xl", team.kind === "conversion" ? "bg-accent/15 text-accent" : "bg-emerald-500/15 text-emerald-300")}>
            <Icon size={22} />
          </div>
          <div>
            <h2 className="font-display text-3xl leading-none">
              {t(`kind.${team.kind}`)} {zhLabel && <span className="font-['Noto_Sans_SC'] text-xl font-black normal-case tracking-normal text-muted">{zhLabel}</span>}
            </h2>
            <p className="mt-1 text-xs text-muted">
              {team.name} · {t(`kindText.${team.kind}`)}
            </p>
          </div>
        </div>
        <button className="btn-ghost px-3 py-1.5 text-xs" onClick={onEdit} disabled={!can("users.manage")}>
          <UsersRound size={13} /> {t("editMembers")}
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        <Big label={t("queue")} value={team.queue !== null ? num(team.queue, locale, chinese) : "—"} accent />
        <Big label={t("convertedToday")} value={team.convertedToday !== null ? num(team.convertedToday, locale, chinese) : "—"} />
        <Big label={t("activeAgents")} value={`${active}/${team.members.length}`} />
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <Pill tone="orange">
          <Dices size={11} /> {t(`routingOpt.${team.routing}`)}
        </Pill>
        {team.languages.length > 0 && (
          <span>
            {t("teamLanguages")}: {team.languages.map((l) => LANG_LABEL[l] ?? l.toUpperCase()).join(" · ")}
          </span>
        )}
      </div>

      {team.members.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{t("noMembers")}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[460px] text-sm">
            <thead>
              <tr className="border-b border-line/60 text-left text-[11px] uppercase tracking-wide text-muted">
                <th className="py-2 pr-2 font-medium">{t("agent")}</th>
                <th className="px-2 py-2 font-medium">{t("portfolio")}</th>
                <th className="py-2 pl-2 text-right font-medium">{showContacts ? t("contactedToday") : t("lastAssigned")}</th>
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
                      {m.languages.map((l) => (
                        <span key={l} className="rounded-md border border-line px-1.5 text-[10px] text-muted">
                          {LANG_LABEL[l] ?? l.toUpperCase()}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-2 py-2.5">
                    {m.portfolio !== null ? (
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-24 overflow-hidden rounded-full bg-white/10">
                          <div className="h-full rounded-full bg-accent" style={{ width: `${(m.portfolio / maxPortfolio) * 100}%` }} />
                        </div>
                        <span className="tabular-nums text-xs">{num(m.portfolio, locale, chinese)}</span>
                      </div>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="py-2.5 pl-2 text-right text-xs tabular-nums">{showContacts ? (m.contactedToday !== null ? num(m.contactedToday, locale, chinese) : "—") : m.lastAssignedAt ? dateTime(m.lastAssignedAt, locale) : t("never")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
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

const LANG_OPTIONS = ["pt-BR", "en", "zh-CN", "es", "hi"];

function CreateTeamModal({ kind, onClose }: { kind: TeamKind; onClose: () => void }) {
  const t = useTranslations("teams");
  const tc = useTranslations("common");
  const qc = useQueryClient();
  const [k, setK] = useState<TeamKind>(kind);
  const [name, setName] = useState("");
  const [langs, setLangs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setError(null);
    try {
      await ds.createTeam({ name: name.trim() || t(`kind.${k}`), kind: k, languages: langs });
      qc.invalidateQueries({ queryKey: ["teams"] });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <Modal open onClose={onClose} title={t("newTeam")}>
      <div className="space-y-3">
        <Field label={t("queueLabel")}>
          <select className="input" value={k} onChange={(e) => setK(e.target.value as TeamKind)}>
            <option value="conversion">{t("kind.conversion")}</option>
            <option value="retention">{t("kind.retention")}</option>
          </select>
        </Field>
        <Field label={t("teamName")}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={t(`kind.${k}`)} />
        </Field>
        <Field label={t("teamLanguages")} hint={t("teamLanguagesHint")}>
          <div className="flex flex-wrap gap-1.5">
            {LANG_OPTIONS.map((l) => (
              <button key={l} type="button" onClick={() => setLangs((x) => (x.includes(l) ? x.filter((y) => y !== l) : [...x, l]))} className={cn("chip", langs.includes(l) && "border-accent text-white")}>
                {LANG_LABEL[l] ?? l}
              </button>
            ))}
          </div>
        </Field>
        {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button className="btn-primary" onClick={submit}>
            {tc("create")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function MembersModal({ team, onClose }: { team: Team; onClose: () => void }) {
  const t = useTranslations("teams");
  const tc = useTranslations("common");
  const qc = useQueryClient();
  const agents = useQuery({ queryKey: ["agents"], queryFn: () => ds.listAgents() });
  const [ids, setIds] = useState<string[]>(team.members.map((m) => m.id));
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setError(null);
    try {
      await ds.setTeamMembers(team.id, ids);
      qc.invalidateQueries({ queryKey: ["teams"] });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return (
    <Modal open onClose={onClose} title={t("editMembers")}>
      <div className="space-y-3">
        {agents.isLoading && <Skeleton className="h-24" />}
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {agents.data?.map((a) => (
            <label key={a.id} className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm hover:bg-panel2">
              <input type="checkbox" checked={ids.includes(a.id)} onChange={(e) => setIds((x) => (e.target.checked ? [...x, a.id] : x.filter((y) => y !== a.id)))} />
              {a.name}
            </label>
          ))}
        </div>
        {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button className="btn-primary" onClick={submit}>
            {tc("save")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Transferir carteira: quando um atendente sai de ferias ou da empresa, os jogadores dele vao para outro. */
function TransferModal({ teams, onClose }: { teams: Team[]; onClose: () => void }) {
  const t = useTranslations("teams");
  const tc = useTranslations("common");
  const qc = useQueryClient();
  const { locale, chinese } = useApp();
  const agents = useQuery({ queryKey: ["agents"], queryFn: () => ds.listAgents() });
  const members = useMemo(() => {
    const m = new Map<string, { name: string; portfolio: number | null }>();
    agents.data?.forEach((a) => m.set(a.id, { name: a.name, portfolio: null }));
    teams.forEach((tm) => tm.members.forEach((x) => m.set(x.id, { name: x.name, portfolio: x.portfolio })));
    return [...m.entries()];
  }, [teams, agents.data]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [team, setTeam] = useState<TeamKind | "">("");
  const [result, setResult] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fromId = from || members[0]?.[0] || "";
  const toId = to || members[1]?.[0] || "";

  async function submit() {
    setError(null);
    if (!fromId || !toId || fromId === toId) return setError(t("transferSame"));
    try {
      const r = await ds.transferPortfolio({ fromUserId: fromId, toUserId: toId, team: team || undefined });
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
            <select className="input" value={fromId} onChange={(e) => setFrom(e.target.value)}>
              {members.map(([id, m]) => (
                <option key={id} value={id}>
                  {m.name}
                  {m.portfolio !== null ? ` · ${num(m.portfolio, locale, chinese)}` : ""}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("to")}>
            <select className="input" value={toId} onChange={(e) => setTo(e.target.value)}>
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
