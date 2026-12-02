import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { Redis } from "ioredis";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { decideOffer } from "../uplift/holdout.js";
import { enqueueFreeRoundsForOffer } from "../uplift/actions.service.js";
import { isPrivateHost, resolveSafeIp } from "../common/net-guard.js";
import nodemailer, { type Transporter } from "nodemailer";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { z } from "zod";
import { normalizePhone } from "@crm/shared";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService, automationOf, type BrandSettingsExt } from "../brands/brands.service.js";
import { LinksService } from "../links/links.service.js";
import { tenantSettings } from "../common/tenant-settings.js";
import { playerTimezone } from "../common/countries.js";
import { now as clockNow } from "../common/clock.js";
import { playerResponsibleBlock } from "../common/player-responsible-gaming.js";
import { ApiException, badRequest, forbidden, iso, notFound } from "../common/http.js";
import { can } from "../auth/permissions.js";
import { sharedHit } from "../common/shared-counter.js";
import { config } from "../config.js";
import {
  OutboundService, ageVerified, endOfLocalDay, isMinor, pickLocale, playerVariables, quietUntil, render, riskLocked, waPolicyOf,
  type QueueMessageInput, type QueueMessageResult, type SourceType, type SuppressionReason,
} from "../automation/outbound.service.js";
import { isPaidChannel, type Channel, type FreeChannel } from "./channel-names.js";
import { SmsService, smsConfigSchema, type SmsCfg } from "./sms/sms.service.js";
import { rateFor } from "./sms/cost.js";
import { smsLength } from "./sms/segments.js";
import { buildEmail, type EmailContent, type EmailLocaleContent } from "./mail-render.js";
import { signEventToken, verifyEventToken } from "./site-token.js";

const HOUR = 3_600_000;
const UUID = /^[0-9a-f-]{36}$/i;

export { CHANNEL_NAMES, channelsSchema, type Channel, type FreeChannel } from "./channel-names.js";
export const FREE_CHANNELS: readonly FreeChannel[] = ["webpush", "popup", "email", "inbox"];
export { smsConfigSchema };

/** Pop-up so e candidato a quem foi visto no site nestes dias. */
export const POPUP_PRESENCE_DAYS = 30;
export const PUSH_MAX_FAILURES = 5;
const PUSH_CONCURRENCY = 4;

/** Motivos que so dizem "este canal nao serve para esta pessoa": o proximo canal da lista e tentado. */
const CHANNEL_LEVEL = new Set<SuppressionReason>(["sem_email", "sem_push", "sem_presenca_site", "canal_desativado", "opt_out", "sem_opt_in", "sem_celular", "atendimento_aberto", "sem_preco_sms"]);

// ------------------------------------------------------------------ transportes (trocaveis nos testes)

export interface MailJob {
  from: string; to: string; subject: string; text: string; html: string; headers: Record<string, string>; replyTo?: string;
  image?: Buffer;
  /** SMTP proprio da casa; null = SMTP global da instancia. */
  smtp: { host: string; port: number; secure: boolean; user?: string; pass?: string } | null;
}
export interface PushTarget { endpoint: string; keys: { p256dh: string; auth: string } }
export interface PushOptions { ttl: number; urgency: "low" | "normal" | "high" }
export interface Vapid { subject: string; publicKey: string; privateKey: string }

const transporters = new Map<string, Transporter>();
export async function defaultSendMail(job: MailJob): Promise<{ accepted: boolean; id?: string }> {
  if (config.mailTransport === "memory") {
    channelTransports.outbox.push(job);
    return { accepted: true, id: `memory-${channelTransports.outbox.length}` };
  }
  if (config.mailTransport === "log") {
    new Logger("ChannelMail").log(`[e-mail para ${job.to}] ${job.subject}`);
    return { accepted: true };
  }
  // V11-4: resolve TODOS os enderecos AGORA, valida e conecta no IP verificado (sem janela para rebinding).
  let ip: string | undefined;
  if (job.smtp && (config.isProd || process.env.SMTP_ALLOW_PRIVATE !== "1")) {
    ip = await resolveSafeIp(job.smtp.host).catch(() => { throw new Error("servidor SMTP indisponivel"); });
  }
  const key = job.smtp ? JSON.stringify({ ...job.smtp, ip }) : "global";
  let t = transporters.get(key);
  if (!t) {
    if (!job.smtp && !config.smtpUrl) throw new Error("SMTP nao configurado (instancia sem SMTP_URL e casa sem SMTP proprio)");
    t = job.smtp
      ? nodemailer.createTransport({ host: ip ?? job.smtp.host, port: job.smtp.port, secure: job.smtp.secure, tls: { servername: job.smtp.host }, auth: job.smtp.user ? { user: job.smtp.user, pass: job.smtp.pass ?? "" } : undefined })
      : nodemailer.createTransport(config.smtpUrl);
    if (transporters.size > 50) transporters.clear();
    transporters.set(key, t);
  }
  const info = await t.sendMail({ from: job.from, to: job.to, subject: job.subject, text: job.text, html: job.html, headers: job.headers, replyTo: job.replyTo, attachments: job.image ? [{ filename: "caiyuan.png", content: job.image, cid: "caiyuan-media" }] : undefined });
  return { accepted: (info.accepted ?? []).length > 0, id: info.messageId };
}

async function defaultSendPush(sub: PushTarget, payload: string, o: PushOptions, v: Vapid): Promise<{ statusCode: number }> {
  const r = await sendNotification(sub, payload, { TTL: o.ttl, urgency: o.urgency, timeout: 15_000, vapidDetails: { subject: v.subject, publicKey: v.publicKey, privateKey: v.privateKey } });
  return { statusCode: r.statusCode };
}

/** Pontos de troca: producao usa SMTP/web-push de verdade; os testes substituem. */
const SMTP_PORTS = [25, 465, 587, 2525];
export const channelTransports = {
  sendMail: defaultSendMail as (job: MailJob) => Promise<{ accepted: boolean; id?: string }>,
  /** Lanca erro com `statusCode` quando o servico de push recusa (404/410 = inscricao expirada). */
  sendPush: defaultSendPush as (sub: PushTarget, payload: string, o: PushOptions, v: Vapid) => Promise<{ statusCode: number }>,
  outbox: [] as MailJob[],
};

/** Servicos de push conhecidos: o endpoint vem do navegador do jogador, entao so falamos com eles (evita SSRF). */
const PUSH_HOSTS = ["fcm.googleapis.com", "android.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com", "push.microsoft.com"];
export function isAllowedPushEndpoint(endpoint: string): boolean {
  let u: URL;
  try { u = new URL(endpoint); } catch { return false; }
  const extra = (process.env.PUSH_ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || u.username || u.password || isIP(host) || endpoint.length > 2048) return false;
  return [...PUSH_HOSTS, ...extra].some((h) => host === h || host.endsWith("." + h));
}

// ------------------------------------------------------------------ configuracao

const smtpHost = z.string().trim().min(1).max(253).regex(/^[a-zA-Z0-9.-]+$/, "host invalido");
export const emailConfigSchema = z.object({
  enabled: z.boolean(),
  /** instance = SMTP global da instancia (SMTP_URL); brand = SMTP proprio da casa. */
  mode: z.enum(["instance", "brand"]).default("instance"),
  host: smtpHost.optional(),
  port: z.number().int().min(1).max(65535).optional(),
  secure: z.boolean().optional(),
  user: z.string().max(256).optional(),
  /** So escrita: nunca volta na API. Omitido = mantem a senha atual; "" = apaga. */
  password: z.string().max(512).optional(),
  fromName: z.string().trim().max(100).optional(),
  fromEmail: z.string().email().max(254).optional(),
  replyTo: z.string().email().max(254).optional(),
}).superRefine((v, ctx) => {
  if (v.enabled && v.mode === "brand") {
    if (!v.host) ctx.addIssue({ code: "custom", path: ["host"], message: "informe o servidor SMTP" });
    if (!v.fromEmail) ctx.addIssue({ code: "custom", path: ["fromEmail"], message: "informe o e-mail remetente" });
  }
});
export const pushConfigSchema = z.object({
  enabled: z.boolean(),
  /** Tempo maximo que o servico de push guarda a mensagem se o aparelho estiver desligado. */
  ttlSeconds: z.number().int().min(60).max(2_419_200).default(86_400),
  iconUrl: z.string().url().max(2000).optional(),
});
export const popupConfigSchema = z.object({ enabled: z.boolean(), ttlHours: z.number().int().min(1).max(720).default(72) });

export const emailTemplateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  content: z.record(z.string().min(2).max(10), z.object({
    subject: z.string().trim().min(1).max(200),
    html: z.string().max(100_000).optional(),
    text: z.string().max(20_000).optional(),
  }).refine((c) => !!(c.html?.trim() || c.text?.trim()), "informe html ou text")).refine((c) => Object.keys(c).length > 0, "informe ao menos um idioma"),
  active: z.boolean().optional(),
});

interface BrandCfg {
  email: Row & { enabled?: boolean; mode?: "instance" | "brand" };
  push: Row & { enabled?: boolean; ttlSeconds?: number; iconUrl?: string };
  popup: Row & { enabled?: boolean; ttlHours?: number };
  sms: SmsCfg;
}

