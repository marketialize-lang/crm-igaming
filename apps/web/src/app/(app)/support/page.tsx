"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, LifeBuoy, Send, XCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { PageTitle } from "@/components/ui";
import { supportApi, type SupportInfo, type SupportTicket } from "@/lib/data";
import { dateTime } from "@/lib/format";
import { useApp } from "@/components/providers";
import { WhatsAppIcon } from "@/components/whatsapp-icon";

export default function SupportPage() {
  const t = useTranslations("support");
  const { locale } = useApp();
  const qc = useQueryClient();
  const config = useQuery({ queryKey: ["support"], queryFn: supportApi.get, retry: false });
  const tickets = useQuery({ queryKey: ["support-tickets"], queryFn: supportApi.tickets, retry: false });
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [doctorReport, setDoctorReport] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const create = useMutation({ mutationFn: () => supportApi.createTicket({ subject, description, doctorReport }), onSuccess: async (ticket) => {
    await qc.invalidateQueries({ queryKey: ["support-tickets"] });
    setSubject(""); setDescription(""); setDoctorReport("");
    setFeedback(t("ticketCreated", { id: ticket.id }));
  } });
  const close = useMutation({ mutationFn: (id: string) => supportApi.closeTicket(id), onSuccess: () => qc.invalidateQueries({ queryKey: ["support-tickets"] }) });
  async function readDoctorFile(file?: File) {
    if (!file) return;
    if (file.size > 65_536) { setFeedback(t("reportTooLarge")); return; }
    setDoctorReport(await file.text());
  }
  function contactHref(channel: "whatsapp" | "telegram" | "email", support: SupportInfo, ticket: SupportTicket) {
    const text = `${t("ticketMessage", { id: ticket.id })}\n${ticket.subject}\n${ticket.description}`;
    if (channel === "whatsapp" && support.whatsappUrl) return `${support.whatsappUrl}?text=${encodeURIComponent(text)}`;
    if (channel === "telegram" && support.telegramUrl) return support.telegramUrl;
    if (channel === "email" && support.emailUrl) return `${support.emailUrl}?subject=${encodeURIComponent(`[${ticket.id}] ${ticket.subject}`)}&body=${encodeURIComponent(text)}`;
    return null;
  }
  const support = config.data;
  const channelLinks = (ticket: SupportTicket) => support ? ([
    ["whatsapp", support.whatsapp], ["telegram", support.telegram], ["email", support.email],
  ] as const).filter(([, value]) => !!value).map(([kind]) => ({ kind, href: contactHref(kind, support, ticket) })) : [];
  return <div className="space-y-5">
    <PageTitle title={t("pageTitle")} subtitle={t("pageSubtitle")} />
    <section className="card space-y-4 p-5">
      <h2 className="flex items-center gap-2 font-display text-2xl"><LifeBuoy size={20} className="text-accent" />{t("newTicket")}</h2>
      <p className="text-sm text-muted">{t("privacyNotice")}</p>
      <p className="text-sm">{support?.firstResponseBusinessDays ? t("responseTime", { days: support.firstResponseBusinessDays }) : t("responseTimeUnset")}</p>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <label className="block"><span className="label">{t("subject")}</span><input className="input" value={subject} maxLength={120} required minLength={3} onChange={(e) => setSubject(e.target.value)} /></label>
        <label className="block"><span className="label">{t("description")}</span><textarea className="input min-h-28" value={description} maxLength={5000} required minLength={10} onChange={(e) => setDescription(e.target.value)} /></label>
        <label className="block"><span className="label">{t("doctorReport")}</span><input className="input" type="file" accept=".txt,.log,text/plain" onChange={(e) => readDoctorFile(e.target.files?.[0])} /><span className="mt-1 block text-xs text-muted">{t("doctorReportHint")}</span></label>
        {doctorReport && <div className="flex items-center justify-between rounded-lg border border-line px-3 py-2 text-xs"><span>{t("reportAttached", { chars: doctorReport.length })}</span><button type="button" className="text-muted hover:text-white" onClick={() => setDoctorReport("")} aria-label={t("removeReport")}><XCircle size={16} /></button></div>}
        <button className="btn-primary" type="submit" disabled={create.isPending || subject.trim().length < 3 || description.trim().length < 10}>{create.isPending ? t("sending") : t("openTicket")}</button>
        {create.error && <p role="alert" className="text-sm text-red-300">{create.error instanceof Error ? create.error.message : t("ticketError")}</p>}
        {feedback && <p role="status" className="text-sm text-muted">{feedback}</p>}
      </form>
    </section>
    <section className="card space-y-4 p-5">
      <h2 className="font-display text-2xl">{t("history")}</h2>
      {tickets.isLoading ? <p className="text-sm text-muted">…</p> : tickets.data?.tickets.length ? <div className="space-y-3">{tickets.data.tickets.map((ticket) => <article key={ticket.id} className="rounded-xl border border-line p-4">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold">{ticket.subject}</h3><p className="mt-1 text-xs text-muted">{ticket.id} · {dateTime(ticket.createdAt, locale)}</p></div><span className="rounded-full border border-line px-2 py-1 text-xs">{t(`status.${ticket.status}`)}</span></div>
        <p className="mt-3 whitespace-pre-wrap text-sm text-muted">{ticket.description}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {ticket.doctorReport && <a className="btn-ghost" download={`doctor-${ticket.id}.txt`} href={`data:text/plain;charset=utf-8,${encodeURIComponent(ticket.doctorReport)}`}><Download size={14} />{t("downloadReport")}</a>}
          {channelLinks(ticket).map(({ kind, href }) => href && <a key={kind} className="btn-ghost" href={href} target="_blank" rel="noopener noreferrer">{kind === "whatsapp" ? <WhatsAppIcon size={14} /> : <Send size={14} />}{t(`channel.${kind}`)}</a>)}
          {ticket.status === "open" && <button className="btn-ghost" onClick={() => close.mutate(ticket.id)} disabled={close.isPending}>{t("closeTicket")}</button>}
        </div>
      </article>)}</div> : <p className="text-sm text-muted">{t("noTickets")}</p>}
    </section>
  </div>;
}
