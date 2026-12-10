import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { LOCALES, SERVICE_WINDOW_HOURS, fepIsOpen, fepPending, type SessionUser } from "@crm/shared";
import { DbService, arr, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { automationOf } from "../brands/brands.service.js";
import { playerTimezone } from "../common/countries.js";
import { quietUntil } from "../automation/outbound.service.js";
import { guessDialCode } from "../engine/processor.service.js";
import { costSettingsOf, CostService } from "./cost.service.js";
import { config } from "../config.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const freeOnlySchema = z.object({
  enabled: z.boolean(),
  /** Franquia gratis de respostas de atendimento por numero/mes (padrao 1.000). */
  allowance: z.number().int().min(1).max(100_000),
  /** Validade da mensagem aguardando janela (dias). */
  ttlDays: z.number().int().min(1).max(60),
}).partial();

const botTexts = z.partialRecord(z.enum(LOCALES), z.string().trim().min(1).max(1000)).default({});
export const botSchema = z.object({ enabled: z.boolean(), texts: botTexts }).partial();

/** Textos padrao do robo (aceita {nome}). Livre de atendimento, sem oferta. */
export const BOT_DEFAULT_TEXTS: Record<string, string> = {
  "pt-BR": "Oi! Recebemos sua mensagem e logo um atendente responde. Se precisar, e so escrever por aqui.",
  en: "Hi! We got your message and an agent will reply shortly. Just write here if you need anything.",
  "zh-CN": "您好！我们已收到您的消息，客服会尽快回复。有需要请直接在这里留言。",
  es: "¡Hola! Recibimos su mensaje y pronto un agente le responderá. Si necesita algo, solo escriba por aquí.",
};

export const botSettingsOf = (settings: unknown): { enabled: boolean; texts: Record<string, string> } => {
  const b = ((settings as { waBot?: any } | null)?.waBot ?? {}) as any;
  return { enabled: b.enabled === true, texts: { ...BOT_DEFAULT_TEXTS, ...(b.texts ?? {}) } };
};

/** Relevancia da mensagem pendente: utilidade > oferta de regua com bonus > regua > campanha. */
export function pendingPriority(m: Row): number {
  if (m.category === "utility") return 100;
  if (m.source_type === "journey") return m.bonus_id ? 70 : 60;
  return 40;
}

