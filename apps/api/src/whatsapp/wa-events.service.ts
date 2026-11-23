import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { Redis } from "ioredis";
import type { GatewayEvent, MessageStatus } from "@crm/shared";
import { DbService, one, rows, type Tx } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { AuditService } from "../audit/audit.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { WaBusService } from "./wa-bus.service.js";
import { applyBmEvent, guardAccount } from "./bm-events.js";
import { config } from "../config.js";
import { CostService } from "./cost.service.js";
import { WalletService } from "./wallet.service.js";
import { FreeWindowsService } from "./free-windows.service.js";
import { OutboundService } from "../automation/outbound.service.js";
import type { BrandSettingsExt } from "../brands/brands.service.js";
import { evaluateHarm, harmKeywordIn, harmSettingsOf, type HarmOutcome } from "../money/harm.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Status do gateway -> status da mensagem + ordem (nunca regredir: read vence delivered). */
export const STATUS_MAP: Record<MessageStatus, { status: string; rank: number }> = {
  accepted: { status: "despachada", rank: 1 },
  deferred: { status: "despachada", rank: 1 },
  sent: { status: "enviada", rank: 2 },
  failed: { status: "falhou", rank: 3 },
  blocked: { status: "bloqueada", rank: 3 },
  expired: { status: "expirada", rank: 3 },
  delivered: { status: "entregue", rank: 4 },
  read: { status: "lida", rank: 5 },
};

/** Guarda o QR so em memoria/Redis, com expiracao (nunca no Postgres nem em log). */
class QrStore {
  private mem = new Map<string, { qr: string; expiresAt: number }>();
  private redis: Redis | null = null;
  constructor(private readonly useRedis: boolean) {}
  private r(): Redis {
    this.redis ??= new Redis(config.redisUrl, { maxRetriesPerRequest: 3 });
    return this.redis;
  }
  async put(accountId: string, qr: string, expiresAt: number) {
    const ttl = Math.max(1000, Math.min(120_000, expiresAt - Date.now()));
    if (this.useRedis) await this.r().set(`crm:wa-qr:${accountId}`, JSON.stringify({ qr, expiresAt }), "PX", ttl);
    else this.mem.set(accountId, { qr, expiresAt: Date.now() + ttl });
  }
  async get(accountId: string): Promise<{ qr: string; expiresAt: string } | null> {
    if (this.useRedis) {
      const v = await this.r().get(`crm:wa-qr:${accountId}`);
      if (!v) return null;
      const o = JSON.parse(v);
      return { qr: o.qr, expiresAt: new Date(o.expiresAt).toISOString() };
    }
    const v = this.mem.get(accountId);
    if (!v || v.expiresAt <= Date.now()) return null;
    return { qr: v.qr, expiresAt: new Date(v.expiresAt).toISOString() };
  }
  async close() {
    await this.redis?.quit().catch(() => undefined);
  }
}

/**
 * Consome wa-events (docs/CONTRATO-WHATSAPP.md §5). Cada evento numa transacao do tenant, deduplicado por eventId
 * (wa_event_log). Tempo real so depois do commit.
 */
@Injectable()
export class WaEventsService implements OnModuleInit {
  private readonly log = new Logger("WaEvents");
  readonly qr = new QrStore(!config.inlineQueue);

  constructor(
    private readonly db: DbService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly bus: WaBusService,
    private readonly costs: CostService,
    private readonly wallet: WalletService,
    private readonly windows: FreeWindowsService,
    private readonly outbound: OutboundService,
  ) {}

  onModuleInit() {
    this.bus.consume(async (ev) => { await this.handle(ev); });
  }

  async handle(ev: GatewayEvent): Promise<"processed" | "duplicate" | "ignored"> {
    if (!ev || !UUID.test(ev.tenantId ?? "") || !UUID.test(ev.brandId ?? "") || !ev.eventId) return "ignored";
    const after: (() => void)[] = [];
    const res = await this.db.withTenant(ev.tenantId, async (tx) => {
      const brand = await one(tx, sql`select id, settings from brands where id = ${ev.brandId}`);
      if (!brand) return "ignored" as const;
      const ins = await one(tx, sql`
        insert into wa_event_log (tenant_id, event_id, type) values (${ev.tenantId}, ${String(ev.eventId).slice(0, 200)}, ${ev.type})
        on conflict do nothing returning event_id`);
      if (!ins) return "duplicate" as const;
      await this.apply(tx, ev, after);
      return "processed" as const;
    });
    for (const f of after) {
      try { f(); } catch { /* tempo real nao derruba o processamento */ }
    }
    return res;
  }

