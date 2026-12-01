"use client";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Gift, Plus, ShieldCheck } from "lucide-react";
import { useApp } from "@/components/providers";
import { PageTitle } from "@/components/ui";
import { Field, QueryError, ReadOnlyNote, Stat, useBrandFilter } from "@/components/p2";
import { ds } from "@/lib/data";
import { req } from "@/lib/data/http";
import type { Bonus } from "@/lib/data/types";
import { money, num, percent } from "@/lib/format";

type MissionTask = "secure_account" | "verify_contact" | "read_rg" | "first_deposit";
type Mission = { id: string; brandId: string; title: Record<string,string>; description: Record<string,string>; task: MissionTask; bonusId: string; bonusName: string | null; bonusValue: string | null; bonusCurrency: string | null; firstDepositAllowed: boolean; startsAt: string; endsAt: string; totalBudget: string; playerBudget: string; maxGrants: number; controlPct: number; active: boolean; spent: string; grants: number; completions: number; controls: number; participants: number; treatedCompleted: number; controlCompleted: number; blocked: number };
const locales = ["pt-BR", "en", "zh-CN", "es"] as const;
const tasks: MissionTask[] = ["secure_account", "verify_contact", "read_rg", "first_deposit"];
const dateValue = (value: string) => { const d = new Date(value); return Number.isNaN(d.valueOf()) ? "" : d.toLocaleString(); };

