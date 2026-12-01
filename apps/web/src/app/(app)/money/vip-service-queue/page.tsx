"use client";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { PageTitle, Skeleton } from "@/components/ui";
import { Field, Pill, QueryError, useBrandFilter } from "@/components/p2";
import { useApp } from "@/components/providers";
import { vipServiceQueueApi, type VipServiceItem } from "@/lib/data/vip-service-queue";

export default function VipServiceQueuePage() {
  const t = useTranslations("vipServiceQueue");
  const brandId = useBrandFilter();
  const { locale, user } = useApp();
  const qc = useQueryClient();
  const [hours, setHours] = useState({ ouro: 1, diamante: 1 });
  const [playerId, setPlayerId] = useState("");
  const [ticketTitle, setTicketTitle] = useState("");
  const [message, setMessage] = useState("");
  const q = useQuery({ queryKey: ["vip-service-queue", brandId], queryFn: () => vipServiceQueueApi.list({ brandId: brandId || undefined }), refetchInterval: 60_000 });
  const settings = useQuery({ queryKey: ["vip-service-sla", brandId], queryFn: () => vipServiceQueueApi.settings(brandId!), enabled: !!brandId && brandId !== "all" });
  useEffect(() => { if (settings.data) setHours(settings.data); }, [settings.data]);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["vip-service-queue"] }); qc.invalidateQueries({ queryKey: ["vip-service-sla"] }); };
  const update = useMutation({ mutationFn: (x: { item: VipServiceItem; body: { status?: string; owner?: string | null; resolution?: string | null } }) => vipServiceQueueApi.update(x.item, x.body), onSuccess: () => { setMessage(t("saved")); refresh(); }, onError: () => setMessage(t("error")) });
  const sla = useMutation({ mutationFn: () => vipServiceQueueApi.putSettings(brandId!, hours), onSuccess: () => setMessage(t("slaSaved")), onError: () => setMessage(t("error")) });
  const create = useMutation({ mutationFn: () => { const p = q.data?.vipPlayers.find((x) => x.id === playerId); if (!p) throw new Error("player"); return vipServiceQueueApi.create({ brandId: p.brandId, playerId: p.id, title: ticketTitle }); }, onSuccess: () => { setMessage(t("created")); setPlayerId(""); setTicketTitle(""); refresh(); }, onError: () => setMessage(t("error")) });
  const date = (s: string) => new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(new Date(s));
  return <div className="space-y-5">
    <PageTitle title={t("titleA")} accent={t("titleB")} subtitle={t("subtitle")} />
    <p className="rounded-xl border border-blue-400/30 bg-blue-400/10 p-3 text-sm text-blue-100">{t("priorityRule")}</p>
    {brandId && brandId !== "all" && user.permissions.includes("settings.manage") && <div className="card flex flex-wrap items-end gap-3 p-4">
      <Field label={t("slaGold")} hint={t("slaHint")}><input className="input w-28" type="number" min={1} max={720} value={hours.ouro} onChange={(e) => setHours({ ...hours, ouro: Number(e.target.value) })} /></Field>
      <Field label={t("slaDiamond")}><input className="input w-28" type="number" min={1} max={720} value={hours.diamante} onChange={(e) => setHours({ ...hours, diamante: Number(e.target.value) })} /></Field>
      <button className="btn-primary" onClick={() => sla.mutate()} disabled={sla.isPending}>{t("saveSla")}</button>
    </div>}
    <div className="card flex flex-wrap items-end gap-3 p-4">
      <Field label={t("player")}><select className="input min-w-64" value={playerId} onChange={(e) => setPlayerId(e.target.value)}><option value="">{t("selectPlayer")}</option>{(q.data?.vipPlayers ?? []).map((p) => <option key={p.id} value={p.id}>{p.name || p.id} · {p.valueTier ?? t("earlyWhale")}</option>)}</select></Field>
      <Field label={t("request")}><input className="input min-w-64" maxLength={240} value={ticketTitle} onChange={(e) => setTicketTitle(e.target.value)} placeholder={t("requestHint")} /></Field>
      <button className="btn-secondary" onClick={() => create.mutate()} disabled={!playerId || !ticketTitle.trim() || create.isPending}>{t("createTicket")}</button>
      {message && <span role="status" className="text-sm text-muted">{message}</span>}
    </div>
    {q.isLoading ? <Skeleton /> : q.isError ? <QueryError error={q.error} /> : !q.data?.items.length ? <div className="card p-8 text-center text-muted">{t("empty")}</div> : <div className="space-y-3">{q.data.items.map((item) => {
      const overdue = new Date(item.dueAt).getTime() <= Date.now();
      const dueSoon = !overdue && new Date(item.dueAt).getTime() - Date.now() <= 15 * 60_000;
      return <article key={item.id} className="card flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0 space-y-1"><div className="flex flex-wrap items-center gap-2"><strong>{item.playerName || t("playerUnknown")}</strong><Pill tone={overdue ? "red" : dueSoon ? "yellow" : "blue"}>{overdue ? t("overdue") : dueSoon ? t("dueSoon") : t(`status.${item.status}`)}</Pill><Pill tone="blue">{item.valueTier || (item.earlyWhale ? t("earlyWhale") : "VIP")}</Pill><span className="text-xs text-muted">{item.brandName}</span></div>
          <div className="text-sm">{item.kind === "payment" ? t(`payment.${item.paymentKind ?? "unknown"}`) : item.title} · {t(`situation.${item.accountSituation}`)}</div>
          <div className="text-xs text-muted">{t("waitingSince")}: {date(item.createdAt)} · {t("due")}: {date(item.dueAt)} · {item.owner ? `${t("owner")}: ${item.owner}` : t("unassigned")}</div>
          {item.selfExcluded || item.rgLevel >= 2 ? <div className="text-xs font-medium text-yellow-200">{t("rgNote")}</div> : null}
          {item.resolution && <div className="text-xs text-muted">{t("resolution")}: {item.resolution}</div>}
        </div><div className="flex shrink-0 gap-2">{item.status === "open" && <button className="btn-secondary" disabled={update.isPending} onClick={() => update.mutate({ item, body: { status: "in_progress", owner: user.name || user.email || user.id } })}>{t("assign")}</button>}{(item.status === "open" || item.status === "in_progress") && <button className="btn-primary" disabled={update.isPending} onClick={() => { const resolution = window.prompt(t("resolutionPrompt")); if (resolution?.trim()) update.mutate({ item, body: { status: "resolved", resolution: resolution.trim() } }); }}>{t("resolve")}</button>}</div>
      </article>;
    })}</div>}
  </div>;
}
