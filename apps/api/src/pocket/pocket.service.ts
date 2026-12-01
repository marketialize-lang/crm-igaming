import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Locale, Role, SessionUser } from "@crm/shared";
import { DbService, arr, one, rows, type Tx } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { AuditService } from "../audit/audit.service.js";
import { ReportsService } from "../money/reports.service.js";
import { MoneyQueueService } from "../money-queue/money-queue.service.js";
import { VipServiceQueueService } from "../money-queue/vip-service-queue.service.js";
import { LiquidityService } from "../liquidity/liquidity.service.js";
import { AiService } from "../ai/ai.service.js";
import { AiSupervisorService } from "../ai/ai-supervisor.js";
import { redactPii } from "../ai/rg-guard.js";
import { ApiException, badRequest, forbidden, notFound } from "../common/http.js";
import { ROLE_PERMISSIONS, can, allowedBrand, type ApiPermission } from "../auth/permissions.js";
import { now as clockNow } from "../common/clock.js";
import { addDaysStr, localDay, localHour, userTimezone } from "../money/common.js";
import {
  ALERT_CATEGORIES, ALERT_KIND_CATEGORY, COMMAND_PERMISSION, CONFIRM_TTL_MS, DEFAULT_ALERTS, LINK_CODE_TTL_MS, POCKET_CHANNELS, POCKET_LOCALES,
  RateLimiter, actionLine, confirmCode, hookId, kindLabel, linkCode, parseCommand, pocketReportText, splitText, timingSafeEqual, tr, withinWaWindow,
  type AgentReport, type AlertCategory, type PocketChannel, type ReportContent,
} from "./pocket-core.js";
import { resetSharedCounters, sharedFirstSeen, sharedHit } from "../common/shared-counter.js";
import { PocketHttpError, assertTtsUrl, ffmpegAvailable, pocketTransport } from "./pocket-transport.js";

const loc = (v: unknown, d: Locale = "pt-BR"): Locale => ((POCKET_LOCALES as string[]).includes(String(v)) ? (v as Locale) : d);
const TTS_LANG: Record<Locale, string> = { "pt-BR": "pt", en: "en", "zh-CN": "zh", es: "es" };

export const telegramSchema = z.object({ botToken: z.string().trim().regex(/^\d{5,15}:[\w-]{20,80}$/, "token do bot invalido").optional(), enabled: z.boolean().default(true) });
export const whatsappSchema = z.object({
  accessToken: z.string().trim().min(10).max(4000).optional(),
  appSecret: z.string().trim().min(8).max(200).optional(),
  phoneNumberId: z.string().trim().regex(/^\d{5,30}$/, "phone number id invalido"),
  displayPhone: z.string().trim().max(30).optional(),
  templateName: z.string().trim().regex(/^[a-z0-9_]{1,512}$/, "nome do modelo invalido"),
  templateLang: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/).default("pt_BR"),
  enabled: z.boolean().default(true),
});
export const ttsSchema = z.object({
  provider: z.enum(["none", "http"]),
  url: z.string().trim().max(400).optional(),
  token: z.string().max(400).optional(),
});
export const linkCodeSchema = z.object({ channel: z.enum(POCKET_CHANNELS), userId: z.string().uuid().optional() });
export const linkPatchSchema = z.object({
  active: z.boolean(), locale: z.enum(["pt-BR", "en", "zh-CN", "es"]).nullable(), reportEnabled: z.boolean(), reportHour: z.number().int().min(0).max(23),
  topActions: z.boolean(), alerts: z.array(z.enum(ALERT_CATEGORIES)).max(10), voice: z.boolean(), dropPct: z.number().int().min(10).max(90),
}).partial();

interface Link {
  id: string; tenant_id: string; user_id: string; channel: PocketChannel; chat_id: string; active: boolean; locale: Locale | null; report_enabled: boolean; report_hour: number;
  top_actions: boolean; alerts: AlertCategory[]; voice: boolean; drop_pct: number; pending_text: string | null; last_inbound_at: Date | null; last_alert_id: string; last_audit_id: string;
}

/**
 * CHEFE NO BOLSO: o dono opera pelo celular. Canais: Telegram (bot do proprio dono) e WhatsApp (numero da BM do dono).
 * Seguranca: so usuarios vinculados por codigo de 6 digitos; webhook com segredo; limite de uso; nenhuma acao de dinheiro sem codigo
 * curto de uso unico; textos sem dados pessoais de jogadores. Auditoria de toda acao com canal e usuario.
 */
/** Limitador em memoria (msg/ia/template) + contadores compartilhados (vinculo/aprovacao, V15-13): `reset()` zera os dois (testes). */
class PocketLimiter extends RateLimiter {
  override reset(): void { super.reset(); resetSharedCounters(); }
}

@Injectable()
export class PocketService {
  private readonly log = new Logger("Pocket");
  readonly limiter = new PocketLimiter();
  private lastTick = 0;

  constructor(private readonly db: DbService, private readonly crypto: CryptoService, private readonly audit: AuditService, private readonly reports: ReportsService, private readonly moduleRef: ModuleRef) {}

  private get queue() { return this.moduleRef.get(MoneyQueueService, { strict: false }); }
  private get vipQueue() { return this.moduleRef.get(VipServiceQueueService, { strict: false }); }
  private get liquidity() { return this.moduleRef.get(LiquidityService, { strict: false }); }
  private ai(): AiService | null { try { return this.moduleRef.get(AiService, { strict: false }); } catch { return null; } }
  private supervisor(): AiSupervisorService | null { try { return this.moduleRef.get(AiSupervisorService, { strict: false }); } catch { return null; } }

  // ------------------------------------------------------------------ sessao do usuario vinculado
  private async loadSession(tx: Tx, userId: string): Promise<SessionUser | null> {
    const r = await one(tx, sql`
      select u.id, u.tenant_id, u.name, u.email, u.role, u.brand_ids, u.locale, t.base_currency from users u join tenants t on t.id = u.tenant_id where u.id = ${userId} and u.active`);
    if (!r) return null;
    return {
      id: r.id, tenantId: r.tenant_id, name: r.name, email: r.email, role: r.role as Role, permissions: [...(ROLE_PERMISSIONS[r.role as Role] ?? [])] as SessionUser["permissions"],
      locale: r.locale as Locale, brandIds: r.brand_ids === null ? "all" : (r.brand_ids as string[]), baseCurrency: r.base_currency ?? "USD",
    };
  }