  private async apply(tx: Tx, ev: GatewayEvent, after: (() => void)[]): Promise<void> {
    const { tenantId, brandId } = ev;
    const at = new Date(ev.at ?? Date.now());
    if (await applyBmEvent(tx, ev, { audit: this.audit, realtime: this.realtime, bus: this.bus }, after)) return;
    switch (ev.type) {
      case "message.status": {
        if (!UUID.test(ev.requestId)) return;
        const map = STATUS_MAP[ev.status];
        if (!map) return;
        const r = await one(tx, sql`
          update outbound_messages set
            status = ${map.status}, status_rank = ${map.rank}, status_at = ${at},
            external_id = coalesce(${ev.providerMessageId}, external_id),
            account_id = coalesce(${ev.accountId}::uuid, account_id),
            sent_at = case when ${map.rank} >= 2 and ${map.status} <> 'falhou' and ${map.status} <> 'bloqueada' and ${map.status} <> 'expirada' then coalesce(sent_at, ${at}) else sent_at end,
            delivered_at = case when ${map.rank} >= 4 then coalesce(delivered_at, ${at}) else delivered_at end,
            read_at = case when ${map.rank} >= 5 then coalesce(read_at, ${at}) else read_at end,
            block_reason = case when ${ev.status} = 'blocked' then ${ev.reason ?? null} else block_reason end,
            error_code = case when ${ev.status} = 'failed' then ${ev.errorCode ?? null} else error_code end,
            failed_reason = case when ${ev.status} = 'failed' then ${ev.errorDetail?.slice(0, 300) ?? null} else failed_reason end
          where id = ${ev.requestId} and brand_id = ${brandId} and status_rank < ${map.rank}
          returning id, player_id, conversation_id, phone_hash, category, status`);
        // "deferred" (silencio): o gateway reagenda; so registra quando.
        if (ev.status === "deferred" && ev.retryAt) {
          await tx.execute(sql`update outbound_messages set scheduled_for = ${new Date(ev.retryAt)} where id = ${ev.requestId} and brand_id = ${brandId}`);
        }
        if (r && map.rank >= 2 && r.status === "enviada") {
          await tx.execute(sql`
            insert into wa_conversations (tenant_id, brand_id, player_id, phone_hash, account_id, last_outbound_at, last_message_at)
            values (${tenantId}, ${brandId}, ${r.player_id}, ${r.phone_hash}, ${ev.accountId}, ${at}, ${at})
            on conflict (brand_id, phone_hash) do update set
              last_outbound_at = greatest(coalesce(wa_conversations.last_outbound_at, excluded.last_outbound_at), excluded.last_outbound_at),
              last_message_at = greatest(coalesce(wa_conversations.last_message_at, excluded.last_message_at), excluded.last_message_at),
              account_id = coalesce(wa_conversations.account_id, excluded.account_id),
              player_id = coalesce(wa_conversations.player_id, excluded.player_id)`);
          await tx.execute(sql`
            insert into contact_log (tenant_id, brand_id, player_id, user_id, channel, direction, message_id, at)
            select ${tenantId}, ${brandId}, player_id, sent_by, 'whatsapp', 'saida', id, ${at} from outbound_messages where id = ${ev.requestId}`);
          // Resposta da empresa em ate 24h ao anuncio (CTWA/CTA): abre a janela gratis de 72h.
          await this.costs.openFepOnReply(tx, brandId, r.phone_hash, at);
        }
        // Mensagem que nao saiu: devolve o debito da carteira (modo revenda).
        if (r && (r.status === "falhou" || r.status === "bloqueada" || r.status === "expirada")) await this.wallet.refund(tx, tenantId, r.id, `status ${r.status}`);
        // Custo REAL (webhook `pricing`): independe da ordem dos status; marketing nunca vira utilidade.
        if (ev.pricing && UUID.test(ev.requestId)) {
          const a = await this.costs.recordActual(tx, ev.requestId, ev.pricing, at);
          if (a) {
            const w = await this.wallet.get(tx, tenantId);
            if (w?.enabled) await this.wallet.adjust(tx, tenantId, ev.requestId, this.wallet.price(w, { free: !ev.pricing.billable, category: a.category ?? a.row.charge_category, country: a.row.country ?? null, metaCostUsd: a.actualUsd }));
          }
        }
        if (r) after.push(() => this.realtime.emitRaw(tenantId, brandId, { type: "wa.message_status", brandId, messageId: r.id, playerId: r.player_id, status: r.status }));
        return;
      }

      case "message.inbound": {
        const brandSettings = ((await one(tx, sql`select settings from brands where id = ${brandId}`))?.settings ?? {}) as any;
        const phoneHash = this.crypto.lookupHash(ev.fromPhone);
        const player = await one(tx, sql`select id from players where brand_id = ${brandId} and phone_hash = ${phoneHash} order by updated_at desc limit 1`);
        const accountId = UUID.test(ev.accountId ?? "") ? ev.accountId : null;
        const conv = await one(tx, sql`
          insert into wa_conversations (tenant_id, brand_id, player_id, phone_hash, account_id, last_inbound_at, window_inbound_at, last_message_at, unread_count, opt_out_flag, status)
          values (${tenantId}, ${brandId}, ${player?.id ?? null}, ${phoneHash}, ${accountId}, ${at}, ${at}, ${at}, 1, ${!!ev.isOptOut}, 'aberta')
          on conflict (brand_id, phone_hash) do update set
            player_id = coalesce(wa_conversations.player_id, excluded.player_id),
            -- Mensagem para outro numero muda a conversa para ele, exceto o numero de onde ela foi transferida (W-5).
            account_id = case
              when excluded.account_id is null or excluded.account_id = wa_conversations.account_id then wa_conversations.account_id
              when excluded.account_id = wa_conversations.transferred_from_account_id then wa_conversations.account_id
              else excluded.account_id end,
            -- Janela de 24h por numero: so conta mensagem recebida no numero atual (o maior horario vence).
            window_inbound_at = case
              when excluded.account_id = wa_conversations.transferred_from_account_id and wa_conversations.account_id is not null
                then wa_conversations.window_inbound_at
              when excluded.account_id is null or wa_conversations.account_id is null or excluded.account_id = wa_conversations.account_id
                then greatest(coalesce(wa_conversations.window_inbound_at, excluded.window_inbound_at), excluded.window_inbound_at)
              else excluded.window_inbound_at end,
            last_inbound_at = greatest(coalesce(wa_conversations.last_inbound_at, excluded.last_inbound_at), excluded.last_inbound_at),
            last_message_at = greatest(coalesce(wa_conversations.last_message_at, excluded.last_message_at), excluded.last_message_at),
            unread_count = wa_conversations.unread_count + 1,
            opt_out_flag = wa_conversations.opt_out_flag or excluded.opt_out_flag,
            status = 'aberta'
          returning id`);
        const replyTo = ev.replyToRequestId && UUID.test(ev.replyToRequestId) ? ev.replyToRequestId : null;
        const inserted = await one(tx, sql`
          insert into inbound_messages (tenant_id, brand_id, player_id, account_id, provider_message_id, phone_hash, text_enc, media_type,
                                        reply_to_message_id, is_opt_out, is_opt_in, at, conversation_id)
          values (${tenantId}, ${brandId}, ${player?.id ?? null}, ${accountId}, ${ev.providerMessageId}, ${phoneHash},
                  ${ev.text ? this.crypto.encrypt(ev.text.slice(0, 8000)) : null}, ${ev.mediaType}, ${replyTo}, ${!!ev.isOptOut}, ${!!ev.isOptIn}, ${at}, ${conv!.id})
          on conflict (tenant_id, provider_message_id) do nothing returning id`);
        if (!inserted) return;
        if (ev.referral) await this.costs.recordReferral(tx, { brandId, conversationId: conv!.id, playerId: player?.id ?? null, referral: ev.referral, at });
        // O jogador abriu uma janela: libera UMA mensagem que esperava por ela (a de maior prioridade); o envio sai depois do commit.
        const rel = await this.windows.releaseOne(tx, brandId, phoneHash, at);
        if (rel?.accountId) {
          const slot = new Map([[rel.messageId, { accountId: rel.accountId, notBefore: at }]]);
          after.push(() => { this.outbound.dispatchDue(tenantId, at, 1, slot).catch(() => undefined); });
        }
        // Robo de primeira resposta (numero desconhecido; opt-out so com novo opt-in explicito).
        const plan = await this.windows.botPlan(tx, { tenantId, brandId, fromPhone: ev.fromPhone, phoneHash, conversationId: conv!.id, isOptOut: !!ev.isOptOut, isOptIn: !!ev.isOptIn, settings: brandSettings, at });
        if (plan && accountId) {
          const q = await this.outbound.queueMessage(tx, {
            tenantId, brandId, settings: brandSettings as BrandSettingsExt, playerId: plan.playerId, body: plan.body, sourceType: "system", category: "service",
            deferrable: false, informational: true, accountId, conversationId: conv!.id, now: at,
          });
          if (q.status === "na_fila") {
            const slot = new Map([[q.messageId, { accountId, notBefore: at }]]);
            after.push(() => { this.outbound.dispatchDue(tenantId, at, 1, slot).catch(() => undefined); });
          }
        }
        if (replyTo) await tx.execute(sql`update outbound_messages set replied_at = coalesce(replied_at, ${at}) where id = ${replyTo}`);
        if (player) {
          await tx.execute(sql`
            insert into contact_log (tenant_id, brand_id, player_id, channel, direction, at) values (${tenantId}, ${brandId}, ${player.id}, 'whatsapp', 'entrada', ${at})`);
          // Fase 4 §2.6: palavra de dano / perda de controle na mensagem do jogador -> risco de dano nivel 3 direto.
          const kw = harmKeywordIn(ev.text, harmSettingsOf(brandSettings).keywords);
          if (kw) {
            const h: HarmOutcome | null = await evaluateHarm(tx, tenantId, player.id, at, { keyword: kw });
            if (h?.changed) after.push(() => this.realtime.emitManagers(tenantId, brandId, { type: "alert.harm", brandId, playerId: player.id, level: h.level, signals: h.signals, at: at.toISOString() }));
          }
        }
        after.push(() => this.realtime.emitRaw(tenantId, brandId, {
          type: "wa.inbound", brandId, conversationId: conv!.id, playerId: player?.id ?? null, isOptOut: !!ev.isOptOut, at: at.toISOString(),
        }));
        return;
      }

      case "contact.opt_out": {
        const phoneHash = this.crypto.lookupHash(ev.phone);
        await this.recordOptOut(tx, tenantId, phoneHash, { source: ev.source === "control" ? "painel" : "whatsapp", keyword: ev.keyword, accountId: UUID.test(ev.accountId ?? "") ? ev.accountId : null, at });
        after.push(() => this.realtime.emitRaw(tenantId, brandId, { type: "wa.opt_out", brandId, at: at.toISOString() }));
        return;
      }

      case "contact.opt_in_request": {
        const phoneHash = this.crypto.lookupHash(ev.phone);
        await tx.execute(sql`
          insert into wa_opt_in_requests (tenant_id, brand_id, phone_hash, account_id, keyword, at)
          values (${tenantId}, ${brandId}, ${phoneHash}, ${UUID.test(ev.accountId ?? "") ? ev.accountId : null}, ${ev.keyword?.slice(0, 40) ?? null}, ${at})`);
        after.push(() => this.realtime.emitRaw(tenantId, brandId, { type: "wa.opt_in_request", brandId, at: at.toISOString() }));
        return;
      }

      case "account.status": {
        if (!UUID.test(ev.accountId)) return;
        const r = await one(tx, sql`
          update wa_accounts set status = ${ev.status}, quality = coalesce(${ev.quality ?? null}, quality),
                 messaging_tier = coalesce(${ev.messagingTier ?? null}, messaging_tier), last_error = ${ev.detail?.slice(0, 500) ?? null}, updated_at = now()
          where id = ${ev.accountId} and brand_id = ${brandId} returning id, label`);
        if (!r) return;
        // BM de disparo: numero em VERMELHO ou restringido/banido pausa as campanhas que o usam (e avisa). Nunca troca de numero/BM.
        await guardAccount(tx, { audit: this.audit, realtime: this.realtime, bus: this.bus }, tenantId, brandId, ev.accountId, ev.status, ev.quality, after);
        if (ev.status === "restricted" || ev.status === "banned") {
          await this.audit.log(tx, tenantId, null, "wa.account_restricted", { type: "wa_account", id: ev.accountId }, { status: ev.status });
          after.push(() => this.realtime.emitAdmins(tenantId, { type: "audit.alert", action: `wa.account_${ev.status}`, by: r.label, at: at.toISOString() }));
        }
        after.push(() => this.realtime.emitManagers(tenantId, brandId, { type: "wa.account", brandId, accountId: ev.accountId, status: ev.status, quality: ev.quality ?? null }));
        return;
      }

      case "account.health": {
        const h = ev.health;
        if (!h || !UUID.test(h.accountId)) return;
        const acc = await one(tx, sql`
          update wa_accounts set health = ${JSON.stringify(h)}::jsonb, quality = ${h.quality}, status = ${h.status},
                 messaging_tier = coalesce(${h.messagingTier}, messaging_tier), updated_at = now()
          where id = ${h.accountId} and brand_id = ${brandId} returning id`);
        if (!acc) return;
        await guardAccount(tx, { audit: this.audit, realtime: this.realtime, bus: this.bus }, tenantId, brandId, h.accountId, h.status, h.quality, after);
        await tx.execute(sql`
          insert into wa_account_health_daily (tenant_id, brand_id, account_id, date, sent, delivered, read, failed, replies, quality, status, updated_at)
          values (${tenantId}, ${brandId}, ${h.accountId}, ${(h.updatedAt ?? at.toISOString()).slice(0, 10)}::date, ${h.sentToday}, ${h.deliveredToday},
                  ${h.readToday}, ${h.failedToday}, ${h.repliesToday}, ${h.quality}, ${h.status}, now())
          on conflict (account_id, date) do update set sent = excluded.sent, delivered = excluded.delivered, read = excluded.read,
            failed = excluded.failed, replies = excluded.replies, quality = excluded.quality, status = excluded.status, updated_at = now()`);
        return;
      }

      case "account.qr": {
        if (!UUID.test(ev.accountId)) return;
        const acc = await one(tx, sql`select id from wa_accounts where id = ${ev.accountId} and brand_id = ${brandId}`);
        if (!acc) return;
        const exp = Date.parse(ev.expiresAt) || Date.now() + 60_000;
        await this.qr.put(ev.accountId, ev.qr, exp);
        // So para quem tem settings.manage da casa; nunca em log.
        after.push(() => this.realtime.emitManagers(tenantId, brandId, { type: "wa.qr", brandId, accountId: ev.accountId, qr: ev.qr, expiresAt: new Date(exp).toISOString() }));
        return;
      }

      case "brand.marketing_paused": {
        await tx.execute(sql`
          update brands set settings = jsonb_set(settings, '{automation}', coalesce(settings->'automation', '{}'::jsonb)
            || jsonb_build_object('paused', true, 'pausedAt', ${at.toISOString()}::text, 'pausedBy', 'gateway', 'pausedReason', ${ev.reason?.slice(0, 200) ?? null}::text))
          where id = ${brandId}`);
        await this.audit.log(tx, tenantId, null, "wa.marketing_paused", { type: "brand", id: brandId }, { reason: ev.reason, accountId: ev.accountId });
        after.push(() => {
          this.realtime.emitRaw(tenantId, brandId, { type: "automation.paused", brandId, by: "gateway", reason: ev.reason });
          this.realtime.emitAdmins(tenantId, { type: "audit.alert", action: "wa.marketing_paused", by: "gateway", at: at.toISOString() });
        });
        return;
      }

      case "brand.marketing_resumed": {
        await tx.execute(sql`
          update brands set settings = jsonb_set(settings, '{automation}', coalesce(settings->'automation', '{}'::jsonb)
            || '{"paused": false, "pausedAt": null, "pausedBy": null, "pausedReason": null}'::jsonb)
          where id = ${brandId}`);
        after.push(() => this.realtime.emitRaw(tenantId, brandId, { type: "automation.resumed", brandId }));
        return;
      }

      case "conversation.transferred": {
        // W-5: o numero que prendia a conversa foi desligado/removido; o gateway passou o sticky para outro numero da casa.
        // A conversa passa para o numero novo; a janela de 24h NAO vai junto (so a mensagem recebida no numero novo abre).
        if (!UUID.test(ev.playerId ?? "") || !UUID.test(ev.toAccountId ?? "")) return;
        const to = await one(tx, sql`select id from wa_accounts where id = ${ev.toAccountId} and brand_id = ${brandId}`);
        if (!to) return;
        const reason = ev.reason === "removed" ? "removed" : "disabled";
        const fromId = UUID.test(ev.fromAccountId ?? "") ? ev.fromAccountId : null;
        const convs = await rows(tx, sql`
          update wa_conversations c set
            account_id = ${ev.toAccountId}, transferred_from_account_id = ${fromId}, transferred_at = ${at}, transfer_reason = ${reason},
            window_inbound_at = (select max(m.at) from inbound_messages m where m.conversation_id = c.id and m.account_id = ${ev.toAccountId})
          where c.brand_id = ${brandId}
            and (c.player_id = ${ev.playerId} or c.phone_hash = (select phone_hash from players where id = ${ev.playerId} and brand_id = ${brandId}))
            and (c.transferred_at is null or c.transferred_at <= ${at})
          returning c.id, c.player_id`);
        const pid = convs[0]?.player_id ?? ev.playerId;
        if (convs.length && (await one(tx, sql`select 1 from players where id = ${pid} and brand_id = ${brandId}`))) {
          await tx.execute(sql`
            insert into player_notes (tenant_id, brand_id, player_id, author_id, author_name, text, kind, created_at)
            values (${tenantId}, ${brandId}, ${pid}, null, 'WhatsApp',
                    ${`Conversa transferida para outro numero da casa (numero anterior ${reason === "removed" ? "removido" : "desligado"}). Resposta livre so depois que o jogador escrever para o numero novo.`},
                    'system', ${at})`);
        }
        await this.audit.log(tx, tenantId, null, "wa.conversation_transferred", { type: "player", id: ev.playerId },
          { fromAccountId: fromId, toAccountId: ev.toAccountId, reason, requestId: ev.requestId, conversations: convs.length });
        for (const c of convs) {
          after.push(() => this.realtime.emitRaw(tenantId, brandId, {
            type: "wa.conversation_transferred", brandId, conversationId: c.id, playerId: c.player_id, fromAccountId: fromId, toAccountId: ev.toAccountId, at: at.toISOString(),
          }));
        }
        return;
      }

      case "templates.synced": {
        if (!UUID.test(ev.accountId)) return;
        const acc = await one(tx, sql`select id from wa_accounts where id = ${ev.accountId} and brand_id = ${brandId}`);
        if (!acc) return;
        await tx.execute(sql`delete from wa_meta_templates where account_id = ${ev.accountId}`);
        for (const t of (ev.templates ?? []).slice(0, 500)) {
          await tx.execute(sql`
            insert into wa_meta_templates (tenant_id, account_id, name, language, status, category, components, synced_at)
            values (${tenantId}, ${ev.accountId}, ${t.name}, ${t.language}, ${t.status}, ${t.category ?? null}, ${JSON.stringify(t.components ?? [])}::jsonb, ${at})
            on conflict do nothing`);
        }
        return;
      }
    }
  }

