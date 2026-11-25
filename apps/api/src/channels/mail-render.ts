import { render } from "../automation/outbound.service.js";

export const EMAIL_LOCALES = ["pt-BR", "en", "zh-CN", "es"] as const;

export interface EmailLocaleContent {
  subject: string;
  /** HTML da casa (variaveis {nome} etc. entram ESCAPADAS). */
  html?: string;
  /** Texto puro; sem `html`, o e-mail em HTML e gerado a partir dele. */
  text?: string;
}
export type EmailContent = Record<string, EmailLocaleContent>;

export const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const FOOTERS: Record<string, (brand: string, url: string) => { text: string; html: string }> = {
  "pt-BR": (brand, url) => ({
    text: `Você recebe este e-mail porque tem cadastro em ${brand}. Para não receber mais e-mails de marketing, cancele a inscrição: ${url}`,
    html: `Você recebe este e-mail porque tem cadastro em ${escapeHtml(brand)}. Para não receber mais e-mails de marketing, <a href="${url}">cancele a inscrição</a>.`,
  }),
  en: (brand, url) => ({
    text: `You are receiving this email because you have an account with ${brand}. To stop receiving marketing emails, unsubscribe: ${url}`,
    html: `You are receiving this email because you have an account with ${escapeHtml(brand)}. To stop receiving marketing emails, <a href="${url}">unsubscribe</a>.`,
  }),
  "zh-CN": (brand, url) => ({
    text: `您收到此邮件是因为您在 ${brand} 拥有账户。如不想再收到营销邮件，请取消订阅：${url}`,
    html: `您收到此邮件是因为您在 ${escapeHtml(brand)} 拥有账户。如不想再收到营销邮件，请<a href="${url}">取消订阅</a>。`,
  }),
  es: (brand, url) => ({
    text: `Recibe este correo porque tiene una cuenta en ${brand}. Para dejar de recibir correos de marketing, cancele la suscripción: ${url}`,
    html: `Recibe este correo porque tiene una cuenta en ${escapeHtml(brand)}. Para dejar de recibir correos de marketing, <a href="${url}">cancele la suscripción</a>.`,
  }),
};

export function footerLocale(locale: string): keyof typeof FOOTERS {
  const l = locale.toLowerCase();
  if (l.startsWith("zh")) return "zh-CN";
  if (l.startsWith("en")) return "en";
  if (l.startsWith("es")) return "es";
  return "pt-BR";
}

/** Texto puro -> HTML seguro (escapa, transforma URLs em links e quebras de linha em <br>). */
export function textToHtml(text: string): string {
  return escapeHtml(text)
    .replace(/(https?:\/\/[^\s<]+)/g, (u) => `<a href="${u}">${u}</a>`)
    .replace(/\r?\n/g, "<br>\n");
}

/** Textos das paginas de descadastro (GET/POST /e/u/:token). */
export const UNSUB_PAGE: Record<string, { title: string; ask: string; button: string; done: string }> = {
  "pt-BR": { title: "Cancelar inscrição", ask: "Deseja deixar de receber e-mails de marketing?", button: "Sim, cancelar inscrição", done: "Pronto. Você não receberá mais e-mails de marketing." },
  en: { title: "Unsubscribe", ask: "Do you want to stop receiving marketing emails?", button: "Yes, unsubscribe", done: "Done. You will no longer receive marketing emails." },
  "zh-CN": { title: "取消订阅", ask: "您要停止接收营销邮件吗？", button: "是，取消订阅", done: "已完成。您将不再收到营销邮件。" },
  es: { title: "Cancelar suscripción", ask: "¿Desea dejar de recibir correos de marketing?", button: "Sí, cancelar suscripción", done: "Listo. Ya no recibirá correos de marketing." },
};

export interface BuiltEmail { subject: string; text: string; html: string }

/**
 * Monta o e-mail final: variaveis, rodape de descadastro OBRIGATORIO (sempre anexado, no idioma do e-mail) e pixel de abertura.
 * `vars.unsubscribe_url` tambem fica disponivel para o modelo posicionar o link onde quiser.
 */
export function buildEmail(p: { content: EmailLocaleContent; locale: string; vars: Record<string, string>; brandName: string; unsubscribeUrl: string; openPixelUrl?: string }): BuiltEmail {
  const vars = { ...p.vars, unsubscribe_url: p.unsubscribeUrl };
  const subject = render(p.content.subject, vars).replace(/[\r\n]+/g, " ").trim();
  const text = render(p.content.text ?? stripHtml(p.content.html ?? ""), vars);
  const escVars = Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, k === "link" || k === "unsubscribe_url" ? v : escapeHtml(v)]));
  const bodyHtml = p.content.html ? render(p.content.html, escVars) : textToHtml(text);
  const f = FOOTERS[footerLocale(p.locale)]!(p.brandName, p.unsubscribeUrl);
  const html =
    `<!doctype html><html><body>${bodyHtml}<hr style="border:0;border-top:1px solid #ddd;margin:24px 0">` +
    `<p style="font-size:12px;color:#777">${f.html}</p>${p.openPixelUrl ? `<img src="${p.openPixelUrl}" width="1" height="1" alt="" style="display:none">` : ""}</body></html>`;
  return { subject, text: `${text}\n\n--\n${f.text}`, html };
}

function stripHtml(h: string): string {
  return h.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}