  // ------------------------------------------------------------------ configuracao (painel)
  private baseUrl() { return `${process.env.PUBLIC_API_URL ?? process.env.PUBLIC_BASE_URL ?? "http://localhost:3000"}`.replace(/\/+$/, ""); }
  private hookUrl(ch: PocketChannel, id: string) { return `${this.baseUrl()}/api/v1/public/pocket/${ch}/${id}`; }

  async getConfig(user: SessionUser) {
    const admin = can(user, "users.manage");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const ch = await rows(tx, sql`select * from pocket_channels`);
      const st = await one(tx, sql`select tts from pocket_settings`);
      const tg = ch.find((c) => c.channel === "telegram"), wa = ch.find((c) => c.channel === "whatsapp");
      const links = await rows(tx, sql`
        select l.*, u.name as user_name, u.role as user_role from pocket_links l join users u on u.id = l.user_id ${admin ? sql`` : sql`where l.user_id = ${user.id}`} order by l.linked_at`);
      const tts = (st?.tts ?? { provider: "none" }) as { provider: string; url?: string; tokenEnc?: string };
      return {
        canConfigure: admin, alertCategories: ALERT_CATEGORIES, defaultAlerts: DEFAULT_ALERTS,
        telegram: tg ? { configured: true, enabled: tg.enabled, botUsername: tg.config?.botUsername ?? null, webhookUrl: admin ? this.hookUrl("telegram", tg.hook_id) : null } : { configured: false, enabled: false, botUsername: null, webhookUrl: null },
        whatsapp: wa ? {
          configured: true, enabled: wa.enabled, phoneNumberId: wa.config?.phoneNumberId ?? null, displayPhone: wa.config?.displayPhone ?? null, templateName: wa.config?.templateName ?? null,
          templateLang: wa.config?.templateLang ?? "pt_BR", hasAppSecret: !!wa.secret_enc, webhookUrl: admin ? this.hookUrl("whatsapp", wa.hook_id) : null, verifyToken: admin ? wa.config?.verifyToken ?? null : null,
        } : { configured: false, enabled: false, phoneNumberId: null, displayPhone: null, templateName: null, templateLang: "pt_BR", hasAppSecret: false, webhookUrl: null, verifyToken: null },
        tts: { provider: tts.provider, url: tts.url ?? null, hasToken: !!tts.tokenEnc, ffmpeg: await ffmpegAvailable() },
        links: links.map((l) => this.linkView(l)),
      };
    });
  }

  private linkView(l: Record<string, any>) {
    return {
      id: l.id, userId: l.user_id, userName: l.user_name ?? null, userRole: l.user_role ?? null, channel: l.channel, chatHint: l.channel === "whatsapp" ? `…${String(l.chat_id).slice(-4)}` : `…${String(l.chat_id).slice(-4)}`,
      active: l.active, locale: l.locale, reportEnabled: l.report_enabled, reportHour: l.report_hour, topActions: l.top_actions, alerts: l.alerts, voice: l.voice, dropPct: l.drop_pct,
      linkedAt: l.linked_at, windowOpen: l.channel === "whatsapp" ? withinWaWindow(l.last_inbound_at, clockNow().getTime()) : null,
    };
  }

  private needAdmin(user: SessionUser) { if (!can(user, "users.manage")) throw forbidden("so dono/admin configura os canais do Chefe no bolso"); }

  async putTelegram(user: SessionUser, b: z.infer<typeof telegramSchema>, ip?: string) {
    this.needAdmin(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await one(tx, sql`select * from pocket_channels where channel = 'telegram'`);
      if (!b.botToken && !cur) throw badRequest("informe o token do bot (@BotFather)");
      let tokenEnc = cur?.token_enc as string | undefined, secretEnc = cur?.secret_enc as string | undefined, hid = cur?.hook_id as string | undefined;
      let username = cur?.config?.botUsername ?? null;
      if (b.botToken) {
        let me: any;
        try { me = await pocketTransport.telegram(b.botToken, "getMe", {}); } catch (e) { throw new ApiException(HttpStatus.BAD_REQUEST, "telegram_token", (e as Error).message); }
        username = me?.username ?? null;
        tokenEnc = this.crypto.encrypt(b.botToken);
        hid = hookId();
        const secret = hookId().slice(0, 32).replace(/[^A-Za-z0-9_-]/g, "x");
        secretEnc = this.crypto.encrypt(secret);
        try { await pocketTransport.telegram(b.botToken, "setWebhook", { url: this.hookUrl("telegram", hid), secret_token: secret, allowed_updates: ["message"], drop_pending_updates: true }); } catch (e) { throw new ApiException(HttpStatus.BAD_REQUEST, "telegram_webhook", (e as Error).message); }
      }
      await tx.execute(sql`
        insert into pocket_channels (tenant_id, channel, hook_id, enabled, token_enc, secret_enc, config, updated_by, updated_at)
        values (${user.tenantId}, 'telegram', ${hid!}, ${b.enabled}, ${tokenEnc!}, ${secretEnc!}, ${JSON.stringify({ botUsername: username })}::jsonb, ${user.id}, now())
        on conflict (tenant_id, channel) do update set hook_id = excluded.hook_id, enabled = excluded.enabled, token_enc = excluded.token_enc, secret_enc = excluded.secret_enc, config = excluded.config, updated_by = excluded.updated_by, updated_at = now()`);
      await this.audit.log(tx, user.tenantId, user, "pocket.channel_save", { type: "pocket_channel", id: "telegram" }, { enabled: b.enabled, tokenChanged: !!b.botToken }, ip);
      return { ok: true, botUsername: username };
    });
  }

  async putWhatsapp(user: SessionUser, b: z.infer<typeof whatsappSchema>, ip?: string) {
    this.needAdmin(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await one(tx, sql`select * from pocket_channels where channel = 'whatsapp'`);
      if (!b.accessToken && !cur) throw badRequest("informe o token de acesso da BM");
      const cfg = { phoneNumberId: b.phoneNumberId, displayPhone: b.displayPhone ?? null, templateName: b.templateName, templateLang: b.templateLang, verifyToken: cur?.config?.verifyToken ?? hookId().slice(0, 24) };
      await tx.execute(sql`
        insert into pocket_channels (tenant_id, channel, hook_id, enabled, token_enc, secret_enc, config, updated_by, updated_at)
        values (${user.tenantId}, 'whatsapp', ${cur?.hook_id ?? hookId()}, ${b.enabled}, ${b.accessToken ? this.crypto.encrypt(b.accessToken) : cur!.token_enc}, ${b.appSecret ? this.crypto.encrypt(b.appSecret) : cur?.secret_enc ?? null}, ${JSON.stringify(cfg)}::jsonb, ${user.id}, now())
        on conflict (tenant_id, channel) do update set enabled = excluded.enabled, token_enc = excluded.token_enc, secret_enc = excluded.secret_enc, config = excluded.config, updated_by = excluded.updated_by, updated_at = now()`);
      await this.audit.log(tx, user.tenantId, user, "pocket.channel_save", { type: "pocket_channel", id: "whatsapp" }, { enabled: b.enabled, tokenChanged: !!b.accessToken }, ip);
      return { ok: true };
    });
  }

  async deleteChannel(user: SessionUser, channel: string, ip?: string) {
    this.needAdmin(user);
    if (!(POCKET_CHANNELS as readonly string[]).includes(channel)) throw notFound("canal");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await one(tx, sql`select token_enc from pocket_channels where channel = ${channel}`);
      if (channel === "telegram" && cur?.token_enc) await pocketTransport.telegram(this.crypto.decrypt(cur.token_enc), "deleteWebhook", {}).catch(() => undefined);
      await tx.execute(sql`delete from pocket_links where channel = ${channel}`);
      await tx.execute(sql`delete from pocket_channels where channel = ${channel}`);
      await this.audit.log(tx, user.tenantId, user, "pocket.channel_delete", { type: "pocket_channel", id: channel }, {}, ip);
      return { ok: true };
    });
  }

  async putTts(user: SessionUser, b: z.infer<typeof ttsSchema>, ip?: string) {
    this.needAdmin(user);
    if (b.provider === "http") {
      if (!b.url) throw badRequest("informe a URL do servico de voz");
      try { assertTtsUrl(b.url); } catch (e) { throw badRequest((e as Error).message); }
    }
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = ((await one(tx, sql`select tts from pocket_settings`))?.tts ?? {}) as { tokenEnc?: string };
      // V15-2 (mesmo padrao): trocar a URL do servico de voz nao reaproveita o token guardado (ele iria ao novo destino).
      const prevUrl = String(((await one(tx, sql`select tts from pocket_settings`))?.tts as { url?: string } | undefined)?.url ?? "").trim().replace(/\/+$/, "").toLowerCase();
      const urlMoved = !!cur.tokenEnc && prevUrl !== String(b.url ?? "").trim().replace(/\/+$/, "").toLowerCase();
      if (urlMoved && b.token === undefined) throw badRequest("ao trocar a URL do servico de voz reenvie o token (ou envie vazio para apagar)");
      const tokenEnc = b.token === undefined ? cur.tokenEnc : b.token.trim() ? this.crypto.encrypt(b.token.trim()) : undefined;
      const tts = b.provider === "none" ? { provider: "none" } : { provider: "http", url: b.url, ...(tokenEnc ? { tokenEnc } : {}) };
      await tx.execute(sql`
        insert into pocket_settings (tenant_id, tts, updated_by, updated_at) values (${user.tenantId}, ${JSON.stringify(tts)}::jsonb, ${user.id}, now())
        on conflict (tenant_id) do update set tts = excluded.tts, updated_by = excluded.updated_by, updated_at = now()`);
      await this.audit.log(tx, user.tenantId, user, "pocket.tts_save", { type: "pocket_settings" }, { provider: b.provider, urlChanged: urlMoved }, ip);
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------ vinculo
  async createLinkCode(user: SessionUser, b: z.infer<typeof linkCodeSchema>, ip?: string) {
    const target = b.userId ?? user.id;
    if (target !== user.id && !can(user, "users.manage")) throw forbidden("so dono/admin gera codigo para outro usuario");
    if (!can(user, "profit.read") && target === user.id) throw forbidden("o Chefe no bolso e para dono, admin e gestor");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const ch = await one(tx, sql`select enabled, config from pocket_channels where channel = ${b.channel}`);
      if (!ch?.enabled) throw new ApiException(HttpStatus.CONFLICT, "channel_not_configured", "configure o canal antes de vincular");
      const u = await one(tx, sql`select id from users where id = ${target} and active`);
      if (!u) throw notFound("usuario");
      await tx.execute(sql`update pocket_link_codes set used_at = now() where user_id = ${target} and channel = ${b.channel} and used_at is null`);
      const code = linkCode();
      const expires = new Date(clockNow().getTime() + LINK_CODE_TTL_MS);
      await tx.execute(sql`insert into pocket_link_codes (tenant_id, user_id, channel, code_hash, expires_at) values (${user.tenantId}, ${target}, ${b.channel}, ${this.codeHash(user.tenantId, b.channel, code)}, ${expires})`);
      await this.audit.log(tx, user.tenantId, user, "pocket.link_code", { type: "user", id: target }, { channel: b.channel }, ip);
      return {
        code, expiresAt: expires.toISOString(),
        deepLink: b.channel === "telegram" && ch.config?.botUsername ? `https://t.me/${ch.config.botUsername}?start=${code}` : null,
        instruction: b.channel === "telegram" ? `Envie ${code} ao seu bot no Telegram` : `Envie ${code} pelo WhatsApp para ${ch.config?.displayPhone ?? "o numero da sua BM"}`,
      };
    });
  }
  private codeHash(tenantId: string, channel: string, code: string) { return this.crypto.lookupHash(`pocket:${tenantId}:${channel}:${code}`); }

  async patchLink(user: SessionUser, id: string, b: z.infer<typeof linkPatchSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const l = await one(tx, sql`select * from pocket_links where id = ${id}`);
      if (!l || (l.user_id !== user.id && !can(user, "users.manage"))) throw notFound("vinculo");
      if (b.voice) {
        const tts = (await one(tx, sql`select tts from pocket_settings`))?.tts;
        if (tts?.provider !== "http") throw new ApiException(HttpStatus.CONFLICT, "tts_not_configured", "configure o servico de voz antes");
      }
      const n = { ...l, ...{ active: b.active, locale: b.locale, report_enabled: b.reportEnabled, report_hour: b.reportHour, top_actions: b.topActions, voice: b.voice, drop_pct: b.dropPct } };
      for (const k of Object.keys(n)) if ((n as any)[k] === undefined) (n as any)[k] = (l as any)[k];
      const alerts = b.alerts ?? l.alerts;
      await tx.execute(sql`
        update pocket_links set active = ${n.active}, locale = ${n.locale}, report_enabled = ${n.report_enabled}, report_hour = ${n.report_hour}, top_actions = ${n.top_actions},
          voice = ${n.voice}, drop_pct = ${n.drop_pct}, alerts = ${JSON.stringify(alerts)}::jsonb where id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "pocket.link_update", { type: "pocket_link", id }, { channel: l.channel }, ip);
      return { ok: true };
    });
  }

  async deleteLink(user: SessionUser, id: string, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const l = await one(tx, sql`select user_id, channel from pocket_links where id = ${id}`);
      if (!l || (l.user_id !== user.id && !can(user, "users.manage"))) throw notFound("vinculo");
      await tx.execute(sql`delete from pocket_links where id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "pocket.unlink", { type: "user", id: l.user_id }, { channel: l.channel }, ip);
      return { ok: true };
    });
  }

  /** Envia o 日报 de agora para o proprio canal (teste de ponta a ponta). */
  async sendTest(user: SessionUser, id: string) {
    const r = await this.db.withTenant(user.tenantId, async (tx) => {
      const l = await one<any>(tx, sql`select * from pocket_links where id = ${id}`);
      if (!l || (l.user_id !== user.id && !can(user, "users.manage"))) throw notFound("vinculo");
      return l as Link;
    });
    const ok = await this.deliver(user.tenantId, r, `${tr(loc(r.locale, user.locale), "linked")}`, "test");
    return { ok };
  }

  // ------------------------------------------------------------------ webhooks (publicos)
  private async hookChannel(hook: string, expect: PocketChannel): Promise<{ tenantId: string; row: Record<string, any> } | null> {
    if (!/^[\w-]{20,64}$/.test(hook)) return null;
    const t = (await this.db.rawRows<{ tenant_id: string; channel: string }>(sql`select tenant_id, channel from pocket_hook_tenant(${hook})`))[0];
    if (!t || t.channel !== expect) return null;
    const row = await this.db.withTenant(t.tenant_id, (tx) => one(tx, sql`select * from pocket_channels where channel = ${expect} and hook_id = ${hook} and enabled`));
    return row ? { tenantId: t.tenant_id, row } : null;
  }

  async telegramWebhook(hook: string, secretHeader: string | undefined, body: any): Promise<void> {
    const c = await this.hookChannel(hook, "telegram");
    if (!c) throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "nao encontrado");
    const secret = c.row.secret_enc ? this.crypto.decrypt(c.row.secret_enc) : "";
    if (!secretHeader || !this.safeEq(secretHeader, secret)) throw new ApiException(HttpStatus.UNAUTHORIZED, "unauthorized", "segredo invalido");
    // V15-13: replay do mesmo update (o Telegram numera) e ignorado.
    if (body?.update_id !== undefined && !(await sharedFirstSeen(`tg:${c.tenantId}:${String(body.update_id).slice(0, 40)}`, 3600))) return;
    const m = body?.message;
    const chatId = m?.chat?.id, text = typeof m?.text === "string" ? m.text : null;
    if (m?.chat?.type !== "private" || chatId === undefined || text === null) return; // so conversa privada, so texto
    await this.inbound(c.tenantId, "telegram", String(chatId), text);
  }

  whatsappVerify(hook: string, q: Record<string, unknown>): Promise<string | null> {
    return this.hookChannel(hook, "whatsapp").then((c) => (c && q["hub.mode"] === "subscribe" && typeof q["hub.verify_token"] === "string" && this.safeEq(q["hub.verify_token"], String(c.row.config?.verifyToken ?? "")) ? String(q["hub.challenge"] ?? "") : null));
  }

  async whatsappWebhook(hook: string, raw: Buffer | undefined, signature: string | undefined, body: any): Promise<void> {
    const c = await this.hookChannel(hook, "whatsapp");
    if (!c) throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "nao encontrado");
    const appSecret = c.row.secret_enc ? this.crypto.decrypt(c.row.secret_enc) : null;
    if (!appSecret) throw new ApiException(HttpStatus.UNAUTHORIZED, "unauthorized", "configure o app secret da BM para receber mensagens");
    const expected = `sha256=${createHmac("sha256", appSecret).update(raw ?? Buffer.alloc(0)).digest("hex")}`;
    if (!signature || !this.safeEq(signature, expected)) throw new ApiException(HttpStatus.UNAUTHORIZED, "unauthorized", "assinatura invalida");
    for (const e of body?.entry ?? []) for (const ch of e?.changes ?? []) {
      if (ch?.value?.metadata?.phone_number_id && String(ch.value.metadata.phone_number_id) !== String(c.row.config?.phoneNumberId)) continue;
      for (const m of ch?.value?.messages ?? []) {
        if (typeof m?.from !== "string") continue;
        if (typeof m?.id === "string" && !(await sharedFirstSeen(`wa:${c.tenantId}:${m.id.slice(0, 120)}`, 3600))) continue; // V15-13: replay do mesmo wamid
        await this.inbound(c.tenantId, "whatsapp", m.from.replace(/\D/g, ""), m.type === "text" ? String(m.text?.body ?? "") : "");
      }
    }
  }

  private safeEq(a: string, b: string): boolean {
    const x = Buffer.from(a), y = Buffer.from(b);
    return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
  }

  // ------------------------------------------------------------------ mensagem recebida
  /** Ponto unico de entrada dos dois canais (tambem usado nos testes). */
  async inbound(tenantId: string, channel: PocketChannel, chatId: string, text: string): Promise<void> {
    const key = `${tenantId}:${channel}:${chatId}`;
    const cmd = parseCommand(text);
    const link = await this.db.withTenant(tenantId, (tx) => one<any>(tx, sql`select * from pocket_links where channel = ${channel} and chat_id = ${chatId} and active`)) as Link | undefined;
    if (!this.limiter.allow(`msg:${key}`, 20, 60_000)) {
      if (link && this.limiter.allow(`warn:${key}`, 1, 60_000)) await this.send(tenantId, link, tr(loc(link.locale), "limited"), false);
      return;
    }
    if (!link) { // desconhecido: so o codigo de vinculo e tratado; o resto e ignorado em silencio
      if (cmd.cmd === "link") await this.tryLink(tenantId, channel, chatId, cmd.code);
      return;
    }
    if (channel === "whatsapp") await this.db.withTenant(tenantId, (tx) => tx.execute(sql`update pocket_links set last_inbound_at = ${clockNow()} where id = ${link.id}`));
    const session = await this.db.withTenant(tenantId, (tx) => this.loadSession(tx, link.user_id));
    if (!session) { await this.db.withTenant(tenantId, (tx) => tx.execute(sql`update pocket_links set active = false where id = ${link.id}`)); return; }
    const L = loc(link.locale, session.locale);
    if (link.pending_text) { // WhatsApp: entrega o que ficou esperando a janela abrir
      await this.db.withTenant(tenantId, (tx) => tx.execute(sql`update pocket_links set pending_text = null where id = ${link.id}`));
      await this.send(tenantId, { ...link, last_inbound_at: clockNow() }, link.pending_text, false);
      if (cmd.cmd === "ask" || cmd.cmd === "link") return;
    }
    const ip = `pocket:${channel}`;
    const need = (p: ApiPermission) => can(session, p);
    try {
      switch (cmd.cmd) {
        case "link": return void (await this.send(tenantId, link, tr(L, "linked"), false));
        case "ajuda": return void (await this.send(tenantId, link, tr(L, "help"), false));
        case "voz": return void (await this.toggleVoice(tenantId, link, L));
        case "hoje": case "ontem": {
          if (!need(COMMAND_PERMISSION[cmd.cmd])) return void (await this.send(tenantId, link, tr(L, "denied"), false));
          return void (await this.send(tenantId, link, await this.reportText(session, L, cmd.cmd === "hoje"), true));
        }
        case "alertas": {
          if (!need("profit.read")) return void (await this.send(tenantId, link, tr(L, "denied"), false));
          return void (await this.send(tenantId, link, await this.alertsText(session, L), true));
        }
        case "saque": {
          if (!need("profit.read")) return void (await this.send(tenantId, link, tr(L, "denied"), false));
          return void (await this.send(tenantId, link, await this.withdrawText(session, L), true));
        }
        case "fila": {
          if (!need("profit.read")) return void (await this.send(tenantId, link, tr(L, "denied"), false));
          return void (await this.send(tenantId, link, (await this.topActionsText(session, link, L, 3, true)).join("\n") || tr(L, "queueEmpty"), true));
        }
        case "aprovar": case "recusar":
          return void (await this.send(tenantId, link, await this.decide(session, link, L, cmd.cmd, cmd.code, ip), false));
        case "ask": return void (await this.send(tenantId, link, await this.askAi(session, link, L, cmd.text, ip), true));
      }
    } catch (e) {
      this.log.warn(`pocket ${channel}: ${(e as Error).message}`);
      await this.send(tenantId, link, tr(L, "aiOff"), false).catch(() => undefined);
    }
  }

  private async tryLink(tenantId: string, channel: PocketChannel, chatId: string, code: string): Promise<void> {
    const ok = (await sharedHit(`pocket:link:${tenantId}:${channel}:${chatId}`, 900)) <= 5 && (await sharedHit(`pocket:linkT:${tenantId}`, 900)) <= 40; // V15-13: Redis (vale com varios processos)
    const reply = async (msg: string, l: Locale = "pt-BR") => this.rawSend(tenantId, channel, chatId, msg, l);
    if (!ok) return void (await reply(tr("pt-BR", "limited")));
    const res = await this.db.withTenant(tenantId, async (tx) => {
      const c = await one(tx, sql`
        update pocket_link_codes set used_at = now() where id = (select id from pocket_link_codes where channel = ${channel} and code_hash = ${this.codeHash(tenantId, channel, code)} and used_at is null and expires_at > ${clockNow()} limit 1)
        returning user_id`);
      if (!c) return null;
      const taken = await one(tx, sql`select user_id from pocket_links where channel = ${channel} and chat_id = ${chatId} and user_id <> ${c.user_id}`);
      if (taken) return null;
      const s = await this.loadSession(tx, c.user_id);
      if (!s) return null;
      const cur = (await one(tx, sql`select coalesce(max(id), 0)::text as a from money_alerts`))?.a ?? "0";
      const aud = (await one(tx, sql`select coalesce(max(id), 0)::text as a from audit_log`))?.a ?? "0";
      await tx.execute(sql`
        insert into pocket_links (tenant_id, user_id, channel, chat_id, locale, last_alert_id, last_audit_id, last_inbound_at)
        values (${tenantId}, ${s.id}, ${channel}, ${chatId}, ${s.locale}, ${cur}, ${aud}, ${channel === "whatsapp" ? clockNow() : null})
        on conflict (tenant_id, user_id, channel) do update set chat_id = excluded.chat_id, active = true, last_alert_id = excluded.last_alert_id, last_audit_id = excluded.last_audit_id, last_inbound_at = excluded.last_inbound_at`);
      await this.audit.log(tx, tenantId, s, "pocket.link", { type: "user", id: s.id }, { channel }, `pocket:${channel}`);
      return s.locale;
    });
    await reply(tr(res ?? "pt-BR", res ? "linked" : "badLink"), res ?? "pt-BR");
  }

  private async toggleVoice(tenantId: string, link: Link, L: Locale) {
    const on = !link.voice;
    const tts = await this.db.withTenant(tenantId, async (tx) => {
      const t = (await one(tx, sql`select tts from pocket_settings`))?.tts;
      if (on && t?.provider !== "http") return false;
      await tx.execute(sql`update pocket_links set voice = ${on} where id = ${link.id}`);
      return true;
    });
    await this.send(tenantId, link, tr(L, !tts ? "voiceNA" : on ? "voiceOn" : "voiceOff"), false);
  }

  // ------------------------------------------------------------------ conteudo
  /** 日报 (ontem; ou o parcial de hoje) montado pelo ReportsService, em texto curto sem dados de jogador. */
  async reportText(user: SessionUser, L: Locale, today = false, topActions: string[] = []): Promise<string> {
    const content = await this.db.withTenant(user.tenantId, async (tx) => {
      const tz = await userTimezone(tx, user.id);
      const date = today ? localDay(clockNow(), tz) : addDaysStr(localDay(clockNow(), tz), -1);
      return this.reports.build(tx, { id: user.id, tenantId: user.tenantId, brandIds: user.brandIds, canManage: can(user, "teams.manage") || can(user, "users.manage") }, "all", null, date, L);
    });
    let agentReport: AgentReport | undefined;
    if (can(user, "settings.manage")) {
      try { agentReport = await this.supervisor()?.overview(user); } catch { /* relatório financeiro continua disponível */ }
    }
    const t = pocketReportText(content as unknown as ReportContent, L, topActions, agentReport);
    return today ? `${tr(L, "todayTitle")}\n${t}` : t;
  }

  /** As N melhores acoes da fila com valor esperado; `withCodes` emite codigos de confirmacao (so para quem pode executar). */
  async topActionsText(user: SessionUser, link: Link, L: Locale, n: number, withCodes: boolean): Promise<string[]> {
    const q = await this.queue.list(user);
    const top = q.items.slice(0, n);
    if (!top.length) return [];
    const lines: string[] = [];
    const canRun = can(user, "profit.manage");
    await this.db.withTenant(user.tenantId, async (tx) => {
      if (withCodes && canRun) await tx.execute(sql`update pocket_confirmations set used_at = now() where link_id = ${link.id} and used_at is null`);
      for (const a of top) {
        let code: string | null = null;
        if (withCodes && canRun && a.mode === "execute") {
          code = confirmCode();
          await tx.execute(sql`
            insert into pocket_confirmations (tenant_id, link_id, user_id, code, action_key, summary, expires_at)
            values (${user.tenantId}, ${link.id}, ${user.id}, ${code}, ${a.key}, ${a.summary.slice(0, 200)}, ${new Date(clockNow().getTime() + CONFIRM_TTL_MS)})`);
        }
        lines.push(actionLine(L, a, q.currency, code));
      }
    });
    if (withCodes && canRun && lines.some((l) => / — [A-Z2-9]{5}$/.test(l))) lines.push(tr(L, "queueHow"));
    return [`${tr(L, "queueTitle")}:`, ...lines, `${tr(L, "total")}: ${Number(q.totalExpected.mid).toFixed(2)} ${q.currency}`];
  }

  private async alertsText(user: SessionUser, L: Locale): Promise<string> {
    const since = new Date(clockNow().getTime() - 24 * 3_600_000);
    const lines = await this.db.withTenant(user.tenantId, async (tx) => {
      const a = await rows(tx, sql`
        select a.kind, a.brand_id, b.name as brand, count(*)::int as n from money_alerts a join brands b on b.id = a.brand_id
        where a.at >= ${since} group by 1, 2, 3 order by 4 desc limit 15`);
      return a.filter((x) => allowedBrand(user, x.brand_id)).map((x) => this.alertLine(L, x.kind, x.brand, x.n));
    });
    return lines.length ? `${tr(L, "alertsTitle")}:\n${lines.join("\n")}` : tr(L, "alertsNone");
  }

  private alertLine(L: Locale, kind: string, brand: string | null, n: number): string {
    const cat = ALERT_KIND_CATEGORY[kind];
    const name = cat ? tr(L, { autopausa: "alertAutopausa", liquidez: "alertLiquidez", baleia: "alertBaleia", queda_depositos: "alertQueda", pagamentos: "alertPagamentos", saques: "alertSaques", vip: "alertVip" }[cat]) : kind;
    return `- ${name}${brand ? ` (${brand})` : ""}${n > 1 ? ` x${n}` : ""}`;
  }

  private async withdrawText(user: SessionUser, L: Locale): Promise<string> {
    const r = await this.liquidity.radar(user, {});
    const risky = r.channels.filter((c: any) => c.active && c.forecast && c.forecast.hoursToFloor !== null).slice(0, 6);
    if (!risky.length) return `${tr(L, "withdrawTitle")}\n${tr(L, "withdrawNone")}`;
    return [tr(L, "withdrawTitle"), ...risky.map((c: any) => `- ${c.name}: ${c.forecast.hoursToFloor}h (${tr(L, "hoursLeft")}); ${tr(L, "topup")} ${c.forecast.suggestedTopup} ${c.currency}`)].join("\n");
  }

  /** Pergunta livre -> "pergunte aos dados" da IA (so consultas da lista fechada). Sem IA: orienta os comandos fixos. */
  private async askAi(user: SessionUser, link: Link, L: Locale, question: string, ip: string): Promise<string> {
    const ai = this.ai();
    if (!can(user, "dashboard.read") || !question.trim()) return tr(L, "denied"); // V15-14: mesma permissao do HTTP
    if (!this.limiter.allow(`ai:${link.id}`, 6, 60_000)) return tr(L, "limited");
    if (!ai || !(await ai.status(user)).configured) return tr(L, "noAi");
    const r = await ai.ask(user, { question: redactPii(question).slice(0, 500), lang: L }, ip);
    return redactPii([r.answer, ...r.figures.map((f) => `${f.label}: ${f.value}`)].join("\n"));
  }

  // ------------------------------------------------------------------ aprovar / recusar (codigo curto de uso unico)
  private async decide(user: SessionUser, link: Link, L: Locale, which: "aprovar" | "recusar", code: string, ip: string): Promise<string> {
    if (!can(user, "profit.manage")) return tr(L, "denied");
    if (!code) return tr(L, "noCode");
    if ((await sharedHit(`pocket:code:${link.id}`, 900)) > 5) return tr(L, "limited"); // V15-13: Redis
    const claimed = await this.db.withTenant(user.tenantId, (tx) => one(tx, sql`
      update pocket_confirmations set used_at = ${clockNow()}, decision = ${which === "aprovar" ? "aprovada" : "recusada"}
      where id = (select id from pocket_confirmations where link_id = ${link.id} and user_id = ${user.id} and code = ${code} and used_at is null and expires_at > ${clockNow()} limit 1)
      returning action_key, summary`));
    if (!claimed) return tr(L, "badCode");
    const audit = (action: string, extra: Record<string, unknown> = {}) => this.db.withTenant(user.tenantId, (tx) => this.audit.log(tx, user.tenantId, user, action, { type: "money_queue", id: claimed.action_key }, { channel: link.channel, ...extra }, ip));
    if (which === "recusar") { await audit("pocket.reject"); return `${tr(L, "rejected")}: ${claimed.summary}`; }
    try {
      const r = await this.queue.run(user, claimed.action_key, { confirm: true }, ip);
      await audit("pocket.approve", { mode: r.mode });
      return `${tr(L, "approved")}: ${claimed.summary}`;
    } catch (e) {
      const code2 = e instanceof ApiException ? ((e.getResponse() as any)?.error?.code as string) : "";
      await audit("pocket.approve_failed", { error: code2 || "erro" });
      return code2 === "action_stale" ? tr(L, "stale") : code2 === "forbidden" ? tr(L, "denied") : tr(L, "aiOff");
    }
  }

  // ------------------------------------------------------------------ envio
  private async channelCfg(tenantId: string, channel: PocketChannel) {
    const c = await this.db.withTenant(tenantId, (tx) => one(tx, sql`select * from pocket_channels where channel = ${channel} and enabled`));
    return c ? { token: this.crypto.decrypt(c.token_enc as string), config: c.config as Record<string, any> } : null;
  }

  /** Resposta a mensagem recebida (janela aberta). */
  private send(tenantId: string, link: Link, text: string, allowVoice: boolean): Promise<boolean> {
    return this.rawSend(tenantId, link.channel, link.chat_id, text, loc(link.locale), allowVoice && link.voice);
  }

  private async rawSend(tenantId: string, channel: PocketChannel, chatId: string, text: string, L: Locale, voice = false): Promise<boolean> {
    const cfg = await this.channelCfg(tenantId, channel);
    if (!cfg) return false;
    const safe = text; // textos montados aqui nao levam dado de jogador; a resposta da IA ja passa por redactPii
    try {
      for (const part of splitText(safe)) {
        if (channel === "telegram") await pocketTransport.telegram(cfg.token, "sendMessage", { chat_id: chatId, text: part, disable_web_page_preview: true });
        else await pocketTransport.whatsapp(cfg.token, cfg.config.phoneNumberId, { to: chatId, type: "text", text: { body: part.slice(0, 4000), preview_url: false } });
      }
    } catch (e) { this.log.warn(`envio ${channel}: ${(e as Error).message}`); return false; }
    if (voice) await this.sendVoice(tenantId, channel, chatId, safe, L, cfg).catch((e) => this.log.warn(`voz: ${(e as Error).message}`));
    return true;
  }

  private async sendVoice(tenantId: string, channel: PocketChannel, chatId: string, text: string, L: Locale, cfg: { token: string; config: Record<string, any> }) {
    const tts = (await this.db.withTenant(tenantId, (tx) => one(tx, sql`select tts from pocket_settings`)))?.tts as { provider?: string; url?: string; tokenEnc?: string } | undefined;
    if (tts?.provider !== "http" || !tts.url) return;
    const spoken = text.replace(/\s*\n+\s*/g, ". ").replace(/[A-Z2-9]{5}\b/g, "").slice(0, 900);
    const r = await pocketTransport.tts({ url: tts.url, token: tts.tokenEnc ? this.crypto.decrypt(tts.tokenEnc) : null }, spoken, TTS_LANG[L], L);
    const opus = /ogg|opus/i.test(r.mime) ? r.audio : await pocketTransport.toOpus(r.audio);
    const audio = opus ?? r.audio, mime = opus ? "audio/ogg" : r.mime;
    if (channel === "telegram") await pocketTransport.telegramVoice(cfg.token, chatId, audio, mime, !!opus);
    else {
      const id = await pocketTransport.whatsappUpload(cfg.token, cfg.config.phoneNumberId, audio, mime);
      await pocketTransport.whatsapp(cfg.token, cfg.config.phoneNumberId, { to: chatId, type: "audio", audio: { id } });
    }
  }

  /**
   * Envio proativo (日报, alertas). WhatsApp fora da janela de 24h: so o template de utilidade aprovado abre a conversa e o texto fica
   * guardado ate o usuario responder.
   */
  async deliver(tenantId: string, link: Link, text: string, kind: string): Promise<boolean> {
    const L = loc(link.locale);
    if (link.channel === "telegram" || withinWaWindow(link.last_inbound_at, clockNow().getTime())) return this.send(tenantId, link, text, true);
    const cfg = await this.channelCfg(tenantId, "whatsapp");
    if (!cfg?.config.templateName) return false;
    await this.db.withTenant(tenantId, (tx) => tx.execute(sql`
      update pocket_links set pending_text = left(coalesce(pending_text || E'\n\n', '') || ${text}, 3500) where id = ${link.id}`));
    if (!this.limiter.allow(`tpl:${link.id}`, 1, 6 * 3_600_000)) return true; // um template por vez ate o usuario responder
    try {
      await pocketTransport.whatsapp(cfg.token, cfg.config.phoneNumberId, {
        to: link.chat_id, type: "template",
        template: { name: cfg.config.templateName, language: { code: cfg.config.templateLang ?? "pt_BR" }, components: [{ type: "body", parameters: [{ type: "text", text: `${kind === "report" ? tr(L, "reportOpen") : tr(L, "openAlert")}`.slice(0, 120) }] }] },
      });
      return true;
    } catch (e) { this.log.warn(`template ${kind}: ${(e as Error).message}`); return false; }
  }

  // ------------------------------------------------------------------ agendador (worker)
  async tick(force = false): Promise<number> {
    if (!force && Date.now() - this.lastTick < 60_000) return 0;
    this.lastTick = Date.now();
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let sent = 0;
    for (const t of tenants) {
      try {
        const links = await this.db.withTenant(t.id, (tx) => rows<any>(tx, sql`
          select l.* from pocket_links l join pocket_channels c on c.tenant_id = l.tenant_id and c.channel = l.channel and c.enabled where l.active`));
        for (const l of links as Link[]) sent += await this.tickLink(t.id, l).catch((e) => { this.log.warn(`pocket ${l.id}: ${(e as Error).message}`); return 0; });
      } catch (e) { this.log.warn(`pocket (${t.id}): ${(e as Error).message}`); }
    }
    return sent;
  }

  private async tickLink(tenantId: string, l: Link): Promise<number> {
    const user = await this.db.withTenant(tenantId, (tx) => this.loadSession(tx, l.user_id));
    if (!user) return 0;
    const L = loc(l.locale, user.locale);
    const now = clockNow();
    let n = 0;
    const claim = (key: string) => this.db.withTenant(tenantId, async (tx) => !!(await one(tx, sql`insert into pocket_sent (tenant_id, link_id, dedup_key) values (${tenantId}, ${l.id}, ${key}) on conflict do nothing returning 1`)));
    const unclaim = (key: string) => this.db.withTenant(tenantId, (tx) => tx.execute(sql`delete from pocket_sent where link_id = ${l.id} and dedup_key = ${key}`));

    // 1) 日报 no horario do usuario (dia anterior), com as 3 melhores acoes
    if (l.report_enabled && can(user, "dashboard.read")) {
      const tz = await this.db.withTenant(tenantId, (tx) => userTimezone(tx, user.id));
      if (localHour(now, tz) >= l.report_hour) {
        const date = addDaysStr(localDay(now, tz), -1);
        const key = `report:${date}`;
        if (await claim(key)) {
          const top = l.top_actions && can(user, "profit.read") ? await this.topActionsText(user, l, L, 3, true).catch(() => []) : [];
          const ok = await this.deliver(tenantId, l, await this.reportText(user, L, false, top), "report");
          if (ok) n++; else await unclaim(key);
        }
      }
    }
    // 2) alertas novos (agrupados em 1 mensagem)
    n += await this.sendAlerts(tenantId, l, user, L);
    // 3) queda de depositos (6h x media dos 7 dias anteriores)
    if (l.alerts.includes("queda_depositos") && can(user, "dashboard.read")) {
      const d = await this.depositDrop(tenantId, user, l.drop_pct);
      if (d) {
        const key = `drop:${localDay(now, "UTC")}:${Math.floor(now.getUTCHours() / 6)}`;
        if (await claim(key)) {
          if (await this.deliver(tenantId, l, `${tr(L, "alertQueda")}: ${tr(L, "dropText")} ${d.pct}% ${tr(L, "below")} (${d.cur.toFixed(2)} / ${d.avg.toFixed(2)} ${user.baseCurrency}).`, "alert")) n++; else await unclaim(key);
        }
      }
    }
    return n;
  }

  /** Deposito confirmado das ultimas 6h contra a media das mesmas 6h nos 7 dias anteriores. Exige base minima para nao alarmar a toa. */
  async depositDrop(tenantId: string, user: SessionUser, dropPct: number): Promise<{ pct: number; cur: number; avg: number } | null> {
    const now = clockNow();
    const r = await this.db.withTenant(tenantId, async (tx) => {
      const brandF = user.brandIds === "all" ? sql`true` : sql`t.brand_id = any(${arr(user.brandIds)}::uuid[])`;
      const cur = await one(tx, sql`
        select coalesce(sum(t.amount_base), 0)::float8 as v from transactions t
        where t.kind = 'deposit' and t.status = 'confirmado' and ${brandF} and t.occurred_at > ${now}::timestamptz - interval '6 hours' and t.occurred_at <= ${now}`);
      const prev = await one(tx, sql`
        select coalesce(sum(t.amount_base), 0)::float8 as v, count(*)::int as n from transactions t
        join generate_series(1, 7) d on t.occurred_at > ${now}::timestamptz - make_interval(days => d) - interval '6 hours' and t.occurred_at <= ${now}::timestamptz - make_interval(days => d)
        where t.kind = 'deposit' and t.status = 'confirmado' and ${brandF}`);
      return { cur: cur?.v ?? 0, prev: prev?.v ?? 0, prev_n: prev?.n ?? 0 };
    });
    if (!r) return null;
    const avg = Number(r.prev) / 7, avgN = Number(r.prev_n) / 7;
    if (avgN < 3 || avg <= 0) return null;
    const drop = Math.round((1 - Number(r.cur) / avg) * 100);
    return drop >= dropPct ? { pct: drop, cur: Number(r.cur), avg } : null;
  }

  private async sendAlerts(tenantId: string, l: Link, user: SessionUser, L: Locale): Promise<number> {
    if (l.alerts.includes("vip") && can(user, "queue.read")) await this.vipQueue.syncPendingPayments(user);
    const kinds = Object.entries(ALERT_KIND_CATEGORY).filter(([, c]) => l.alerts.includes(c)).map(([k]) => k);
    const wantPause = l.alerts.includes("autopausa");
    const { lines, maxAlert, maxAudit, vipKeys } = await this.db.withTenant(tenantId, async (tx) => {
      const out: string[] = [];
      let maxA = Number(l.last_alert_id), maxU = Number(l.last_audit_id);
      const a = await rows(tx, sql`
        select a.id, a.kind, a.brand_id, b.name as brand from money_alerts a join brands b on b.id = a.brand_id where a.id > ${l.last_alert_id}::bigint order by a.id limit 200`);
      const grp = new Map<string, { kind: string; brand: string; n: number }>();
      for (const x of a) {
        maxA = Math.max(maxA, Number(x.id));
        if (!kinds.includes(x.kind) || !allowedBrand(user, x.brand_id)) continue;
        const g = grp.get(`${x.kind}:${x.brand_id}`) ?? { kind: x.kind, brand: x.brand, n: 0 };
        g.n++; grp.set(`${x.kind}:${x.brand_id}`, g);
      }
      for (const g of grp.values()) out.push(this.alertLine(L, g.kind, g.brand, g.n));
      const vipKeys: string[] = [];
      if (l.alerts.includes("vip") && can(user, "queue.read")) {
        const due = await rows(tx, sql`
          select w.id, w.brand_id, b.name as brand from vip_service_work w
          join players p on p.id = w.player_id join brands b on b.id = w.brand_id
          where w.status in ('open','in_progress') and w.created_at + make_interval(hours => coalesce((select s.hours from vip_service_sla s where s.brand_id=w.brand_id and s.value_tier=case when p.value_tier='diamante' then 'diamante' else 'ouro' end),1)) <= now() + interval '15 minutes'
            and (p.value_tier in ('ouro','diamante') or p.early_whale_at is not null)
            and not exists (select 1 from pocket_sent ps where ps.link_id=${l.id} and ps.dedup_key='vip_due:'||w.id::text)
          order by w.created_at limit 200`);
        const grouped = new Map<string, { brand: string; n: number }>();
        for (const x of due) {
          if (!allowedBrand(user, x.brand_id)) continue;
          const key = `vip_due:${x.id}`;
          const inserted = await one(tx, sql`insert into pocket_sent (tenant_id, link_id, dedup_key) values (${tenantId}, ${l.id}, ${key}) on conflict do nothing returning id`);
          if (!inserted) continue;
          vipKeys.push(key);
          const g = grouped.get(x.brand_id) ?? { brand: x.brand, n: 0 };
          g.n++; grouped.set(x.brand_id, g);
        }
        for (const g of grouped.values()) out.push(`- ${tr(L, "alertVip")}${g.brand ? ` (${g.brand})` : ""}${g.n > 1 ? ` x${g.n}` : ""}`);
      }
      const au = await rows(tx, sql`
        select a.id, c.brand_id, b.name as brand from audit_log a left join campaigns c on c.id::text = a.target_id left join brands b on b.id = c.brand_id
        where a.id > ${l.last_audit_id}::bigint and a.action = 'campaign.auto_pause' order by a.id limit 100`);
      const ag = new Map<string, { brand: string; n: number }>();
      const allAu = await one(tx, sql`select coalesce(max(id), 0)::text as m from audit_log`);
      maxU = Math.max(maxU, Number(allAu?.m ?? 0));
      for (const x of au) {
        if (!wantPause || (x.brand_id ? !allowedBrand(user, x.brand_id) : user.brandIds !== "all")) continue;
        const g = ag.get(x.brand_id ?? "-") ?? { brand: x.brand ?? "", n: 0 };
        g.n++; ag.set(x.brand_id ?? "-", g);
      }
      for (const g of ag.values()) out.push(this.alertLine(L, "auto_pausa", g.brand, g.n));
      return { lines: out, maxAlert: maxA, maxAudit: maxU, vipKeys };
    });
    let ok = true;
    if (lines.length) ok = await this.deliver(tenantId, l, `${tr(L, "alertsTitle")}:\n${lines.join("\n")}`, "alert");
    if (ok) await this.db.withTenant(tenantId, (tx) => tx.execute(sql`update pocket_links set last_alert_id = ${maxAlert}, last_audit_id = ${maxAudit} where id = ${l.id}`));
    else if (vipKeys.length) await this.db.withTenant(tenantId, (tx) => tx.execute(sql`delete from pocket_sent where link_id = ${l.id} and dedup_key = any(${arr(vipKeys)}::text[])`));
    return ok && lines.length ? 1 : 0;
  }
}

export { PocketHttpError };
