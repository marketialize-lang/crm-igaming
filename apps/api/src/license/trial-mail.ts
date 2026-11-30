/** Modelos de e-mail do teste gratis nos 4 idiomas: codigo, lembrete de 24 h, lembrete de 3 h, fim do teste, ja usou o teste. */
import type { MailMessage } from "../common/mail.service.js";
import { config } from "../config.js";

type Lang = "pt-BR" | "en" | "zh-CN" | "es";
export type TrialMail = "code" | "account_exists" | "already_used" | "reminder_24h" | "reminder_3h" | "expired";

const lang = (l: string | null | undefined): Lang => (l === "en" || l === "zh-CN" || l === "es" ? l : "pt-BR");

const T: Record<TrialMail, Record<Lang, { subject: string; text: string }>> = {
  code: {
    "pt-BR": { subject: "Seu codigo de verificacao", text: "Codigo: {code} (vale por {minutes} minutos)" },
    en: { subject: "Your verification code", text: "Code: {code} (valid for {minutes} minutes)" },
    "zh-CN": { subject: "您的验证码", text: "验证码：{code}（{minutes} 分钟内有效）" },
    es: { subject: "Su código de verificación", text: "Código: {code} (válido por {minutes} minutos)" },
  },
  account_exists: {
    "pt-BR": { subject: "Seu codigo de verificacao", text: "Este e-mail ja tem uma conta. Faca login." },
    en: { subject: "Your verification code", text: "This e-mail already has an account. Please sign in." },
    "zh-CN": { subject: "您的验证码", text: "此邮箱已有账户，请直接登录。" },
    es: { subject: "Su código de verificación", text: "Este correo ya tiene una cuenta. Inicie sesión." },
  },
  already_used: {
    "pt-BR": { subject: "Teste gratis", text: "Este e-mail ja usou o teste gratis. Para continuar, fale com a gente: {contact}" },
    en: { subject: "Free trial", text: "This e-mail has already used the free trial. To continue, talk to us: {contact}" },
    "zh-CN": { subject: "免费试用", text: "此邮箱已使用过免费试用。如需继续，请联系我们：{contact}" },
    es: { subject: "Prueba gratis", text: "Este correo ya usó la prueba gratis. Para continuar, hable con nosotros: {contact}" },
  },
  reminder_24h: {
    "pt-BR": { subject: "Seu teste termina em até 24 horas", text: "Seu teste gratis termina em até 24 horas ({endsAt}). Quer continuar? Fale com a gente: {contact}" },
    en: { subject: "Your trial ends within 24 hours", text: "Your free trial ends within 24 hours ({endsAt}). Want to keep going? Talk to us: {contact}" },
    "zh-CN": { subject: "试用将在 24 小时内结束", text: "您的免费试用将在 24 小时内结束（{endsAt}）。想继续使用？请联系我们：{contact}" },
    es: { subject: "Su prueba termina en un máximo de 24 horas", text: "Su prueba gratis termina en un máximo de 24 horas ({endsAt}). ¿Quiere continuar? Hable con nosotros: {contact}" },
  },
  reminder_3h: {
    "pt-BR": { subject: "Seu teste termina em até 3 horas", text: "Seu teste gratis termina em até 3 horas ({endsAt}). Fale com a gente para nao perder a configuracao: {contact}" },
    en: { subject: "Your trial ends within 3 hours", text: "Your free trial ends within 3 hours ({endsAt}). Talk to us so you don't lose your setup: {contact}" },
    "zh-CN": { subject: "试用将在 3 小时内结束", text: "您的免费试用将在 3 小时内结束（{endsAt}）。请联系我们以保留您的配置：{contact}" },
    es: { subject: "Su prueba termina en un máximo de 3 horas", text: "Su prueba gratis termina en un máximo de 3 horas ({endsAt}). Hable con nosotros para no perder su configuración: {contact}" },
  },
  expired: {
    "pt-BR": { subject: "Seu teste terminou", text: "Seu teste gratis terminou. O acesso fica somente leitura ate {purgeAt} para exportar seus dados; depois tudo e apagado. Fale com a gente: {contact}" },
    en: { subject: "Your trial has ended", text: "Your free trial has ended. Access is read-only until {purgeAt} so you can export your data; then everything is deleted. Talk to us: {contact}" },
    "zh-CN": { subject: "您的试用已结束", text: "您的免费试用已结束。在 {purgeAt} 之前为只读，可导出数据；之后所有数据将被删除。联系我们：{contact}" },
    es: { subject: "Su prueba terminó", text: "Su prueba gratis terminó. El acceso queda en solo lectura hasta {purgeAt} para exportar sus datos; después se borra todo. Hable con nosotros: {contact}" },
  },
};

export function trialMail(kind: TrialMail, to: string, locale: string | null | undefined, vars: Record<string, string | number> = {}): MailMessage {
  const t = T[kind][lang(locale)];
  const all: Record<string, string | number> = { contact: process.env.TRIAL_CONTACT ?? config.publicBaseUrl, ...vars };
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in all ? String(all[k]) : m));
  return { to, subject: fill(t.subject), text: fill(t.text) };
}
