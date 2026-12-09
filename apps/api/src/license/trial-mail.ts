/** Avisos de prazo para avaliações por convite, localizados nos 4 idiomas. */
import type { MailMessage } from "../common/mail.service.js";

type Lang = "pt-BR" | "en" | "zh-CN" | "es";
export type TrialMail = "reminder_24h" | "reminder_3h" | "expired";

const lang = (l: string | null | undefined): Lang => (l === "en" || l === "zh-CN" || l === "es" ? l : "pt-BR");

const T: Record<TrialMail, Record<Lang, { subject: string; text: string }>> = {
  reminder_24h: {
    "pt-BR": { subject: "Sua avaliação termina em até 24 horas", text: "Sua avaliação termina em até 24 horas ({endsAt}). Para solicitar uma extensão, fale com a pessoa responsável pelo convite." },
    en: { subject: "Your evaluation ends within 24 hours", text: "Your evaluation ends within 24 hours ({endsAt}). To request an extension, contact the person who sent your invitation." },
    "zh-CN": { subject: "您的评估将在 24 小时内结束", text: "您的评估将在 24 小时内结束（{endsAt}）。如需延期，请联系邀请您的人。" },
    es: { subject: "Su evaluación termina en un máximo de 24 horas", text: "Su evaluación termina en un máximo de 24 horas ({endsAt}). Para solicitar una extensión, contacte con la persona que le envió la invitación." },
  },
  reminder_3h: {
    "pt-BR": { subject: "Sua avaliação termina em até 3 horas", text: "Sua avaliação termina em até 3 horas ({endsAt}). Os dados ficarão em somente leitura durante o prazo de retenção: {purgeAt}." },
    en: { subject: "Your evaluation ends within 3 hours", text: "Your evaluation ends within 3 hours ({endsAt}). Data will remain read-only during the retention period until {purgeAt}." },
    "zh-CN": { subject: "您的评估将在 3 小时内结束", text: "您的评估将在 3 小时内结束（{endsAt}）。在保留期内，数据将保持只读，直到 {purgeAt}。" },
    es: { subject: "Su evaluación termina en un máximo de 3 horas", text: "Su evaluación termina en un máximo de 3 horas ({endsAt}). Los datos quedarán en solo lectura durante el período de retención hasta {purgeAt}." },
  },
  expired: {
    "pt-BR": { subject: "Sua avaliação foi encerrada", text: "A avaliação foi encerrada. O acesso fica somente leitura até {purgeAt}; então os dados operacionais do tenant serão apagados. O registro administrativo do convite é mantido para métricas." },
    en: { subject: "Your evaluation has ended", text: "The evaluation has ended. Access remains read-only until {purgeAt}; then the tenant's operational data is deleted. The invitation's administrative record is retained for metrics." },
    "zh-CN": { subject: "您的评估已结束", text: "评估已结束。账户将在 {purgeAt} 前保持只读；之后将删除租户的业务数据。邀请管理记录会为统计而保留。" },
    es: { subject: "Su evaluación ha finalizado", text: "La evaluación ha finalizado. El acceso queda en solo lectura hasta {purgeAt}; después se eliminarán los datos operativos del tenant. Se conserva el registro administrativo de la invitación para las métricas." },
  },
};

export function trialMail(kind: TrialMail, to: string, locale: string | null | undefined, vars: Record<string, string | number> = {}): MailMessage {
  const t = T[kind][lang(locale)];
  const all: Record<string, string | number> = { ...vars };
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in all ? String(all[k]) : m));
  return { to, subject: fill(t.subject), text: fill(t.text) };
}