export default function FreeMissionsPage() {
  const t = useTranslations("freeMissions");
  const { brands, locale, chinese, user } = useApp();
  const brandId = useBrandFilter();
  const activeBrandId = brandId ?? brands[0]?.id ?? "";
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const missionQ = useQuery({ queryKey: ["free-missions", activeBrandId], queryFn: () => req<Mission[]>("GET", `/free-missions?brandId=${encodeURIComponent(activeBrandId)}`), enabled: !!activeBrandId });
  const bonusQ = useQuery({ queryKey: ["bonuses", activeBrandId], queryFn: () => ds.listBonuses(activeBrandId), enabled: !!activeBrandId });
  const mutation = useMutation({ mutationFn: (body: unknown) => req<Mission>("POST", "/free-missions", body), onSuccess: () => { qc.invalidateQueries({ queryKey: ["free-missions"] }); setOpen(false); } });
  const toggleMission = useMutation({ mutationFn: ({ id, active }: { id: string; active: boolean }) => req("PATCH", `/free-missions/${id}`, { active }), onSuccess: () => qc.invalidateQueries({ queryKey: ["free-missions"] }) });
  const activeBonuses = useMemo(() => (bonusQ.data ?? []).filter((b) => b.active && b.amount && b.amountCurrency), [bonusQ.data]);
  const manage = (user.permissions as string[]).includes("profit.manage");
  const list = missionQ.data ?? [];
  const totalGrants = list.reduce((s, m) => s + m.grants, 0);
  const blocked = list.reduce((s, m) => s + m.blocked, 0);

  function create(form: FormData) {
    const title = Object.fromEntries(locales.map((l) => [l, String(form.get(`title-${l}`) ?? "").trim()]));
    const description = Object.fromEntries(locales.map((l) => [l, String(form.get(`description-${l}`) ?? "").trim()]));
    mutation.mutate({ brandId: activeBrandId, title, description, task: form.get("task"), bonusId: form.get("bonusId"), firstDepositAllowed: form.get("firstDepositAllowed") === "on", startsAt: new Date(String(form.get("startsAt"))).toISOString(), endsAt: new Date(String(form.get("endsAt"))).toISOString(), totalBudget: Number(form.get("totalBudget")), playerBudget: Number(form.get("playerBudget")), maxGrants: Number(form.get("maxGrants")), controlPct: Number(form.get("controlPct")), active: true });
  }

  return <div>
    <PageTitle title={t("title")} subtitle={t("subtitle")} actions={manage ? <button className="btn-primary" onClick={() => setOpen((v) => !v)}><Plus size={15} /> {t("new")}</button> : undefined} />
    <ReadOnlyNote />
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label={t("participants")} value={num(list.reduce((s, m) => s + m.participants, 0), locale, chinese)} /><Stat label={t("active")} value={num(list.filter((m) => m.active).length, locale, chinese)} accent /><Stat label={t("grants")} value={num(totalGrants, locale, chinese)} /><Stat label={t("blocked")} value={num(blocked, locale, chinese)} /></div>
    <div className="mb-5 flex gap-2 rounded-xl border border-line bg-panel p-3 text-xs text-muted"><ShieldCheck size={16} className="shrink-0 text-accent" /><span>{t("rgNote")}</span></div>
    {open && <form data-tour="free-missions-create" onSubmit={(e) => { e.preventDefault(); create(new FormData(e.currentTarget)); }} className="card mb-5 grid gap-4 p-5 md:grid-cols-2">
      <div className="md:col-span-2 text-sm font-semibold">{t("new")}</div>
      {locales.map((l) => <Field key={`title-${l}`} label={`${t("titleField")} · ${t(`locale.${l}`)}`}><input required name={`title-${l}`} maxLength={120} className="input w-full" /></Field>)}
      {locales.map((l) => <Field key={`description-${l}`} label={`${t("description")} · ${t(`locale.${l}`)}`}><textarea required name={`description-${l}`} maxLength={600} rows={2} className="input w-full" /></Field>)}
      <Field label={t("taskField")}><select name="task" className="input w-full">{tasks.map((x) => <option key={x} value={x}>{t(`task.${x}`)}</option>)}</select></Field>
      <Field label={t("firstDepositRule")}><label className="flex items-center gap-2 text-sm"><input type="checkbox" name="firstDepositAllowed" />{t("firstDepositRule")}</label></Field>
      <Field label={t("bonus")}><select required name="bonusId" className="input w-full">{activeBonuses.map((b: Bonus) => <option key={b.id} value={b.id}>{b.name} · {b.value} ({b.amount} {b.amountCurrency})</option>)}</select></Field>
      <Field label={t("startsAt")}><input required type="datetime-local" name="startsAt" className="input w-full" /></Field>
      <Field label={t("endsAt")}><input required type="datetime-local" name="endsAt" className="input w-full" /></Field>
      <Field label={t("totalBudget")}><div data-tour="free-missions-limits"><input required type="number" name="totalBudget" min="0" step="0.01" className="input w-full" /></div></Field>
      <Field label={t("playerBudget")}><input required type="number" name="playerBudget" min="0" step="0.01" className="input w-full" /></Field>
      <Field label={t("maxGrants")}><input required type="number" name="maxGrants" min="1" step="1" className="input w-full" /></Field>
      <Field label={t("controlPct")}><input required type="number" name="controlPct" min="0" max="50" defaultValue="10" step="0.1" className="input w-full" /></Field>
      {!activeBonuses.length && <p className="md:col-span-2 text-sm text-danger">{t("bonus")} — {t("empty")}</p>}
      {mutation.isError && <p className="md:col-span-2 text-sm text-danger">{t("error")}</p>}
      <div className="md:col-span-2 flex justify-end"><button className="btn-primary" disabled={mutation.isPending || !activeBonuses.length}><Gift size={15} /> {t("save")}</button></div>
    </form>}
    {missionQ.error && <QueryError error={missionQ.error} />}
    {!missionQ.isLoading && !list.length && <div className="rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">{t("empty")}</div>}
    <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">{list.map((m) => <article key={m.id} className="card flex flex-col gap-4 p-5">
      <div className="flex items-start justify-between gap-3"><div><h2 className="font-semibold">{m.title[locale] ?? m.title["pt-BR"]}</h2><p className="mt-1 text-xs text-muted">{t(`task.${m.task}`)}</p></div>{manage ? <button className="btn-ghost px-2 py-1 text-xs" disabled={toggleMission.isPending} onClick={() => toggleMission.mutate({ id: m.id, active: !m.active })}>{m.active ? t("pause") : t("resume")}</button> : <span className={`rounded-full px-2 py-1 text-xs ${m.active ? "bg-green-500/10 text-green-600" : "bg-panel2 text-muted"}`}>{m.active ? t("active") : "—"}</span>}</div>
      <p className="text-sm text-muted">{m.description[locale] ?? m.description["pt-BR"]}</p>
      <p className="text-xs"><span className="text-muted">{t("bonus")}:</span> {m.bonusName} · {m.bonusValue}</p>
      <div className="grid grid-cols-2 gap-2 text-xs"><div className="rounded-lg bg-panel2 p-2"><div className="font-semibold">{num(m.treatedCompleted, locale, chinese)} / {num(Math.max(0, m.participants - m.controls), locale, chinese)} · {percent(m.participants > m.controls ? m.treatedCompleted / (m.participants - m.controls) : null, locale)}</div><div className="text-muted">{t("treatedCompleted")}</div></div><div className="rounded-lg bg-panel2 p-2"><div className="font-semibold">{num(m.controlCompleted, locale, chinese)} / {num(m.controls, locale, chinese)} · {percent(m.controls ? m.controlCompleted / m.controls : null, locale)}</div><div className="text-muted">{t("controlCompleted")}</div></div><div className="rounded-lg bg-panel2 p-2"><div className="font-semibold">{num(m.grants, locale, chinese)} / {num(m.maxGrants, locale, chinese)}</div><div className="text-muted">{t("grants")}</div></div><div className="rounded-lg bg-panel2 p-2"><div className="font-semibold">{num(m.blocked, locale, chinese)}</div><div className="text-muted">{t("blocked")}</div></div></div>
      <div className="mt-auto flex justify-between border-t border-line pt-3 text-xs"><span className="text-muted">{dateValue(m.startsAt)} – {dateValue(m.endsAt)}</span><span className="font-semibold">{money(Number(m.spent), m.bonusCurrency ?? "BRL", locale, { chinese })} / {money(Number(m.totalBudget), m.bonusCurrency ?? "BRL", locale, { chinese })}</span></div>
    </article>)}</div>
  </div>;
}