export interface MultiInput {
  tenantId: string;
  brandId: string;
  settings: BrandSettingsExt;
  playerId: string;
  /** Canais em ordem de preferencia: o primeiro disponivel para a pessoa leva a mensagem. */
  channels: Channel[];
  /** Somente canais gratis: ignora "whatsapp" (BM paga). */
  freeOnly?: boolean;
  /** Texto por idioma dos canais gratis (e do WhatsApp, quando `wa.body` nao for dado). Variaveis: {nome} {bonus} {codigo_bonus} {link} ... */
  body: Record<string, string>;
  /** Assunto (e-mail) / titulo (Web Push e pop-up) por idioma. */
  subject?: Record<string, string>;
  emailTemplateId?: string | null;
  aiMediaId?: string | null;
  bonusId?: string | null;
  linkUrl?: string | null;
  sourceType: SourceType;
  sourceId?: string | null;
  runId?: string | null;
  campaignId?: string | null;
  category?: "marketing" | "utility";
  deferrable: boolean;
  informational?: boolean;
  expiresInMinutes?: number;
  now?: Date;
  /** Ajustes so da perna WhatsApp (modelo da BM, ritmo da campanha, supressao extra, texto proprio...). */
  wa?: Partial<QueueMessageInput>;
}
export type MultiResult = Omit<QueueMessageResult, "status"> & { status: QueueMessageResult["status"] | "entregue"; channel: Channel };

type PlanInput = Omit<MultiInput, "tenantId" | "brandId" | "settings" | "playerId" | "now" | "channels">;

@Injectable()
export class ChannelsService {
  private readonly log = new Logger("Channels");
  private vapidCache: Vapid | null = null;

  constructor(
    private readonly db: DbService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly brands: BrandsService,
    private readonly links: LinksService,
    private readonly outbound: OutboundService,
    private readonly sms: SmsService,
  ) {}

  // ---------------------------------------------------------------- VAPID (por instancia)

