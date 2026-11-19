import { Injectable, Logger } from "@nestjs/common";
import nodemailer, { type Transporter } from "nodemailer";
import { config } from "../config.js";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * Envio de e-mail (codigo de verificacao do teste gratis).
 *  smtp: SMTP_URL (ex.: smtps://usuario:senha@smtp.exemplo.com:465)
 *  log: so registra que enviou (dev) — o codigo aparece no log do servidor
 *  memory: guarda na memoria (testes)
 */
@Injectable()
export class MailService {
  private readonly log = new Logger("Mail");
  private transporter: Transporter | null = null;
  /** Caixa de saida em memoria (testes). */
  static readonly outbox: MailMessage[] = [];

  async send(m: MailMessage): Promise<void> {
    if (config.mailTransport === "memory") {
      MailService.outbox.push(m);
      return;
    }
    if (config.mailTransport === "log") {
      this.log.log(`[e-mail para ${m.to}] ${m.subject}\n${m.text}`);
      return;
    }
    if (!config.smtpUrl) throw new Error("SMTP_URL nao configurada");
    this.transporter ??= nodemailer.createTransport(config.smtpUrl);
    await this.transporter.sendMail({ from: config.mailFrom, to: m.to, subject: m.subject, text: m.text });
  }
}