@Injectable()
export class FreeWindowsService {
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly crypto: CryptoService, private readonly costs: CostService) {}

  // ------------------------------------------------------------------ configuracao por casa
  async setFreeOnly(user: SessionUser, brandId: string, b: z.infer<typeof freeOnlySchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const br = await one(tx, sql`select settings from brands where id = ${brandId}`);
      if (!br) return null;
      const cur = costSettingsOf(br.settings).freeOnly;
      const next = { enabled: b.enabled ?? cur.enabled, allowance: b.allowance ?? cur.allowance, ttlDays: b.ttlDays ?? cur.ttlDays };
      await tx.execute(sql`
        update brands set settings = jsonb_set(settings, '{waCost}', coalesce(settings->'waCost', '{}'::jsonb) || jsonb_build_object('freeOnly', ${JSON.stringify(next)}::jsonb)) where id = ${brandId}`);
      let released = 0;
      if (cur.enabled && !next.enabled) {
        // Desligou o modo: o que esperava volta para a fila normal (as supressoes continuam valendo no envio).
        const r = await rows(tx, sql`update wa_window_queue set status = 'liberada', resolved_at = now() where brand_id = ${brandId} and status = 'pendente' returning message_id`);
        if (r.length) await tx.execute(sql`update outbound_messages set status = 'na_fila', scheduled_for = now() where id = any(${arr(r.map((x) => x.message_id))}::uuid[]) and status = 'aguardando_janela'`);
        released = r.length;
      }
      await this.audit.log(tx, user.tenantId, user, "wa.free_only_mode", { type: "brand", id: brandId }, { ...next, released }, ip);
      return next;
    });
  }

  async setBot(user: SessionUser, brandId: string, b: z.infer<typeof botSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const br = await one(tx, sql`select settings from brands where id = ${brandId}`);
      if (!br) return null;
      const cur = botSettingsOf(br.settings);
      const next = { enabled: b.enabled ?? cur.enabled, texts: { ...((br.settings as any)?.waBot?.texts ?? {}), ...(b.texts ?? {}) } };
      await tx.execute(sql`update brands set settings = jsonb_set(settings, '{waBot}', ${JSON.stringify(next)}::jsonb) where id = ${brandId}`);
      await this.audit.log(tx, user.tenantId, user, "wa.bot_config", { type: "brand", id: brandId }, { enabled: next.enabled, locales: Object.keys(next.texts) }, ip);
      return { enabled: next.enabled, texts: { ...BOT_DEFAULT_TEXTS, ...next.texts } };
    });
  }

  // ------------------------------------------------------------------ fila "aguardando janela"
  async hold(tx: Tx, m: Row, p: Row, ttlDays: number, now: Date): Promise<void> {
    const expires = new Date(now.getTime() + ttlDays * DAY);
    await tx.execute(sql`update outbound_messages set status = 'aguardando_janela', expires_at = ${expires}, status_at = ${now} where id = ${m.id}`);
    await tx.execute(sql`
      insert into wa_window_queue (message_id, tenant_id, brand_id, player_id, phone_hash, campaign_id, priority, status, expires_at, created_at)
      values (${m.id}, ${m.tenant_id}, ${m.brand_id}, ${p.id}, ${p.phone_hash}, ${m.campaign_id ?? null}, ${pendingPriority(m)}, 'pendente', ${expires}, ${now})
      on conflict (message_id) do update set status = 'pendente', expires_at = excluded.expires_at`);
  }

  /** O jogador abriu uma janela (mensagem recebida ou anuncio): libera UMA pendente, a de maior prioridade. Nao libera durante o silencio. */
  async releaseOne(tx: Tx, brandId: string, phoneHash: string, now: Date): Promise<{ messageId: string; accountId: string | null } | null> {
    const conv = await one(tx, sql`select * from wa_conversations where brand_id = ${brandId} and phone_hash = ${phoneHash}`);
    if (!conv?.account_id) return null;
    const br = await one(tx, sql`select settings from brands where id = ${brandId}`);
    const cs = costSettingsOf(br!.settings);
    const open = await this.windowAvailable(tx, brandId, conv, now, cs.freeOnly.allowance);
    if (!open) return null;
    const q = await one(tx, sql`
      select q.message_id, p.country from wa_window_queue q join players p on p.id = q.player_id
      where q.brand_id = ${brandId} and q.phone_hash = ${phoneHash} and q.status = 'pendente' and q.expires_at > ${now}
      order by q.priority desc, q.created_at limit 1 for update of q skip locked`);
    if (!q) return null;
    if (quietUntil(now, playerTimezone(q.country, br!.settings), automationOf(br!.settings).quietHours)) return null;
    await tx.execute(sql`update wa_window_queue set status = 'liberada', resolved_at = ${now} where message_id = ${q.message_id}`);
    await tx.execute(sql`update outbound_messages set status = 'na_fila', scheduled_for = ${now}, expires_at = null where id = ${q.message_id} and status = 'aguardando_janela'`);
    return { messageId: q.message_id, accountId: conv.account_id };
  }

  /** Ha janela gratis utilizavel agora: 72h aberta, ou 24h aberta com franquia do numero disponivel. */
  async windowAvailable(tx: Tx, brandId: string, conv: Row, now: Date, allowance: number): Promise<boolean> {
    const dt = (v: unknown) => (v ? new Date(v as string) : null);
    const f = { fepExpiresAt: dt(conv.fep_expires_at), fepReferralAt: dt(conv.fep_referral_at), fepOpenedAt: dt(conv.fep_opened_at), now };
    if (fepIsOpen(f) || fepPending(f)) return true;
    if (!conv.window_inbound_at || new Date(conv.window_inbound_at).getTime() + SERVICE_WINDOW_HOURS * HOUR <= now.getTime()) return false;
    const used = await one(tx, sql`
      select count(*)::int as n from wa_message_costs where brand_id = ${brandId} and account_id is not distinct from ${conv.account_id}::uuid and cost_class = 'free_service'
        and created_at >= ${new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))}`);
    return (used?.n ?? 0) < allowance;
  }

  /** Vencidas sem janela: viram "expirada". */
  async expire(tenantId: string, now: Date): Promise<number> {
    return this.db.withTenant(tenantId, async (tx) => {
      const r = await rows(tx, sql`update wa_window_queue set status = 'vencida', resolved_at = ${now} where status = 'pendente' and expires_at <= ${now} returning message_id`);
      if (r.length) await tx.execute(sql`update outbound_messages set status = 'expirada', status_rank = 3, status_at = ${now}, suppression_reason = 'sem_janela' where id = any(${arr(r.map((x) => x.message_id))}::uuid[]) and status = 'aguardando_janela'`);
      return r.length;
    });
  }

  /** Agendador: libera pendentes de quem tem janela aberta (cobre o silencio e a franquia que voltou). Uma por pessoa. */
  async sweep(tenantId: string, now: Date): Promise<{ messageId: string; accountId: string }[]> {
    return this.db.withTenant(tenantId, async (tx) => {
      const phones = await rows(tx, sql`select distinct brand_id, phone_hash from wa_window_queue where status = 'pendente' and expires_at > ${now} limit 500`);
      const out: { messageId: string; accountId: string }[] = [];
      for (const ph of phones) {
        const r = await this.releaseOne(tx, ph.brand_id, ph.phone_hash, now);
        if (r?.accountId) out.push({ messageId: r.messageId, accountId: r.accountId });
      }
      return out;
    });
  }

  // ------------------------------------------------------------------ robo de primeira resposta
  /**
   * Numero desconhecido escreveu pela primeira vez: cria o contato (jogador "esqueleto", sem consentimento de marketing) e devolve o
   * texto do robo. Quem pediu opt-out so recebe resposta se esta mensagem for um NOVO opt-in explicito. Nunca responde a pedido de saida.
   */
  async botPlan(tx: Tx, o: { tenantId: string; brandId: string; fromPhone: string; phoneHash: string; conversationId: string; isOptOut: boolean; isOptIn: boolean; settings: unknown; at: Date }): Promise<{ playerId: string; body: Record<string, string> } | null> {
    const bot = botSettingsOf(o.settings);
    if (!bot.enabled || o.isOptOut) return null;
    if (await one(tx, sql`select 1 from players where brand_id = ${o.brandId} and phone_hash = ${o.phoneHash} limit 1`)) return null;
    const n = await one(tx, sql`select count(*)::int as n from inbound_messages where conversation_id = ${o.conversationId}`);
    if ((n?.n ?? 0) > 1) return null;
    const oo = await one(tx, sql`select opted_out from contact_opt_outs where phone_hash = ${o.phoneHash}`);
    if (oo?.opted_out && !o.isOptIn) return null;
    // V11-2: teto de contatos novos/respostas do robo por casa, por hora e por dia (pausa automatica + alerta).
    const lim = await one(tx, sql`
      select count(*) filter (where at > now() - interval '1 hour')::int as h, count(*)::int as d from audit_log
      where tenant_id = ${o.tenantId} and action = 'wa.bot_first_reply' and at > now() - interval '1 day' and details->>'brandId' = ${o.brandId}`);
    if ((lim?.h ?? 0) >= config.botMaxPerHour || (lim?.d ?? 0) >= config.botMaxPerDay) {
      const al = await one(tx, sql`select 1 from audit_log where tenant_id = ${o.tenantId} and action = 'wa.bot_paused' and at > now() - interval '1 hour' and details->>'brandId' = ${o.brandId} limit 1`);
      if (!al) await this.audit.log(tx, o.tenantId, null, "wa.bot_paused", { type: "brand", id: o.brandId }, { brandId: o.brandId, perHour: lim?.h ?? 0, perDay: lim?.d ?? 0 });
      return null;
    }
    // Uma resposta por numero e janela: se ja houve resposta do robo a este numero nas ultimas 24h (mesmo sem jogador), nao responde de novo.
    if (await one(tx, sql`select 1 from audit_log where tenant_id = ${o.tenantId} and action = 'wa.bot_first_reply' and at > now() - interval '24 hours' and details->>'phoneHash' = ${o.phoneHash} limit 1`)) return null;
    const dial = guessDialCode(o.fromPhone);
    const sk = await one(tx, sql`
      insert into players (tenant_id, brand_id, external_id, incomplete, temperature, temperature_since, phone_enc, phone_hash, phone_last4, phone_cc, source_type, source_label)
      values (${o.tenantId}, ${o.brandId}, ${"wa:" + o.phoneHash.slice(0, 24)}, true, 'novo', ${o.at}, ${this.crypto.encrypt(o.fromPhone)}, ${o.phoneHash}, ${o.fromPhone.slice(-4)}, ${dial}, 'organic', 'whatsapp')
      on conflict (brand_id, external_id) do update set updated_at = now() returning id`);
    await tx.execute(sql`update wa_conversations set player_id = coalesce(player_id, ${sk!.id}) where id = ${o.conversationId}`);
    await this.audit.log(tx, o.tenantId, null, "wa.bot_first_reply", { type: "player", id: sk!.id }, { conversationId: o.conversationId, explicitOptIn: o.isOptIn, brandId: o.brandId, phoneHash: o.phoneHash });
    return { playerId: sk!.id, body: bot.texts };
  }

  // ------------------------------------------------------------------ relatorio
  async report(user: SessionUser, brandId: string, days = 30) {
    const from = new Date(Date.now() - Math.min(Math.max(days, 1), 365) * DAY);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const br = await one(tx, sql`select settings from brands where id = ${brandId}`);
      if (!br) return null;
      const cs = costSettingsOf(br.settings);
      const sent = await rows(tx, sql`
        select c.cost_class, count(*)::int as n from wa_message_costs c join outbound_messages m on m.id = c.message_id
        where c.brand_id = ${brandId} and c.created_at >= ${from} and c.reason <> 'sem_retorno_esperado' and m.status in ('despachada','enviada','entregue','lida') group by 1`);
      const q = await rows(tx, sql`select status, count(*)::int as n from wa_window_queue where brand_id = ${brandId} and (status = 'pendente' or created_at >= ${from}) group by 1`);
      const qn = (s: string) => q.find((x) => x.status === s)?.n ?? 0;
      const month = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
      const accs = await rows(tx, sql`
        select a.id, a.label, a.phone_number, coalesce(u.n, 0)::int as used from wa_accounts a
        left join (select account_id, count(*) as n from wa_message_costs where brand_id = ${brandId} and cost_class = 'free_service' and created_at >= ${month} group by 1) u on u.account_id = a.id
        where a.brand_id = ${brandId} and a.removed_at is null order by a.created_at`);
      const free = sent.filter((x) => x.cost_class.startsWith("free")).reduce((s, x) => s + x.n, 0);
      return {
        brandId, windowDays: days, freeOnly: cs.freeOnly,
        sent: { total: sent.reduce((s, x) => s + x.n, 0), free, paid: sent.reduce((s, x) => s + x.n, 0) - free, byClass: Object.fromEntries(sent.map((x) => [x.cost_class, x.n])) },
        awaitingWindow: qn("pendente"), releasedFromQueue: qn("liberada"), expiredWithoutWindow: qn("vencida"),
        allowance: { perNumberPerMonth: cs.freeOnly.allowance, numbers: accs.map((a) => ({ accountId: a.id, label: a.label, phoneNumber: a.phone_number, used: a.used, remaining: Math.max(0, cs.freeOnly.allowance - a.used), pct: Math.round((a.used / cs.freeOnly.allowance) * 100) })) },
      };
    });
  }
}