  /** Chaves VAPID da instancia: variaveis VAPID_* ou gravadas no banco (geradas na primeira vez; a privada fica criptografada). */
  async vapid(): Promise<Vapid> {
    if (this.vapidCache) return this.vapidCache;
    const subject = process.env.VAPID_SUBJECT ?? (/^[^@\s]+@[^@\s]+$/.test(config.mailFrom) ? `mailto:${config.mailFrom}` : "mailto:no-reply@localhost");
    if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
      return (this.vapidCache = { subject, publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY });
    }
    let [r] = await this.db.rawRows(sql`select * from instance_vapid where id = 1`);
    if (!r) {
      const k = generateVAPIDKeys();
      await this.db.rawRows(sql`
        insert into instance_vapid (id, public_key, private_key_enc, subject) values (1, ${k.publicKey}, ${this.crypto.encrypt(k.privateKey)}, ${subject})
        on conflict (id) do nothing`);
      [r] = await this.db.rawRows(sql`select * from instance_vapid where id = 1`);
    }
    return (this.vapidCache = { subject: r!.subject, publicKey: r!.public_key, privateKey: this.crypto.decrypt(r!.private_key_enc) });
  }

  // ---------------------------------------------------------------- configuracao por casa

  async loadCfg(tx: Tx, brandId: string): Promise<BrandCfg> {
    const r = await one(tx, sql`select email, push, popup, sms from brand_channels where brand_id = ${brandId}`);
    return { email: r?.email ?? {}, push: r?.push ?? {}, popup: r?.popup ?? {}, sms: r?.sms ?? {} };
  }

  private emailUsable(e: BrandCfg["email"]): boolean {
    if (!e.enabled) return false;
    if (e.mode === "brand") return !!(e.host && e.fromEmail);
    return config.mailTransport !== "smtp" || !!config.smtpUrl;
  }

  async getConfig(user: SessionUser, brandId: string) {
    const cfg = await this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      return this.loadCfg(tx, brandId);
    });
    const v = await this.vapid();
    const e = cfg.email;
    return {
      email: {
        enabled: !!e.enabled, mode: e.mode ?? "instance", host: e.host ?? null, port: e.port ?? null, secure: e.secure ?? null, user: e.user ?? null, hasPassword: !!e.passEnc,
        fromName: e.fromName ?? null, fromEmail: e.fromEmail ?? null, replyTo: e.replyTo ?? null,
        instanceSmtpAvailable: config.mailTransport !== "smtp" || !!config.smtpUrl, usable: this.emailUsable(e),
      },
      push: { enabled: !!cfg.push.enabled, ttlSeconds: cfg.push.ttlSeconds ?? 86_400, iconUrl: cfg.push.iconUrl ?? null, vapidPublicKey: v.publicKey },
      popup: { enabled: !!cfg.popup.enabled, ttlHours: cfg.popup.ttlHours ?? 72 },
      sms: this.sms.view(cfg.sms),
    };
  }

  private async saveCfg(user: SessionUser, brandId: string, col: "email" | "push" | "popup" | "sms", value: Row, ip?: string, extra: Record<string, unknown> = {}) {
    await this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      await tx.execute(sql`
        insert into brand_channels (brand_id, tenant_id, ${sql.raw(col)}) values (${brandId}, ${user.tenantId}, ${JSON.stringify(value)}::jsonb)
        on conflict (brand_id) do update set ${sql.raw(col)} = excluded.${sql.raw(col)}, updated_at = now()`);
      await this.audit.log(tx, user.tenantId, user, `channels.${col}_config`, { type: "brand", id: brandId }, { enabled: !!value.enabled, mode: value.mode ?? null, ...extra }, ip);
    });
    return this.getConfig(user, brandId);
  }

  async putEmail(user: SessionUser, brandId: string, b: z.infer<typeof emailConfigSchema>, ip?: string) {
    if (b.mode === "brand" && b.host && (config.isProd || process.env.SMTP_ALLOW_PRIVATE !== "1")) {
      if (isPrivateHost(b.host)) throw badRequest("o servidor SMTP nao pode ser um endereco interno");
      if (b.port !== undefined && !SMTP_PORTS.includes(b.port)) throw badRequest("porta SMTP nao permitida (use 25, 465, 587 ou 2525)");
      if (config.isProd) await resolveSafeIp(b.host).catch(() => { throw badRequest("servidor SMTP invalido ou interno"); });
    }
    const cur = (await this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      return this.loadCfg(tx, brandId);
    })).email;
    // V15-2 (mesmo padrao): trocar host/porta/usuario/TLS do SMTP proprio com a senha guardada exige dono/admin e reenviar a senha.
    const effPort = (p: number | undefined, sec: boolean | undefined) => p ?? (sec ? 465 : 587);
    const smtpMoved = b.mode === "brand" && !!cur.passEnc && (String(cur.host ?? "").toLowerCase() !== String(b.host ?? "").toLowerCase() || effPort(cur.port, cur.secure) !== effPort(b.port, b.secure) || !!cur.secure !== !!(b.secure ?? false));
    if (smtpMoved) {
      if (!can(user, "users.manage")) throw forbidden("so dono/admin troca o servidor SMTP com a senha guardada");
      if (b.password === undefined) throw new ApiException(400, "credential_required", "ao trocar host/porta/TLS do SMTP reenvie a senha (ou apague a atual)");
    }
    const passEnc = b.password === undefined ? cur.passEnc : b.password === "" ? undefined : this.crypto.encrypt(b.password);
    const value = {
      enabled: b.enabled, mode: b.mode, host: b.host, port: b.port ?? (b.secure ? 465 : 587), secure: b.secure ?? false, user: b.user, passEnc,
      fromName: b.fromName, fromEmail: b.fromEmail, replyTo: b.replyTo,
    };
    return this.saveCfg(user, brandId, "email", JSON.parse(JSON.stringify(value)), ip, { destinationChanged: smtpMoved });
  }
  putPush(user: SessionUser, brandId: string, b: z.infer<typeof pushConfigSchema>, ip?: string) {
    return this.saveCfg(user, brandId, "push", b, ip);
  }
  putPopup(user: SessionUser, brandId: string, b: z.infer<typeof popupConfigSchema>, ip?: string) {
    return this.saveCfg(user, brandId, "popup", b, ip);
  }

  async putSms(user: SessionUser, brandId: string, b: z.infer<typeof smsConfigSchema>, ip?: string) {
    const cur = (await this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      return this.loadCfg(tx, brandId);
    })).sms;
    const { next: value, destinationChanged } = this.sms.buildConfig(b, cur, user);
    return this.saveCfg(user, brandId, "sms", JSON.parse(JSON.stringify({ ...value, provider: b.provider })), ip, { destinationChanged });
  }

  /** SMS de teste com a configuracao da casa (custa uma mensagem na conta do dono). */
  async sendSmsTest(user: SessionUser, brandId: string, b: { to: string; text: string }) {
    // V15-15: o teste custa mensagem na conta do dono e o destinatario e livre: teto por hora (Redis) por casa e por usuario.
    const cap = Number(process.env.SMS_TEST_PER_HOUR ?? 10);
    if ((await sharedHit(`smstest:b:${brandId}`, 3600)) > cap || (await sharedHit(`smstest:u:${user.id}`, 3600)) > Math.max(3, Math.floor(cap / 2))) {
      throw new ApiException(429, "sms_test_rate_limited", "limite de SMS de teste por hora atingido");
    }
    const cfg = await this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      return (await this.loadCfg(tx, brandId)).sms;
    });
    if (!this.sms.usable(cfg)) throw badRequest("SMS nao configurado ou desligado");
    const to = normalizePhone(b.to, null);
    if (!to) throw badRequest("numero invalido (formato internacional, ex.: +5511999999999)");
    const r = await this.sms.send(cfg, brandId, { id: "test", to, text: b.text });
    return { ok: r.accepted, error: r.accepted ? undefined : r.error, segments: smsLength(b.text).segments };
  }

  private fromHeader(e: BrandCfg["email"], brandName: string): string {
    const addr = e.mode === "brand" ? e.fromEmail : config.mailFrom; // modo instancia: remetente fixo (nao e rele com remetente forjado)
    const name = (e.fromName ?? brandName).replace(/["\r\n<>]/g, "");
    return `"${name}" <${addr}>`;
  }
  private smtpOf(e: BrandCfg["email"]): MailJob["smtp"] {
    return e.mode === "brand" && e.host
      ? { host: e.host, port: e.port ?? 587, secure: !!e.secure, user: e.user || undefined, pass: e.passEnc ? this.crypto.decrypt(e.passEnc) : undefined }
      : null;
  }

  /** Envia um e-mail de teste com a configuracao da casa (para conferir o SMTP). */
  async sendTest(user: SessionUser, brandId: string, to: string) {
    const { cfg, brand } = await this.db.withTenant(user.tenantId, async (tx) => {
      const brand = await this.brands.getBrand(tx, brandId, user);
      return { cfg: await this.loadCfg(tx, brandId), brand };
    });
    const isHouseUser = await this.db.withTenant(user.tenantId, (tx) => one(tx, sql`select 1 from users where tenant_id = ${user.tenantId} and active and lower(email) = lower(${to})`));
    if (!isHouseUser) throw badRequest("o e-mail de teste so pode ir para um usuario da casa");
    if (!this.emailUsable({ ...cfg.email, enabled: true })) throw badRequest("configure o SMTP da casa (ou o SMTP da instancia) antes de testar");
    const name = String((brand as any).name ?? "CRM");
    const mail = buildEmail({ content: { subject: `Teste de e-mail (${name})`, text: "Este e um e-mail de teste do CRM. Se voce o recebeu, o SMTP esta funcionando." }, locale: "pt-BR", vars: {}, brandName: name, unsubscribeUrl: `${config.publicBaseUrl.replace(/\/$/, "")}/e/u/teste` });
    try {
      const r = await channelTransports.sendMail({ from: this.fromHeader(cfg.email, name), to, subject: mail.subject, text: mail.text, html: mail.html, headers: {}, replyTo: cfg.email.replyTo, smtp: this.smtpOf(cfg.email) });
      return { ok: r.accepted };
    } catch (e) {
      throw new ApiException(HttpStatus.BAD_GATEWAY, "smtp_error", "falha ao enviar o e-mail de teste: confira o servidor SMTP, a porta e as credenciais");
    }
  }

  // ---------------------------------------------------------------- modelos de e-mail

  private tplView = (r: Row) => ({ id: r.id, brandId: r.brand_id, name: r.name, content: r.content as EmailContent, active: r.active, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) });

  listTemplates(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      return (await rows(tx, sql`select * from email_templates where brand_id = ${brandId} order by name`)).map(this.tplView);
    });
  }
  createTemplate(user: SessionUser, brandId: string, b: z.infer<typeof emailTemplateSchema>) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      if (await one(tx, sql`select 1 from email_templates where brand_id = ${brandId} and name = ${b.name}`)) throw new ApiException(HttpStatus.CONFLICT, "template_exists", "ja existe um modelo com este nome");
      const r = await one(tx, sql`
        insert into email_templates (tenant_id, brand_id, name, content, active, created_by) values (${user.tenantId}, ${brandId}, ${b.name}, ${JSON.stringify(b.content)}::jsonb, ${b.active ?? true}, ${user.id}) returning *`);
      await this.audit.log(tx, user.tenantId, user, "channels.email_template_create", { type: "email_template", id: r!.id }, { brandId, name: b.name });
      return this.tplView(r!);
    });
  }
  updateTemplate(user: SessionUser, id: string, b: Partial<z.infer<typeof emailTemplateSchema>>) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await this.loadTemplate(tx, user, id);
      const r = await one(tx, sql`
        update email_templates set name = ${b.name ?? cur.name}, content = ${JSON.stringify(b.content ?? cur.content)}::jsonb, active = ${b.active ?? cur.active}, updated_at = now()
        where id = ${id} returning *`);
      await this.audit.log(tx, user.tenantId, user, "channels.email_template_update", { type: "email_template", id }, {});
      return this.tplView(r!);
    });
  }
  deleteTemplate(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.loadTemplate(tx, user, id);
      await tx.execute(sql`delete from email_templates where id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "channels.email_template_delete", { type: "email_template", id }, {});
    });
  }
  private async loadTemplate(tx: Tx, user: SessionUser, id: string): Promise<Row> {
    if (!UUID.test(id)) throw notFound("modelo");
    const r = await one(tx, sql`select * from email_templates where id = ${id}`);
    if (!r) throw notFound("modelo");
    await this.brands.getBrand(tx, r.brand_id, user);
    return r;
  }
  /** Confere (na criacao de regua/campanha) que o modelo existe, e da casa e esta ativo. */
  async assertTemplate(tx: Tx, brandId: string, id: string): Promise<void> {
    if (!(await one(tx, sql`select 1 from email_templates where id = ${id} and brand_id = ${brandId} and active`))) throw badRequest("modelo de e-mail invalido ou inativo");
  }

  // ---------------------------------------------------------------- supressao e disponibilidade

  private async dailyCount(tx: Tx, p: Row, now: Date, excludeChannelMessageId?: string): Promise<number> {
    const since = new Date(now.getTime() - 24 * HOUR);
    const a = await one(tx, sql`
      select count(*)::int as n from outbound_messages
      where category <> 'service' and status in ('na_fila','despachada','enviada','entregue','lida') and scheduled_for > ${since}
        and (player_id = ${p.id} ${p.phone_hash ? sql`or phone_hash = ${p.phone_hash}` : sql``})`);
    const b = await one(tx, sql`
      select count(*)::int as n from channel_messages
      where player_id = ${p.id} and (${excludeChannelMessageId ?? null}::uuid is null or id <> ${excludeChannelMessageId ?? null}::uuid)
        and category <> 'service' and status in ('na_fila','enviada','entregue') and scheduled_for > ${since}`);
    return (a?.n ?? 0) + (b?.n ?? 0);
  }

  /**
   * Supressoes que valem para QUALQUER canal (autoexclusao, menor, trava de risco, casa pausada, cacador de bonus, VIP,
   * idade verificada e limite diario por pessoa somando canais).
   */
  async globalSuppression(tx: Tx, p: Row, o: { tenantId: string; settings: BrandSettingsExt; sourceType: SourceType; informational?: boolean; bonusId?: string | null; skipCap?: boolean; excludeChannelMessageId?: string; sourceId?: string | null; campaignId?: string | null }, now: Date): Promise<SuppressionReason | null> {
    const auto = automationOf(o.settings);
    if (auto.paused) return "casa_pausada";
    const responsibleBlock = playerResponsibleBlock(p, now);
    if (responsibleBlock === "self_excluded") return "autoexcluido";
    if (responsibleBlock && !o.informational) return "trava_de_risco";
    if (isMinor(p, now)) return "menor_de_idade";
    if (riskLocked(p, now) && !o.informational) return "trava_de_risco";
    // Mensagem manual vinculada a um item VIP segue a trava de RG nível 2 também na fila e no despacho.
    if (!o.informational && o.sourceType === "manual" && o.sourceId && Number(p.rg_level) >= 2
      && await one(tx, sql`select 1 from vip_service_work where id = ${o.sourceId} and player_id = ${p.id}`)) return "trava_de_risco";
    if (o.sourceType === "journey" && Number(p.rg_level) >= 2 && (!o.informational || o.bonusId)) return "trava_de_risco";
    if (o.sourceType === "journey" && p.bonus_hunter && o.bonusId) return "cacador_bonus";
    if (o.sourceType === "journey" && p.ignores_automation_at && !o.informational) return "vip_contato_humano";
    if (!o.informational && waPolicyOf(o.settings).requireAgeVerified && !ageVerified(p, now)) return "menor_de_idade";
    if (!o.skipCap) {
      const limit = waPolicyOf(o.settings).dailyCapPerPerson ?? (await tenantSettings(tx, o.tenantId)).messaging.dailyLimitPerPerson;
      if ((await this.dailyCount(tx, p, now, o.excludeChannelMessageId)) >= limit) return "limite_diario";
    }
    // Motores 2 e 3: ofertas de bonus passam pelo jogo responsavel, orcamento, supressao por segmento e controle (holdout).
    if (o.bonusId) {
      const up = await decideOffer(tx, p, { tenantId: o.tenantId, brandId: p.brand_id, sourceType: o.sourceType, sourceId: o.sourceId, campaignId: o.campaignId, bonusId: o.bonusId }, now);
      if (up) return up;
    }
    return null;
  }

  /** O canal gratis serve para esta pessoa agora? (consentimento, opt-out por canal, endereco/inscricao/presenca, canal ligado). */
  async availability(tx: Tx, p: Row, ch: FreeChannel, cfg: BrandCfg, now: Date): Promise<SuppressionReason | null> {
    if (ch === "inbox") {
      const responsibleBlock = playerResponsibleBlock(p, now);
      if (responsibleBlock === "self_excluded") return "autoexcluido";
      if (responsibleBlock) return "trava_de_risco";
      if (p.marketing_consent?.inbox === false) return "opt_out";
      if (p.marketing_consent?.inbox !== true) return "sem_opt_in";
      if (await one(tx, sql`select 1 from channel_opt_outs where player_id = ${p.id} and channel = 'inbox'`)) return "opt_out";
      return null;
    }
    const conf = ch === "email" ? cfg.email : ch === "webpush" ? cfg.push : ch === "sms" ? cfg.sms : cfg.popup;
    if (!conf.enabled || (ch === "email" && !this.emailUsable(cfg.email)) || (ch === "sms" && !this.sms.usable(cfg.sms))) return "canal_desativado";
    if (await one(tx, sql`select 1 from channel_opt_outs where player_id = ${p.id} and channel = ${ch}`)) return "opt_out";
    if (ch === "sms") {
      if (!p.phone_enc) return "sem_celular";
      if (await this.sms.isBlocked(tx, p.brand_id, p.phone_hash)) return "opt_out";
      if (p.marketing_consent?.sms === false) return "opt_out";
      if (p.marketing_consent?.sms !== true) return "sem_opt_in";
      if (!rateFor(await this.sms.rates(tx, p.brand_id), p.country)) return "sem_preco_sms";
    } else if (ch === "email") {
      if (!p.email_enc) return "sem_email";
      if (p.marketing_consent?.email === false) return "opt_out";
      if (p.marketing_consent?.email !== true) return "sem_opt_in";
    } else if (ch === "webpush") {
      if (!(await one(tx, sql`select 1 from push_subscriptions where player_id = ${p.id} limit 1`))) return "sem_push";
    } else {
      const s = await one(tx, sql`select 1 from player_site_presence where player_id = ${p.id} and last_seen_at > ${new Date(now.getTime() - POPUP_PRESENCE_DAYS * 24 * HOUR)}`);
      if (!s) return "sem_presenca_site";
    }
    return null;
  }

  // ---------------------------------------------------------------- fila multicanal

  /**
   * Cria a mensagem no PRIMEIRO canal disponivel da lista (ex.: Web Push -> E-mail -> WhatsApp BM). Supressoes globais valem para
   * todos os canais (a mensagem fica registrada como suprimida no primeiro canal); falta de endereco/inscricao/consentimento
   * de UM canal so passa para o proximo. Com `freeOnly`, o WhatsApp (pago) nunca entra.
   */
  async queueMulti(tx: Tx, input: MultiInput): Promise<MultiResult> {
    const now = input.now ?? clockNow();
    const category = input.category ?? "marketing";
    const chans = input.channels.filter((c) => !(input.freeOnly && isPaidChannel(c)));
    if (!chans.length) throw badRequest("nenhum canal gratis na lista (\"somente canais gratis\" exclui o WhatsApp)");
    // Recheck and hold the player row through enqueue so a concurrent RG update
    // cannot race this final dispatch decision.
    const p = await one(tx, sql`select * from players where id = ${input.playerId} for update`);
    if (!p) throw new Error("jogador nao encontrado");
    const cfg = await this.loadCfg(tx, input.brandId);
    const waBase = (): QueueMessageInput => ({
      tenantId: input.tenantId, brandId: input.brandId, settings: input.settings, playerId: input.playerId, body: input.body, bonusId: input.bonusId ?? null,
      linkUrl: input.linkUrl ?? null, sourceType: input.sourceType, sourceId: input.sourceId ?? null, runId: input.runId ?? null, campaignId: input.campaignId ?? null,
      category, deferrable: input.deferrable, informational: input.informational, expiresInMinutes: input.expiresInMinutes, now, ...(input.wa ?? {}),
    });
    const callWa = async (): Promise<MultiResult> => ({ ...(await this.outbound.queueMessage(tx, waBase())), channel: "whatsapp" });
    const gOpts = { tenantId: input.tenantId, settings: input.settings, sourceType: input.sourceType, informational: input.informational, bonusId: input.bonusId, sourceId: input.sourceId, campaignId: input.campaignId };

    const glob = await this.globalSuppression(tx, p, gOpts, now);
    if (glob) return chans[0] === "whatsapp" ? callWa() : this.insertSuppressed(tx, p, chans[0] as FreeChannel, input, glob, category, now);

    let firstReason: SuppressionReason | null = null;
    for (let i = 0; i < chans.length; i++) {
      const ch = chans[i]!;
      const rest = chans.slice(i + 1);
      if (ch === "whatsapp") {
        const r = await this.outbound.checkSuppression(tx, p, { ...waBase() }, now);
        if (r.reason && CHANNEL_LEVEL.has(r.reason)) { firstReason ??= r.reason; continue; }
        return callWa();
      }
      const reason = await this.availability(tx, p, ch, cfg, now);
      if (reason) { firstReason ??= reason; continue; }
      const tz = playerTimezone(p.country, input.settings);
      // Pop-up aparece enquanto a pessoa navega: nao entra no silencio. Os demais respeitam o silencio da casa.
      const until = ch === "popup" || ch === "inbox" ? null : quietUntil(now, tz, automationOf(input.settings).quietHours);
      if (until && !input.deferrable) return this.insertSuppressed(tx, p, ch, input, "silencio", category, now);
      return this.enqueue(tx, p, ch, input, cfg, rest, category, now, until);
    }
    // Nenhum canal serve: se o primeiro era WhatsApp, deixa o WhatsApp registrar a supressao com o motivo dele.
    if (chans[0] === "whatsapp") return callWa();
    return this.insertSuppressed(tx, p, chans[0] as FreeChannel, input, chans.length > 1 ? "sem_canal_disponivel" : firstReason ?? "sem_canal_disponivel", category, now);
  }

  private async insertSuppressed(tx: Tx, p: Row, ch: FreeChannel, input: MultiInput, reason: SuppressionReason, category: "marketing" | "utility", now: Date): Promise<MultiResult> {
    const r = await one(tx, sql`
      insert into channel_messages (tenant_id, brand_id, player_id, channel, status, suppression_reason, source_type, source_id, run_id, campaign_id, bonus_id, category, scheduled_for, created_at)
      values (${input.tenantId}, ${input.brandId}, ${p.id}, ${ch}, 'suprimida', ${reason}, ${input.sourceType}, ${input.sourceId ?? input.campaignId ?? null}, ${input.runId ?? null},
              ${input.campaignId ?? null}, ${input.bonusId ?? null}, ${category}, ${now}, ${now}) returning id`);
    return { messageId: r!.id, status: "suprimida", reason, scheduledFor: now, channel: ch };
  }

  private async enqueue(tx: Tx, p: Row, ch: FreeChannel, input: MultiInput, cfg: BrandCfg, rest: Channel[], category: "marketing" | "utility", now: Date, deferUntil: Date | null): Promise<MultiResult> {
    const brand = await one(tx, sql`select name from brands where id = ${input.brandId}`);
    const brandName = String(brand?.name ?? "");
    const msgId = (await one(tx, sql`select gen_random_uuid() as id`))!.id as string;
    const wantGame = [...Object.values(input.body ?? {}), ...Object.values(input.subject ?? {}), ...(input.emailTemplateId ? ["{jogo_recomendado}"] : [])];
    const vars = await playerVariables(tx, p, input.bonusId ?? null, now, wantGame);
    if (input.linkUrl) {
      const link = await this.links.create(tx, {
        tenantId: input.tenantId, brandId: input.brandId, target: input.linkUrl, playerId: p.id, campaignId: input.campaignId ?? null, runId: input.runId ?? null, channelMessageId: msgId,
      });
      vars.link = link.url;
      vars.link_code = link.code;
    } else vars.link = "";

    // Conteudo por idioma
    let content: EmailContent;
    if (ch === "email" && input.emailTemplateId) {
      const t = await one(tx, sql`select content from email_templates where id = ${input.emailTemplateId} and brand_id = ${input.brandId} and active`);
      if (!t) return this.insertSuppressed(tx, p, ch, input, "canal_desativado", category, now);
      content = t.content as EmailContent;
    } else {
      content = {};
      for (const [loc, text] of Object.entries(input.body)) {
        if (!text?.trim()) continue;
        content[loc] = { subject: input.subject?.[loc] ?? input.subject?.[Object.keys(input.subject ?? {})[0] ?? ""] ?? brandName, text };
      }
    }
    const locale = pickLocale(Object.fromEntries(Object.entries(content).map(([k, v]) => [k, v.subject || v.text || v.html || ""])), p.language, input.settings.defaultLocale);
    const c: EmailLocaleContent = content[locale] ?? Object.values(content)[0] ?? { subject: brandName, text: "" };
    const base = config.publicBaseUrl.replace(/\/$/, "");
    let title: string;
    let body: string;
    if (ch === "email") {
      const mail = buildEmail({
        content: c, locale, vars, brandName, unsubscribeUrl: `${base}/e/u/${signEventToken("unsub", input.tenantId, msgId)}`, openPixelUrl: `${base}/e/o/${signEventToken("open", input.tenantId, msgId)}`,
      });
      title = mail.subject;
      body = JSON.stringify({ text: mail.text, html: mail.html });
    } else {
      title = ch === "sms" ? "" : render(input.subject?.[locale] ?? c.subject ?? brandName, vars);
      body = render(c.text ?? "", vars);
    }
    // SMS: segmentos (GSM-7/UCS-2) e custo estimado pela tabela de precos do pais, gravados na mensagem.
    let smsInfo: { segments: number; encoding: string; cost: number; currency: string } | null = null;
    if (ch === "sms") {
      const len = smsLength(body);
      const rate = rateFor(await this.sms.rates(tx, input.brandId), p.country);
      if (!len.segments || !rate) return this.insertSuppressed(tx, p, ch, input, "sem_preco_sms", category, now);
      smsInfo = { segments: len.segments, encoding: len.encoding, cost: Math.round(len.segments * rate.pricePerSegment * 1_000_000) / 1_000_000, currency: rate.currency };
    }
    const scheduledFor = deferUntil ?? now;
    const tz = playerTimezone(p.country, input.settings);
    const popupTtl = (cfg.popup.ttlHours ?? 72) * HOUR;
    const expiresAt = input.expiresInMinutes ? new Date(scheduledFor.getTime() + input.expiresInMinutes * 60_000)
      : ch === "inbox" ? new Date(scheduledFor.getTime() + 30 * 24 * HOUR) : ch === "popup" ? new Date(scheduledFor.getTime() + popupTtl) : endOfLocalDay(scheduledFor, tz);
    const plan = ch === "webpush" && rest.length ? { rest, freeOnly: !!input.freeOnly, input: planOf(input) } : null;
    await tx.execute(sql`
      insert into channel_messages (id, tenant_id, brand_id, player_id, channel, locale, status, source_type, source_id, run_id, campaign_id, bonus_id, category, is_offer,
                                    email_template_id, title_enc, body_enc, variables_enc, plan, scheduled_for, expires_at, created_at, segments, encoding, currency, cost, ai_media_id)
      values (${msgId}, ${input.tenantId}, ${input.brandId}, ${p.id}, ${ch}, ${locale}, ${ch === "inbox" ? "entregue" : "na_fila"}, ${input.sourceType}, ${input.sourceId ?? input.campaignId ?? null}, ${input.runId ?? null},
              ${input.campaignId ?? null}, ${input.bonusId ?? null}, ${category}, ${!input.informational && category === "marketing"}, ${input.emailTemplateId ?? null},
              ${this.crypto.encrypt(title)}, ${this.crypto.encrypt(body)}, ${this.crypto.encrypt(JSON.stringify(vars))}, ${plan ? JSON.stringify(plan) : null}::jsonb,
              ${scheduledFor}, ${expiresAt}, ${now}, ${smsInfo?.segments ?? null}, ${smsInfo?.encoding ?? null}, ${smsInfo?.currency ?? null}, ${smsInfo?.cost ?? 0}, ${ch === "email" || ch === "popup" ? input.aiMediaId ?? null : null})`);
    if (ch === "inbox") await tx.execute(sql`update channel_messages set sent_at = ${now}, delivered_at = ${now} where id = ${msgId}`);
    if (input.bonusId && input.sourceType !== "system") {
      await tx.execute(sql`
        insert into bonus_offers (tenant_id, brand_id, bonus_id, player_id, source_type, source_id, message_id, offered_at)
        values (${input.tenantId}, ${input.brandId}, ${input.bonusId}, ${p.id}, ${input.sourceType === "manual" ? "manual" : input.sourceType}, ${input.sourceId ?? input.campaignId ?? null}, ${msgId}, ${now})`);
      await enqueueFreeRoundsForOffer(tx, { tenantId: input.tenantId, brandId: input.brandId, playerId: p.id, bonusId: input.bonusId, messageId: msgId });
    }
    return { messageId: msgId, status: ch === "inbox" ? "entregue" : "na_fila", reason: null, scheduledFor, channel: ch };
  }

  // ---------------------------------------------------------------- envio (agendador)

  /** Todas as casas (agendador a cada minuto, junto do despacho do WhatsApp). */
  async dispatchAll(now: Date = clockNow()): Promise<number> {
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let n = 0;
    for (const t of tenants) {
      try {
        n += (await this.dispatchDue(t.id, now)).sent;
      } catch (e) {
        this.log.warn(`canais do tenant ${t.id}: ${(e as Error).message}`);
      }
    }
    return n;
  }

  async dispatchDue(tenantId: string, now: Date = clockNow(), limit = 300): Promise<{ sent: number; suppressed: number; failed: number; expired: number }> {
    const out = { sent: 0, suppressed: 0, failed: 0, expired: 0 };
    if (process.env.CHANNELS_DISPATCH === "0") return out;
    out.expired += (await this.db.withTenant(tenantId, (tx) => rows(tx, sql`
      update channel_messages set status = 'expirada' where status = 'na_fila' and expires_at is not null and expires_at <= ${now} and (channel = 'popup' or scheduled_for <= ${now}) returning id`))).length;
    const due = await this.db.withTenant(tenantId, (tx) =>
      rows(tx, sql`select id from channel_messages where status = 'na_fila' and channel <> 'popup' and dispatched_at is null and scheduled_for <= ${now} order by scheduled_for limit ${limit}`));
    for (const d of due) {
      try {
        const r = await this.dispatchOne(tenantId, d.id, now);
        if (r !== "skipped") out[r]++;
      } catch (e) {
        out.failed++;
        this.log.warn(`mensagem ${d.id} falhou: ${(e as Error).message}`);
        await this.db.withTenant(tenantId, (tx) => tx.execute(sql`update channel_messages set status = 'falhou', failed_reason = ${String((e as Error).message).slice(0, 300)} where id = ${d.id} and status = 'na_fila'`));
      }
    }
    return out;
  }

  /** Reconfere as supressoes no momento do envio (a pessoa pode ter saido, se autoexcluido ou mudado de ideia enquanto esperava). */
  private async recheck(tx: Tx, p: Row, m: Row, settings: BrandSettingsExt, now: Date): Promise<SuppressionReason | null> {
    const g = await this.globalSuppression(tx, p, { tenantId: m.tenant_id, settings, sourceType: m.source_type, sourceId: m.source_id, informational: !m.is_offer, bonusId: m.bonus_id, excludeChannelMessageId: m.id }, now);
    if (g) return g;
    const cfg = await this.loadCfg(tx, m.brand_id);
    // Web Push sem inscricao valida e tratado no envio (com fallback); aqui so o que depende de consentimento/configuracao.
    if (m.channel === "webpush") {
      const conf = cfg.push;
      if (!conf.enabled) return "canal_desativado";
      if (await one(tx, sql`select 1 from channel_opt_outs where player_id = ${p.id} and channel = 'webpush'`)) return "opt_out";
      return null;
    }
    return this.availability(tx, p, m.channel, cfg, now);
  }

  private async dispatchOne(tenantId: string, id: string, now: Date): Promise<"sent" | "suppressed" | "failed" | "expired" | "skipped"> {
    type Claim = { m: Row; p: Row; settings: BrandSettingsExt; cfg: BrandCfg; brandName: string } | { done: "suppressed" | "expired" };
    const claim = await this.db.withTenant(tenantId, async (tx): Promise<Claim | null> => {
      const m = await one(tx, sql`select * from channel_messages where id = ${id} and status = 'na_fila' and dispatched_at is null for update skip locked`);
      if (!m) return null;
      if (m.expires_at && new Date(m.expires_at).getTime() <= now.getTime()) {
        await tx.execute(sql`update channel_messages set status = 'expirada' where id = ${id}`);
        return { done: "expired" };
      }
      const p = await one(tx, sql`select * from players where id = ${m.player_id} for update`);
      const b = await one(tx, sql`select name, settings from brands where id = ${m.brand_id}`);
      const reason = p ? await this.recheck(tx, p, m, b!.settings, now) : "sem_canal_disponivel";
      if (reason || !p) {
        await tx.execute(sql`update channel_messages set status = 'suprimida', suppression_reason = ${reason ?? "sem_canal_disponivel"} where id = ${id}`);
        return { done: "suppressed" };
      }
      await tx.execute(sql`update channel_messages set dispatched_at = ${now} where id = ${id}`);
      return { m, p, settings: b!.settings, cfg: await this.loadCfg(tx, m.brand_id), brandName: String(b!.name ?? "") };
    });
    if (!claim) return "skipped";
    if ("done" in claim) return claim.done;
    const { m, p, cfg, settings, brandName } = claim;
    if (m.channel === "email") return this.sendEmail(tenantId, m, p, cfg, brandName, now);
    if (m.channel === "sms") return this.sendSms(tenantId, m, p, cfg, now);
    return this.sendPush(tenantId, m, p, cfg, settings, brandName, now);
  }

  private async sendEmail(tenantId: string, m: Row, p: Row, cfg: BrandCfg, brandName: string, now: Date): Promise<"sent" | "failed" | "suppressed"> {
    const body = JSON.parse(this.crypto.decrypt(m.body_enc)) as { text: string; html: string };
    const base = config.publicBaseUrl.replace(/\/$/, "");
    const unsub = `${base}/e/u/${signEventToken("unsub", tenantId, m.id)}`;
    try {
      const image = m.ai_media_id ? await this.db.withTenant(tenantId, async (tx) => (
        await one(tx, sql`select png from ai_media_assets where id = ${m.ai_media_id} and brand_id = ${m.brand_id}
          and status = 'approved' and channels @> ARRAY['email']::text[]`)
      )?.png as Buffer | undefined) : undefined;
      if (m.ai_media_id && !image) {
        await this.db.withTenant(tenantId, (tx) => tx.execute(sql`update channel_messages set status = 'suprimida', suppression_reason = 'midia_nao_aprovada' where id = ${m.id}`));
        return "suppressed";
      }
      const html = image ? body.html.replace(/<body(?:\s[^>]*)?>/i, '$&<img src="cid:caiyuan-media" alt="" style="max-width:100%;height:auto">') : body.html;
      const r = await channelTransports.sendMail({
        from: this.fromHeader(cfg.email, brandName), to: this.crypto.decrypt(p.email_enc), subject: this.crypto.decrypt(m.title_enc), text: body.text, html, image,
        headers: { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click", "X-CRM-Message": m.id }, replyTo: cfg.email.replyTo, smtp: this.smtpOf(cfg.email),
      });
      await this.db.withTenant(tenantId, (tx) => tx.execute(sql`
        update channel_messages set status = ${r.accepted ? "entregue" : "enviada"}, sent_at = ${now}, delivered_at = ${r.accepted ? now : null}, external_id = ${r.id ?? null} where id = ${m.id}`));
      return "sent";
    } catch (e) {
      await this.db.withTenant(tenantId, (tx) => tx.execute(sql`update channel_messages set status = 'falhou', failed_reason = ${String((e as Error).message).slice(0, 300)} where id = ${m.id}`));
      return "failed";
    }
  }

  private async sendSms(tenantId: string, m: Row, p: Row, cfg: BrandCfg, now: Date): Promise<"sent" | "failed"> {
    try {
      const r = await this.sms.send(cfg.sms, m.brand_id, { id: m.id, to: this.crypto.decrypt(p.phone_enc), text: this.crypto.decrypt(m.body_enc) });
      await this.db.withTenant(tenantId, (tx) => r.accepted
        ? tx.execute(sql`update channel_messages set status = 'enviada', sent_at = ${now}, external_id = ${r.id ?? null} where id = ${m.id}`)
        : tx.execute(sql`update channel_messages set status = 'falhou', failed_reason = ${(r.error ?? "recusado pelo provedor").slice(0, 300)} where id = ${m.id}`));
      return r.accepted ? "sent" : "failed";
    } catch (e) {
      await this.db.withTenant(tenantId, (tx) => tx.execute(sql`update channel_messages set status = 'falhou', failed_reason = ${String((e as Error).message).slice(0, 300)} where id = ${m.id}`));
      return "failed";
    }
  }

  private async sendPush(tenantId: string, m: Row, p: Row, cfg: BrandCfg, settings: BrandSettingsExt, brandName: string, now: Date): Promise<"sent" | "failed" | "suppressed"> {
    const subs = await this.db.withTenant(tenantId, (tx) => rows(tx, sql`select * from push_subscriptions where player_id = ${m.player_id}`));
    const vars = JSON.parse(this.crypto.decrypt(m.variables_enc)) as Record<string, string>;
    const payload = JSON.stringify({
      id: m.id, title: this.crypto.decrypt(m.title_enc) || brandName, body: this.crypto.decrypt(m.body_enc), url: vars.link || null, lang: m.locale, icon: cfg.push.iconUrl ?? null,
      evt: signEventToken("evt", tenantId, m.id),
    });
    const v = await this.vapid();
    let accepted = 0;
    let lastErr = "sem inscricao valida";
    const sendOne = async (s: Row) => {
      try {
        const keys = JSON.parse(this.crypto.decrypt(s.keys_enc));
        await channelTransports.sendPush({ endpoint: this.crypto.decrypt(s.endpoint_enc), keys }, payload, { ttl: cfg.push.ttlSeconds ?? 86_400, urgency: "normal" }, v);
        accepted++;
        await this.db.withTenant(tenantId, (tx) => tx.execute(sql`update push_subscriptions set last_success_at = ${now}, failure_count = 0, last_error = null where id = ${s.id}`));
      } catch (e) {
        const code = Number((e as { statusCode?: number }).statusCode ?? 0);
        lastErr = `${code || "erro"}: ${String((e as Error).message).slice(0, 150)}`;
        await this.db.withTenant(tenantId, async (tx) => {
          // 404/410: o navegador cancelou a inscricao -> remove. Outros erros: remove depois de varias falhas seguidas.
          if (code === 404 || code === 410) await tx.execute(sql`delete from push_subscriptions where id = ${s.id}`);
          else {
            await tx.execute(sql`update push_subscriptions set failure_count = failure_count + 1, last_error = ${lastErr} where id = ${s.id}`);
            await tx.execute(sql`delete from push_subscriptions where id = ${s.id} and failure_count >= ${PUSH_MAX_FAILURES}`);
          }
        });
      }
    };
    // Envio em paralelo, com concorrencia limitada (uma inscricao lenta nao segura as outras).
    const queue = subs.slice(0, config.pushMaxPerPlayer);
    await Promise.all(Array.from({ length: Math.min(PUSH_CONCURRENCY, queue.length) }, async () => { for (let s = queue.shift(); s; s = queue.shift()) await sendOne(s); }));
    if (accepted > 0) {
      await this.db.withTenant(tenantId, (tx) => tx.execute(sql`update channel_messages set status = 'enviada', sent_at = ${now} where id = ${m.id}`));
      return "sent";
    }
    // Nenhuma inscricao aceitou: tenta o proximo canal da lista (se houver); senao registra a falha.
    const plan = m.plan as { rest: Channel[]; freeOnly: boolean; input: PlanInput } | null;
    return this.db.withTenant(tenantId, async (tx) => {
      if (plan?.rest.length) {
        await tx.execute(sql`update channel_messages set status = 'falhou', failed_reason = ${lastErr} where id = ${m.id}`);
        const r = await this.queueMulti(tx, { ...plan.input, tenantId, brandId: m.brand_id, settings, playerId: p.id, channels: plan.rest, freeOnly: plan.freeOnly, now });
        return r.status === "suprimida" ? ("suppressed" as const) : ("failed" as const);
      }
      await tx.execute(sql`update channel_messages set status = 'falhou', failed_reason = ${lastErr} where id = ${m.id}`);
      return "failed" as const;
    });
  }

  /** Cancela as mensagens ainda na fila de uma campanha. */
  async cancelCampaign(tx: Tx, campaignId: string): Promise<void> {
    await tx.execute(sql`update channel_messages set status = 'cancelada' where campaign_id = ${campaignId} and status = 'na_fila'`);
  }

  // ---------------------------------------------------------------- site da casa (publico)

  /** Chave publica -> casa e segredo. Limita requisicoes por chave+IP. */
  async siteKey(publicKey: string | undefined, ip: string): Promise<{ tenantId: string; brandId: string; secret: string }> {
    if (!publicKey || publicKey.length > 200) throw new ApiException(HttpStatus.UNAUTHORIZED, "missing_key", "cabecalho X-Brand-Key ausente");
    // V11-6: limite no Redis (compartilhado entre processos), por IP ANTES de consultar o banco e por chave+IP.
    const limit = config.siteRatePerMinute;
    if ((await this.hit(`site:ip:${ip}`)) > limit * 5 || (await this.hit(`site:k:${publicKey}|${ip}`)) > limit) throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "rate_limited", "muitas requisicoes");
    const [key] = await this.db.rawRows<Row>(sql`select * from ingest_api_key(${publicKey})`);
    if (!key || key.revoked_at) throw new ApiException(HttpStatus.UNAUTHORIZED, "invalid_key", "chave invalida ou revogada");
    return { tenantId: key.tenant_id, brandId: key.brand_id, secret: this.crypto.decrypt(key.secret_enc) };
  }

  private redis: Redis | null = null;
  private memHits = new Map<string, { n: number; at: number }>();
  /** Contador por minuto (Redis; memoria so com fila inline/teste ou se o Redis cair). */
  private async hit(key: string): Promise<number> {
    if (!config.inlineQueue) {
      try {
        if (!this.redis) { this.redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false }); this.redis.on("error", () => undefined); }
        const k = `crm:rl:${key}:${Math.floor(Date.now() / 60_000)}`;
        const n = await this.redis.incr(k);
        if (n === 1) await this.redis.expire(k, 90);
        return n;
      } catch { /* cai para a memoria */ }
    }
    const t = Date.now();
    const cur = this.memHits.get(key);
    const e = cur && t - cur.at < 60_000 ? { n: cur.n + 1, at: cur.at } : { n: 1, at: t };
    this.memHits.set(key, e);
    if (this.memHits.size > 20_000) this.memHits.clear();
    return e.n;
  }

  async siteConfig(tenantId: string, brandId: string) {
    const cfg = await this.db.withTenant(tenantId, (tx) => this.loadCfg(tx, brandId));
    return { vapidPublicKey: cfg.push.enabled ? (await this.vapid()).publicKey : null, push: { enabled: !!cfg.push.enabled }, popup: { enabled: !!cfg.popup.enabled } };
  }

  /** Resolve o jogador do token do site (para o endpoint de jogos recomendados). */
  async siteResolvePlayer(a: { tenantId: string; brandId: string; tokenVersion?: number }, externalId: string): Promise<string> {
    return this.db.withTenant(a.tenantId, async (tx) => (await this.sitePlayer(tx, a.brandId, externalId, a.tokenVersion)).id as string);
  }

  private async sitePlayer(tx: Tx, brandId: string, externalId: string, tokenVersion = 0): Promise<Row> {
    const p = await one(tx, sql`select * from players where brand_id = ${brandId} and external_id = ${externalId}`);
    if (!p) throw new ApiException(HttpStatus.NOT_FOUND, "player_not_found", "jogador ainda nao existe no CRM (o cadastro pode estar na fila): tente de novo em instantes");
    if (tokenVersion < Number(p.site_token_version ?? 0)) throw new ApiException(HttpStatus.UNAUTHORIZED, "token_revoked", "token do jogador revogado");
    return p;
  }
  private async touchPresence(tx: Tx, tenantId: string, brandId: string, playerId: string, now: Date) {
    await tx.execute(sql`
      insert into player_site_presence (player_id, tenant_id, brand_id, last_seen_at) values (${playerId}, ${tenantId}, ${brandId}, ${now})
      on conflict (player_id) do update set last_seen_at = excluded.last_seen_at`);
  }

  /** V11-8: revoga os tokens do site de um jogador (sobe a versao minima). Devolve a nova versao: o servidor da casa passa a assinar com ela. */
  async revokeSiteTokens(user: SessionUser, brandId: string, externalId: string, ip?: string): Promise<{ version: number }> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const r = await one(tx, sql`update players set site_token_version = site_token_version + 1 where brand_id = ${brandId} and external_id = ${externalId} returning id, site_token_version`);
      if (!r) throw new ApiException(HttpStatus.NOT_FOUND, "player_not_found", "jogador nao encontrado");
      await this.audit.log(tx, user.tenantId, user, "channels.site_tokens_revoked", { type: "player", id: r.id }, { version: r.site_token_version }, ip);
      return { version: Number(r.site_token_version) };
    });
  }

  async siteSubscribe(a: { tenantId: string; brandId: string; tokenVersion?: number }, externalId: string, b: { subscription: { endpoint: string; keys: { p256dh: string; auth: string } }; userAgent?: string; language?: string }) {
    if (!isAllowedPushEndpoint(b.subscription.endpoint)) throw badRequest("servico de push nao suportado");
    const now = clockNow();
    return this.db.withTenant(a.tenantId, async (tx) => {
      const cfg = await this.loadCfg(tx, a.brandId);
      if (!cfg.push.enabled) throw new ApiException(HttpStatus.CONFLICT, "channel_disabled", "notificacoes web desativadas para esta casa");
      const p = await this.sitePlayer(tx, a.brandId, externalId, a.tokenVersion);
      const hash = createHash("sha256").update(b.subscription.endpoint).digest("hex");
      await tx.execute(sql`
        insert into push_subscriptions (tenant_id, brand_id, player_id, endpoint_hash, endpoint_enc, keys_enc, user_agent, language, created_at, last_seen_at)
        values (${a.tenantId}, ${a.brandId}, ${p.id}, ${hash}, ${this.crypto.encrypt(b.subscription.endpoint)}, ${this.crypto.encrypt(JSON.stringify(b.subscription.keys))},
                ${b.userAgent?.slice(0, 300) ?? null}, ${b.language?.slice(0, 10) ?? null}, ${now}, ${now})
        on conflict (brand_id, endpoint_hash) do nothing`);
      // V11-10: endpoint ja inscrito nunca muda de jogador sem nova permissao do navegador (que gera outro endpoint).
      const own = await one(tx, sql`select id, player_id from push_subscriptions where brand_id = ${a.brandId} and endpoint_hash = ${hash}`);
      if (own && own.player_id !== p.id) throw new ApiException(HttpStatus.CONFLICT, "endpoint_in_use", "esta inscricao pertence a outro jogador: peca a permissao de novo");
      await tx.execute(sql`update push_subscriptions set keys_enc = ${this.crypto.encrypt(JSON.stringify(b.subscription.keys))}, language = ${b.language?.slice(0, 10) ?? null}, last_seen_at = ${now}, failure_count = 0, last_error = null where id = ${own!.id}`);
      // V11-5: teto de inscricoes por jogador; descarta as mais antigas.
      await tx.execute(sql`
        delete from push_subscriptions where player_id = ${p.id} and id not in (
          select id from push_subscriptions where player_id = ${p.id} order by last_seen_at desc, created_at desc, id limit ${config.pushMaxPerPlayer})`);
      // Aceitar a permissao do navegador e um ato explicito da pessoa: desfaz um opt-out anterior de Web Push.
      await tx.execute(sql`delete from channel_opt_outs where player_id = ${p.id} and channel = 'webpush'`);
      await this.touchPresence(tx, a.tenantId, a.brandId, p.id, now);
      return { ok: true };
    });
  }

  async siteUnsubscribe(a: { tenantId: string; brandId: string; tokenVersion?: number }, externalId: string, endpoint: string) {
    return this.db.withTenant(a.tenantId, async (tx) => {
      const p = await this.sitePlayer(tx, a.brandId, externalId, a.tokenVersion);
      const hash = createHash("sha256").update(endpoint).digest("hex");
      const r = await rows(tx, sql`delete from push_subscriptions where brand_id = ${a.brandId} and player_id = ${p.id} and endpoint_hash = ${hash} returning id`);
      return { ok: true, removed: r.length };
    });
  }

  /** Opt-out por canal pedido pelo proprio site (central de preferencias). */
  async siteOptOut(a: { tenantId: string; brandId: string; tokenVersion?: number }, externalId: string, channel: FreeChannel) {
    return this.db.withTenant(a.tenantId, async (tx) => {
      const p = await this.sitePlayer(tx, a.brandId, externalId, a.tokenVersion);
      await this.optOut(tx, a.tenantId, a.brandId, p.id, channel, "site");
      return { ok: true };
    });
  }

  /** Caixa do site: conteúdo é revalidado em cada leitura para revogar consentimento ou RG ocultar mensagens antigas. */
  async siteInbox(a: { tenantId: string; brandId: string; tokenVersion?: number }, externalId: string) {
    const now = clockNow();
    return this.db.withTenant(a.tenantId, async (tx) => {
      const p = await this.sitePlayer(tx, a.brandId, externalId, a.tokenVersion);
      await this.touchPresence(tx, a.tenantId, a.brandId, p.id, now);
      if (!(await this.siteInboxAllowed(tx, p, now))) return { items: [] };
      const messages = await rows(tx, sql`select id, title_enc, body_enc, is_offer, created_at, expires_at, opened_at
        from channel_messages where tenant_id = ${a.tenantId} and brand_id = ${a.brandId} and player_id = ${p.id} and channel = 'inbox'
          and status in ('entregue','lida') and (expires_at is null or expires_at > ${now}) order by created_at desc limit 100`);
      return { items: messages.map((m) => ({
        id: m.id, title: this.crypto.decrypt(m.title_enc), body: this.crypto.decrypt(m.body_enc), isOffer: !!m.is_offer,
        createdAt: iso(m.created_at), expiresAt: m.expires_at ? iso(m.expires_at) : null, readAt: m.opened_at ? iso(m.opened_at) : null, isRead: !!m.opened_at,
      })) };
    });
  }

  async siteInboxRead(a: { tenantId: string; brandId: string; tokenVersion?: number }, externalId: string, messageId: string) {
    const now = clockNow();
    return this.db.withTenant(a.tenantId, async (tx) => {
      const p = await this.sitePlayer(tx, a.brandId, externalId, a.tokenVersion);
      if (!(await this.siteInboxAllowed(tx, p, now))) throw new ApiException(HttpStatus.FORBIDDEN, "inbox_blocked", "caixa indisponivel");
      const m = await one(tx, sql`update channel_messages set opened_at = coalesce(opened_at, ${now})
        where id = ${messageId} and tenant_id = ${a.tenantId} and brand_id = ${a.brandId} and player_id = ${p.id} and channel = 'inbox'
          and status in ('entregue','lida') and (expires_at is null or expires_at > ${now}) returning opened_at`);
      if (!m) throw notFound("mensagem indisponivel");
      return { ok: true, readAt: iso(m.opened_at) };
    });
  }

  private async siteInboxAllowed(tx: Tx, p: Row, now: Date): Promise<boolean> {
    if (p.marketing_consent?.inbox !== true) return false;
    if (await one(tx, sql`select 1 from channel_opt_outs where player_id = ${p.id} and channel = 'inbox'`)) return false;
    return playerResponsibleBlock(p, now) === null;
  }

  async optOut(tx: Tx, tenantId: string, brandId: string, playerId: string, channel: FreeChannel, source: string): Promise<void> {
    await tx.execute(sql`
      insert into channel_opt_outs (tenant_id, brand_id, player_id, channel, source) values (${tenantId}, ${brandId}, ${playerId}, ${channel}, ${source})
      on conflict (player_id, channel) do update set at = now(), source = excluded.source`);
    if (channel === "email") await tx.execute(sql`update players set marketing_consent = marketing_consent || '{"email": false}'::jsonb where id = ${playerId}`);
    if (channel === "webpush") await tx.execute(sql`delete from push_subscriptions where player_id = ${playerId}`);
    await tx.execute(sql`update channel_messages set status = 'cancelada' where player_id = ${playerId} and channel = ${channel} and status = 'na_fila'`);
  }

  /** Proxima mensagem de pop-up pendente do jogador (e a marca como entregue ao site: nao volta em outra pagina). */
  async sitePopupNext(a: { tenantId: string; brandId: string; tokenVersion?: number }, externalId: string) {
    const now = clockNow();
    return this.db.withTenant(a.tenantId, async (tx) => {
      const p = await this.sitePlayer(tx, a.brandId, externalId, a.tokenVersion);
      await this.touchPresence(tx, a.tenantId, a.brandId, p.id, now);
      const b = await one(tx, sql`select settings from brands where id = ${a.brandId}`);
      const cfg = await this.loadCfg(tx, a.brandId);
      if (!cfg.popup.enabled) return { message: null };
      await tx.execute(sql`update channel_messages set status = 'expirada' where player_id = ${p.id} and channel = 'popup' and status = 'na_fila' and expires_at <= ${now}`);
      for (let i = 0; i < 10; i++) {
        const m = await one(tx, sql`
          select * from channel_messages where player_id = ${p.id} and channel = 'popup' and status = 'na_fila' and scheduled_for <= ${now} order by scheduled_for limit 1 for update skip locked`);
        if (!m) return { message: null };
        const reason = await this.recheck(tx, p, m, b!.settings, now);
        if (reason) {
          await tx.execute(sql`update channel_messages set status = 'suprimida', suppression_reason = ${reason} where id = ${m.id}`);
          continue;
        }
        await tx.execute(sql`update channel_messages set status = 'enviada', dispatched_at = ${now}, sent_at = ${now} where id = ${m.id}`);
        const vars = JSON.parse(this.crypto.decrypt(m.variables_enc)) as Record<string, string>;
        const image = m.ai_media_id ? await one(tx, sql`
          select png from ai_media_assets where id = ${m.ai_media_id} and brand_id = ${a.brandId}
            and status = 'approved' and channels @> ARRAY['popup']::text[]`) : undefined;
        if (m.ai_media_id && !image) {
          await tx.execute(sql`update channel_messages set status = 'suprimida', suppression_reason = 'midia_nao_aprovada' where id = ${m.id}`);
          continue;
        }
        return {
          message: {
            ...(image ? { image: "data:image/png;base64," + (image.png as Buffer).toString("base64") } : {}),
            id: m.id as string, title: this.crypto.decrypt(m.title_enc), body: this.crypto.decrypt(m.body_enc), url: vars.link || null, lang: (m.locale ?? null) as string | null,
            expiresAt: iso(m.expires_at), token: signEventToken("evt", a.tenantId, m.id),
          },
        };
      }
      return { message: null };
    });
  }

  /** Eventos do navegador (service worker / SDK): exibida ou clicada. Autenticado pelo token da propria mensagem. */
  async siteTrack(token: string, event: "shown" | "clicked"): Promise<{ ok: boolean }> {
    const t = verifyEventToken("evt", token);
    if (!t) throw new ApiException(HttpStatus.UNAUTHORIZED, "invalid_token", "token de evento invalido");
    const now = clockNow();
    await this.db.withTenant(t.tenantId, async (tx) => {
      await tx.execute(sql`
        update channel_messages set opened_at = coalesce(opened_at, ${now}), delivered_at = coalesce(delivered_at, ${now}),
               clicked_at = case when ${event} = 'clicked' then coalesce(clicked_at, ${now}) else clicked_at end,
               status = case when status in ('na_fila','enviada') then 'entregue' else status end
        where id = ${t.messageId} and channel in ('webpush','popup')`);
    });
    return { ok: true };
  }

  // ---------------------------------------------------------------- e-mail: abertura e descadastro (links publicos)

  async emailOpened(token: string): Promise<void> {
    const t = verifyEventToken("open", token);
    if (!t) return;
    await this.db.withTenant(t.tenantId, (tx) => tx.execute(sql`update channel_messages set opened_at = coalesce(opened_at, ${clockNow()}) where id = ${t.messageId} and channel = 'email'`));
  }

  async unsubscribeInfo(token: string): Promise<{ locale: string } | null> {
    const t = verifyEventToken("unsub", token);
    if (!t) return null;
    const m = await this.db.withTenant(t.tenantId, (tx) => one(tx, sql`select locale from channel_messages where id = ${t.messageId}`));
    return m ? { locale: m.locale ?? "pt-BR" } : null;
  }

  async unsubscribeEmail(token: string): Promise<boolean> {
    const t = verifyEventToken("unsub", token);
    if (!t) return false;
    return this.db.withTenant(t.tenantId, async (tx) => {
      const m = await one(tx, sql`select brand_id, player_id from channel_messages where id = ${t.messageId} and channel = 'email'`);
      if (!m) return false;
      await this.optOut(tx, t.tenantId, m.brand_id, m.player_id, "email", "link");
      return true;
    });
  }

  // ---------------------------------------------------------------- relatorio por canal

  /**
   * Por canal (WhatsApp, e-mail, Web Push, pop-up): enviados, entregues, abertos/exibidos, clicados, suprimidos, falhas,
   * jogadores que depositaram na janela depois do envio e custo. Um jogador que recebeu por 2 canais conta nos dois.
   */
  async report(tx: Tx, scope: { campaignId?: string; journeyId?: string; brandId?: string; since?: Date }, windowDays = 7) {
    const days = Math.min(Math.max(Math.floor(windowDays) || 7, 1), 90);
    const cond = (a: string) =>
      scope.campaignId ? sql`${sql.raw(a)}.campaign_id = ${scope.campaignId}`
      : scope.journeyId ? sql`${sql.raw(a)}.source_type = 'journey' and ${sql.raw(a)}.source_id = ${scope.journeyId}`
      : sql`${sql.raw(a)}.brand_id = ${scope.brandId} and ${sql.raw(a)}.created_at >= ${scope.since ?? new Date(0)}`;
    const msgs = sql`
      select 'whatsapp'::text as channel, m.id, m.player_id, m.status, m.dispatched_at as sent_at, m.delivered_at, m.read_at as opened_at,
             exists (select 1 from tracked_links l where l.message_id = m.id and l.clicks > 0) as clicked,
             coalesce(c.actual_cost, c.expected_cost, 0)::float8 as cost, c.currency as currency
      from outbound_messages m left join wa_message_costs c on c.message_id = m.id where ${cond("m")}
      union all
      select cm.channel, cm.id, cm.player_id, cm.status, cm.sent_at, cm.delivered_at, cm.opened_at, cm.clicked_at is not null, cm.cost::float8, cm.currency
      from channel_messages cm where ${cond("cm")}`;
    const counts = await rows(tx, sql`
      with msgs as (${msgs})
      select channel, count(*)::int as total,
             count(*) filter (where status in ('despachada','enviada','entregue','lida'))::int as sent,
             count(*) filter (where delivered_at is not null or status in ('entregue','lida'))::int as delivered,
             count(*) filter (where opened_at is not null or status = 'lida')::int as opened,
             count(*) filter (where clicked)::int as clicked,
             count(*) filter (where status = 'suprimida')::int as suppressed,
             count(*) filter (where status in ('falhou','bloqueada'))::int as failed,
             count(*) filter (where status in ('na_fila','aguardando_janela'))::int as queued,
             coalesce(sum(cost), 0)::float8 as cost, max(currency) as currency
      from msgs group by 1`);
    const deps = await rows(tx, sql`
      with msgs as (${msgs}),
      first_sent as (select channel, player_id, min(sent_at) as at from msgs where sent_at is not null group by 1, 2)
      select f.channel, count(*) filter (where d.amt > 0)::int as depositors, coalesce(sum(d.amt), 0)::text as deposited
      from first_sent f
      cross join lateral (select coalesce(sum(t.amount_base), 0) as amt from transactions t
        where t.player_id = f.player_id and t.kind = 'deposit' and t.status = 'confirmado' and t.occurred_at > f.at and t.occurred_at <= f.at + (${days} * interval '1 day')) d
      group by 1`);
    const by = (c: string) => counts.find((r) => r.channel === c);
    const dep = (c: string) => deps.find((r) => r.channel === c);
    return {
      windowDays: days,
      channels: (["webpush", "popup", "email", "sms", "whatsapp", "inbox"] as Channel[]).filter((c) => by(c)).map((c) => {
        const r = by(c)!;
        return {
          channel: c, paid: isPaidChannel(c), total: r.total, queued: r.queued, sent: r.sent, delivered: r.delivered, opened: r.opened, clicked: r.clicked,
          suppressed: r.suppressed, failed: r.failed, depositors: dep(c)?.depositors ?? 0, depositedBase: Number(dep(c)?.deposited ?? 0).toFixed(2),
          cost: Math.round(r.cost * 10_000) / 10_000, costCurrency: (r.currency as string | null) ?? (isPaidChannel(c) ? null : "USD"),
        };
      }),
    };
  }

  /** Relatorio por canal de uma campanha ou de uma regua. */
  async scopeReport(user: SessionUser, kind: "campaign" | "journey", id: string, windowDays: number) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      if (!UUID.test(id)) throw notFound(kind === "campaign" ? "campanha" : "regua");
      const r = await one(tx, kind === "campaign" ? sql`select brand_id from campaigns where id = ${id}` : sql`select brand_id from journeys where id = ${id}`);
      if (!r) throw notFound(kind === "campaign" ? "campanha" : "regua");
      await this.brands.getBrand(tx, r.brand_id, user);
      return { id, ...(await this.report(tx, kind === "campaign" ? { campaignId: id } : { journeyId: id }, windowDays)) };
    });
  }

  async brandReport(user: SessionUser, brandId: string, days: number, windowDays: number) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      return this.report(tx, { brandId, since: new Date(clockNow().getTime() - Math.min(Math.max(days, 1), 365) * 86_400_000) }, windowDays);
    });
  }
}

/** Parte reutilizavel da entrada (vai para `plan` e volta em queueMulti quando o Web Push nao entrega). */
function planOf(i: MultiInput): PlanInput {
  const { tenantId: _t, brandId: _b, settings: _s, playerId: _p, now: _n, channels: _c, ...rest } = i;
  return rest;
}
