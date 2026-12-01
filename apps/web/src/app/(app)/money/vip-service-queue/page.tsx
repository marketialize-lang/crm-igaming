"use client";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Modal, PageTitle, Skeleton } from "@/components/ui";
import { Field, Pill, QueryError, useBrandFilter } from "@/components/p2";
import { useApp } from "@/components/providers";
import { ApiRequestError } from "@/lib/data/types";
import { aiApi } from "@/lib/data/ai";
import { vipServiceQueueApi, type VipOfferChannel, type VipServiceItem } from "@/lib/data/vip-service-queue";

type VipOfferStatus = "sugerida" | "executada" | "bloqueada" | "rejeitada";
type VipOfferAction = { id: string; status: VipOfferStatus; channel: VipOfferChannel; title: string; text: string; result?: { reason?: string } };
const offerReasonKey = (reason?: string) => ({
  jogo_responsavel: "responsibleGaming",
  autoexcluido: "selfExcluded",
  limite_diario: "dailyLimit",
  opt_out: "optOut",
  sem_opt_in: "consent",
}[reason ?? ""] ?? "other");
function readOfferActions(raw: string | null): Record<string, VipOfferAction> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, value]) => {
      const item = value as Partial<VipOfferAction>;
      return typeof item.id === "string" && typeof item.title === "string" && typeof item.text === "string" &&
        ["whatsapp", "email", "sms"].includes(item.channel ?? "") &&
        ["sugerida", "executada", "bloqueada", "rejeitada"].includes(item.status ?? "");
    })) as Record<string, VipOfferAction>;
  } catch { return {}; }
}