  /**
   * Opt-out (fonte da verdade): grava por pessoa (vale para TODAS as casas do dono), desliga o consentimento de WhatsApp dos
   * jogadores com esse celular, cancela o que estava na fila, registra auditoria e linha do tempo.
   */
  async recordOptOut(tx: Tx, tenantId: string, phoneHash: string, o: { source: string; keyword?: string | null; accountId?: string | null; byUser?: { id: string; name: string } | null; at: Date }) {
    await tx.execute(sql`
      insert into contact_opt_outs (tenant_id, phone_hash, opted_out, keyword, source, account_id, by_user, at)
      values (${tenantId}, ${phoneHash}, true, ${o.keyword?.slice(0, 40) ?? null}, ${o.source}, ${o.accountId ?? null}, ${o.byUser?.id ?? null}, ${o.at})
      on conflict (tenant_id, phone_hash) do update set opted_out = true, keyword = excluded.keyword, source = excluded.source,
        account_id = excluded.account_id, by_user = excluded.by_user, at = excluded.at`);
    const players = await rows(tx, sql`
      update players set opted_out_at = coalesce(opted_out_at, ${o.at}), marketing_consent = marketing_consent || '{"whatsapp": false}'::jsonb, updated_at = now()
      where phone_hash = ${phoneHash} returning id, brand_id`);
    await tx.execute(sql`
      update outbound_messages set status = 'suprimida', suppression_reason = 'opt_out'
      where phone_hash = ${phoneHash} and status = 'na_fila' and category <> 'service'`);
    for (const p of players) {
      await tx.execute(sql`
        insert into player_notes (tenant_id, brand_id, player_id, author_id, author_name, text, kind, created_at)
        values (${tenantId}, ${p.brand_id}, ${p.id}, ${o.byUser?.id ?? null}, ${o.byUser?.name ?? "WhatsApp"},
                ${`Pediu para sair do WhatsApp${o.keyword ? ` ("${o.keyword.slice(0, 40)}")` : ""} — origem: ${o.source}`}, 'system', ${o.at})`);
    }
    await this.audit.log(tx, tenantId, o.byUser ?? null, "wa.opt_out", { type: "contact" }, { source: o.source, keyword: o.keyword ?? null, players: players.length });
  }
}