export default function VipServiceQueuePage() {
  const t = useTranslations("vipServiceQueue");
  const brandId = useBrandFilter();
  const { locale, user } = useApp();
  const qc = useQueryClient();
  const [hours, setHours] = useState({ ouro: 1, diamante: 1 });
  const [playerId, setPlayerId] = useState("");
  const [ticketTitle, setTicketTitle] = useState("");
  const [message, setMessage] = useState("");
  const [offerFor, setOfferFor] = useState<VipServiceItem | null>(null);
  const [offerChannel, setOfferChannel] = useState<VipOfferChannel>("whatsapp");
  const [offerTitle, setOfferTitle] = useState("");
  const [offerText, setOfferText] = useState("");
  const [offerError, setOfferError] = useState("");
  const [offerActions, setOfferActions] = useState<Record<string, VipOfferAction>>({});
  const [offerCacheUser, setOfferCacheUser] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["vip-service-queue", brandId], queryFn: () => vipServiceQueueApi.list({ brandId: brandId || undefined }), refetchInterval: 60_000 });
  const settings = useQuery({ queryKey: ["vip-service-sla", brandId], queryFn: () => vipServiceQueueApi.settings(brandId!), enabled: !!brandId && brandId !== "all" });
  useEffect(() => { if (settings.data) setHours(settings.data); }, [settings.data]);
  useEffect(() => {
    let cached: Record<string, VipOfferAction> = {};
    try { cached = readOfferActions(window.sessionStorage.getItem(`vip-service-queue-offers:${user.id}`)); } catch { /* session storage may be unavailable */ }
    setOfferActions(cached);
    setOfferCacheUser(user.id);
  }, [user.id]);
  useEffect(() => {
    if (offerCacheUser !== user.id) return;
    try { window.sessionStorage.setItem(`vip-service-queue-offers:${user.id}`, JSON.stringify(offerActions)); } catch { /* session storage may be unavailable */ }
  }, [offerActions, offerCacheUser, user.id]);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["vip-service-queue"] }); qc.invalidateQueries({ queryKey: ["vip-service-sla"] }); };
  const update = useMutation({ mutationFn: (x: { item: VipServiceItem; body: { status?: string; owner?: string | null; resolution?: string | null } }) => vipServiceQueueApi.update(x.item, x.body), onSuccess: () => { setMessage(t("saved")); refresh(); }, onError: () => setMessage(t("error")) });
  const sla = useMutation({ mutationFn: () => vipServiceQueueApi.putSettings(brandId!, hours), onSuccess: () => setMessage(t("slaSaved")), onError: () => setMessage(t("error")) });
  const create = useMutation({ mutationFn: () => { const p = q.data?.vipPlayers.find((x) => x.id === playerId); if (!p) throw new Error("player"); return vipServiceQueueApi.create({ brandId: p.brandId, playerId: p.id, title: ticketTitle }); }, onSuccess: () => { setMessage(t("created")); setPlayerId(""); setTicketTitle(""); refresh(); }, onError: () => setMessage(t("error")) });
  const offer = useMutation({
    mutationFn: async (input: { item: VipServiceItem; channel: VipOfferChannel; title: string; text: string }) => ({ ...input, action: await vipServiceQueueApi.offer(input.item.id, { channel: input.channel, title: input.title, text: input.text }) }),
    onSuccess: ({ item, channel, title, text, action }) => {
      setOfferActions((current) => ({ ...current, [item.id]: { id: action.id, status: action.status, channel, title, text } }));
      setOfferError("");
      refresh();
    },
    onError: (error) => {
      if (error instanceof ApiRequestError && error.code === "vip_offer_blocked") {
        const details = error.details as { reason?: string } | undefined;
        setOfferError(details?.reason === "responsible_gaming" ? t("offerBlocked.rg") : t("offerBlocked.consent"));
      } else setOfferError(t("error"));
    },
  });
  const decideOffer = useMutation({
    mutationFn: (input: { workId: string; actionId: string; decision: "approve" | "reject" }) => input.decision === "approve" ? aiApi.approve(input.actionId) : aiApi.reject(input.actionId),
    onSuccess: (result, input) => {
      setOfferActions((current) => {
        const action = current[input.workId];
        return action ? { ...current, [input.workId]: { ...action, status: result.status as VipOfferStatus, result: result.result as { reason?: string } | undefined } } : current;
      });
      setOfferError("");
    },
    onError: () => setOfferError(t("offerDecisionError")),
  });
  const hasRgOfferBlock = (item: VipServiceItem) => item.selfExcluded || item.rgLevel >= 2 || item.offerBlockedByResponsibleGaming;
  const channelHasConsent = (item: VipServiceItem, channel: VipOfferChannel) => channel === "whatsapp" ? item.whatsappConsent : channel === "email" ? item.emailConsent : item.smsConsent;
  const openOffer = (item: VipServiceItem) => {
    const existing = offerActions[item.id];
    const defaultChannel: VipOfferChannel = item.whatsappConsent ? "whatsapp" : item.emailConsent ? "email" : item.smsConsent ? "sms" : "whatsapp";
    setOfferFor(item);
    setOfferChannel(existing?.channel ?? defaultChannel);
    setOfferTitle(existing?.title ?? "");
    setOfferText(existing?.text ?? "");
    setOfferError("");
  };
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
        </div><div className="flex shrink-0 flex-wrap items-center gap-2">{offerActions[item.id] && <><Pill tone={offerActions[item.id].status === "sugerida" ? "yellow" : offerActions[item.id].status === "executada" ? "green" : "orange"}>{t(`offerActionStatus.${offerActions[item.id].status}`)}</Pill><button className="btn-secondary" onClick={() => openOffer(item)}>{t("reviewOffer")}</button></>}{!offerActions[item.id] && (item.status === "open" || item.status === "in_progress") && user.permissions.includes("players.write") && <button className="btn-secondary" onClick={() => openOffer(item)}>{t("proposeOffer")}</button>}{item.status === "open" && <button className="btn-secondary" disabled={update.isPending} onClick={() => update.mutate({ item, body: { status: "in_progress", owner: user.name || user.email || user.id } })}>{t("assign")}</button>}{(item.status === "open" || item.status === "in_progress") && <button className="btn-primary" disabled={update.isPending} onClick={() => { const resolution = window.prompt(t("resolutionPrompt")); if (resolution?.trim()) update.mutate({ item, body: { status: "resolved", resolution: resolution.trim() } }); }}>{t("resolve")}</button>}</div>
      </article>;
    })}</div>}
    <Modal open={!!offerFor} onClose={() => { if (!offer.isPending && !decideOffer.isPending) setOfferFor(null); }} title={t("offerTitle")} wide>
      {offerFor && <div className="space-y-4">
        <p className="text-sm text-muted">{t("offerIntro", { player: offerFor.playerName || t("playerUnknown") })}</p>
        <div className="rounded-xl border border-blue-400/30 bg-blue-400/10 p-3 text-sm text-blue-100">{t("offerApprovalNote")}</div>
        {offerActions[offerFor.id] ? <div className="space-y-3 rounded-xl border border-line p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><strong>{offerActions[offerFor.id].title}</strong><Pill tone={offerActions[offerFor.id].status === "sugerida" ? "yellow" : offerActions[offerFor.id].status === "executada" ? "green" : "orange"}>{t(`offerActionStatus.${offerActions[offerFor.id].status}`)}</Pill></div>
          <p className="whitespace-pre-wrap text-sm">{offerActions[offerFor.id].text}</p>
          {offerActions[offerFor.id].status === "sugerida" ? <p className="text-xs text-muted">{t("offerPendingApproval")}</p> : null}
          {offerActions[offerFor.id].status === "bloqueada" && <p role="status" className="text-sm text-yellow-200">{t("offerActionBlocked", { reason: t(`offerActionReason.${offerReasonKey(offerActions[offerFor.id].result?.reason)}`) })}</p>}
          {offerActions[offerFor.id].status === "executada" && <p role="status" className="text-sm text-green-200">{t("offerActionQueued")}</p>}
          {offerActions[offerFor.id].status === "rejeitada" && <p role="status" className="text-sm text-muted">{t("offerActionRejected")}</p>}
          {offerError && <p role="alert" className="text-sm text-red-200">{offerError}</p>}
          {offerActions[offerFor.id].status === "sugerida" && user.permissions.includes("players.write") && <div className="flex flex-wrap justify-end gap-2">
            <button className="btn-ghost" onClick={() => decideOffer.mutate({ workId: offerFor.id, actionId: offerActions[offerFor.id].id, decision: "reject" })} disabled={decideOffer.isPending}>{t("rejectOffer")}</button>
            <button className="btn-primary" onClick={() => decideOffer.mutate({ workId: offerFor.id, actionId: offerActions[offerFor.id].id, decision: "approve" })} disabled={decideOffer.isPending}>{decideOffer.isPending ? t("decidingOffer") : t("approveOffer")}</button>
          </div>}
        </div> : <>
        <div className="grid gap-2 rounded-xl border border-line p-3 text-sm sm:grid-cols-2">
          <div className={hasRgOfferBlock(offerFor) ? "text-red-200" : "text-green-200"}>{t(hasRgOfferBlock(offerFor) ? "offerCheck.rgBlocked" : "offerCheck.rgClear")}</div>
          <div className={offerFor.whatsappConsent ? "text-green-200" : "text-yellow-200"}>{t(offerFor.whatsappConsent ? "offerCheck.whatsappAllowed" : "offerCheck.whatsappBlocked")}</div>
          <div className={offerFor.emailConsent ? "text-green-200" : "text-yellow-200"}>{t(offerFor.emailConsent ? "offerCheck.emailAllowed" : "offerCheck.emailBlocked")}</div>
          <div className={offerFor.smsConsent ? "text-green-200" : "text-yellow-200"}>{t(offerFor.smsConsent ? "offerCheck.smsAllowed" : "offerCheck.smsBlocked")}</div>
          <div className="text-muted">{t("offerCheck.limitPending")}</div>
        </div>
        <Field label={t("offerChannel")}>
          <select className="input w-full" value={offerChannel} onChange={(e) => { setOfferChannel(e.target.value as VipOfferChannel); setOfferError(""); }}>
            <option value="whatsapp">WhatsApp · {t(offerFor.whatsappConsent ? "offerCheck.consentGranted" : "offerCheck.consentMissing")}</option>
            <option value="email">{t("offerEmail")} · {t(offerFor.emailConsent ? "offerCheck.consentGranted" : "offerCheck.consentMissing")}</option>
            <option value="sms">SMS · {t(offerFor.smsConsent ? "offerCheck.consentGranted" : "offerCheck.consentMissing")}</option>
          </select>
        </Field>
        <Field label={t("offerName")}><input className="input w-full" maxLength={120} value={offerTitle} onChange={(e) => setOfferTitle(e.target.value)} /></Field>
        <Field label={t("offerMessage")}><textarea className="input min-h-28 w-full resize-y" maxLength={2000} value={offerText} onChange={(e) => setOfferText(e.target.value)} /></Field>
        {offerError && <p role="alert" className="text-sm text-red-200">{offerError}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button className="btn-ghost" onClick={() => setOfferFor(null)} disabled={offer.isPending}>{t("cancel")}</button>
          <button className="btn-primary" onClick={() => offer.mutate({ item: offerFor, channel: offerChannel, title: offerTitle.trim(), text: offerText.trim() })} disabled={offer.isPending || hasRgOfferBlock(offerFor) || !channelHasConsent(offerFor, offerChannel) || !offerTitle.trim() || !offerText.trim()}>{offer.isPending ? t("submittingOffer") : t("sendForApproval")}</button>
        </div>
        </>}
      </div>}
    </Modal>
  </div>;
}
