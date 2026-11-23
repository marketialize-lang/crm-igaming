import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { bmBodyText, bmLanguageToLocale, effectiveDailyLimit, isHealthyNumber, type SessionUser } from "@crm/shared";
import { DbService, arr, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { automationOf } from "../brands/brands.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { ApiException, badRequest } from "../common/http.js";
import { playerTimezone } from "../common/countries.js";
import { now as clockNow } from "../common/clock.js";
import { OutboundService, quietUntil } from "./outbound.service.js";
import { accountCapacityView, accountUsage } from "../whatsapp/bm.service.js";
import { numberIsBlocking } from "../whatsapp/bm-events.js";

/** Campanhas longas: a mensagem espera ate 7 dias por capacidade diaria (o limite diario do numero manda, nao o fim do dia). */
export const BM_MESSAGE_TTL_MINUTES = 7 * 24 * 60;
export const BM_DEFAULT_PER_SECOND = 5;
export const BM_MAX_PER_SECOND = 80;
const TICK_WINDOW_MS = 60_000;

export const campaignBmSchema = z.object({
  bmId: z.string().uuid(),
  /** Numeros da MESMA BM que podem disparar a campanha. */
  accountIds: z.array(z.string().uuid()).min(1).max(50),
  /** Modelo aprovado da BM (wa_bm_templates). */
  templateId: z.string().uuid(),
  /** Teto de velocidade (mensagens/segundo, somando os numeros). */
  maxPerSecond: z.number().int().min(1).max(BM_MAX_PER_SECOND).default(BM_DEFAULT_PER_SECOND),
});
export type CampaignBm = z.infer<typeof campaignBmSchema>;

export interface BmRefs { bm: Row; accounts: Row[]; template: Row; locale: string; body: Record<string, string>; category: "marketing" | "utility" }

export { priceFor } from "../whatsapp/pricing.js";

@Injectable()
export class BmCampaignsService {
  private readonly log = new Logger("BmCampaigns");

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly outbound: OutboundService,
  ) {}

  /** Valida BM + numeros + modelo da campanha (tudo da mesma casa e da mesma BM) e deriva o texto da mensagem a partir do modelo. */
  async resolveRefs(tx: Tx, brandId: string, bm: CampaignBm): Promise<BmRefs> {
    const bmRow = await one(tx, sql`select * from wa_business_accounts where id = ${bm.bmId} and brand_id = ${brandId} and removed_at is null`);
    if (!bmRow) throw badRequest("BM invalida para esta casa");
    if (bmRow.status !== "connected") throw badRequest("a BM nao esta conectada (re-sincronize)");
    const ids = [...new Set(bm.accountIds)];
    const accounts = await rows(tx, sql`select * from wa_accounts where id = any(${arr(ids)}::uuid[]) and bm_id = ${bm.bmId} and removed_at is null`);
    if (accounts.length !== ids.length) throw badRequest("todos os numeros precisam ser desta BM (nao e permitido misturar BMs)");
    const template = await one(tx, sql`select * from wa_bm_templates where id = ${bm.templateId} and bm_id = ${bm.bmId}`);
    if (!template) throw badRequest("modelo invalido para esta BM");
    const bodyComp = (template.components as { type?: string; text?: string }[]).find((c) => c.type === "BODY");
    const bodyVars = new Set([...(bodyComp?.text ?? "").matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1]));
    if (bodyVars.size !== (template.variables as string[]).length) throw badRequest("este modelo veio da Meta sem mapeamento de variaveis: recrie o modelo pelo CRM para usar variaveis");
    const locale = bmLanguageToLocale(template.language);
    return {
      bm: bmRow, accounts, template, locale,
      body: { [locale]: bmBodyText(template.components, template.variables) },
      category: String(template.category).toUpperCase() === "UTILITY" ? "utility" : "marketing",
    };
  }

  /** Confere tudo antes de enviar/agendar uma campanha de BM. Falha com 409 e o motivo. */
  async assertReadyToSend(tx: Tx, c: Row): Promise<void> {
    const refs = await this.resolveRefs(tx, c.brand_id, { bmId: c.bm_id, accountIds: c.bm_account_ids, templateId: c.bm_template_id, maxPerSecond: c.max_per_second ?? BM_DEFAULT_PER_SECOND });
    const conflict = (code: string, msg: string) => new ApiException(HttpStatus.CONFLICT, code, msg);
    if (!c.estimate || !c.estimated_at) throw conflict("estimate_required", "calcule a estimativa de custo antes de disparar (POST campaigns/:id/estimate)");
    if ((c.estimate.missingRates ?? []).length) throw conflict("price_table_missing", `tabela de precos sem valor para: ${(c.estimate.missingRates as string[]).join(", ")}`);
    if (refs.template.status !== "approved") throw conflict("template_not_approved", `modelo ${refs.template.name} esta ${refs.template.status} na Meta`);
    const brand = await one(tx, sql`select settings from brands where id = ${c.brand_id}`);
    if (automationOf(brand!.settings).paused) throw conflict("brand_paused", "a casa esta pausada (Pausar tudo)");
    const bad = refs.accounts.find((a) => numberIsBlocking(a.status, a.quality));
    if (bad) throw conflict("number_blocked", `o numero ${bad.phone_number} esta com qualidade vermelha ou conta restringida: retire-o da campanha`);
    const wallet = await one(tx, sql`select enabled, balance_usd from wa_wallets where tenant_id = ${c.tenant_id}`);
    if (wallet?.enabled && Number(wallet.balance_usd) <= 0) throw conflict("wallet_empty", "carteira de creditos sem saldo: peca uma recarga ao vendedor");
    if (!refs.accounts.some((a) => isHealthyNumber({ status: a.status, quality: a.quality, enabled: a.enabled }))) throw conflict("no_healthy_number", "nenhum dos numeros esta saudavel (conectado, qualidade verde ou amarela)");
  }

  private async pauseTx(tx: Tx, c: Row, reason: string, code: string, after: (() => void)[], by: SessionUser | null) {
    await tx.execute(sql`update campaigns set status = 'pausada', pause_reason = ${reason.slice(0, 300)}, paused_at = ${clockNow()} where id = ${c.id} and status = 'enviando'`);
    await this.audit.log(tx, c.tenant_id, by, by ? "campaign.pause" : "campaign.auto_pause", { type: "campaign", id: c.id }, { code, reason: reason.slice(0, 300) });
    if (!by) after.push(() => this.realtime.emitManagers(c.tenant_id, c.brand_id, { type: "wa.bm_alert", brandId: c.brand_id, level: "critical", code: "campaign_paused", campaignId: c.id, campaignName: c.name, reason }));
  }

  async pause(tx: Tx, user: SessionUser, c: Row): Promise<void> {
    if (c.status !== "enviando") throw new ApiException(HttpStatus.CONFLICT, "not_sending", "so campanha em envio pode ser pausada");
    await this.pauseTx(tx, c, `pausada por ${user.name}`, "manual", [], user);
  }

  /** Retomar: uma pessoa confere o problema. Pode retirar numeros (nunca trocar de BM nem incluir numero novo para fugir do bloqueio). */
  async resume(tx: Tx, user: SessionUser, c: Row, dropAccountIds: string[]): Promise<void> {
    if (c.status !== "pausada") throw new ApiException(HttpStatus.CONFLICT, "not_paused", "a campanha nao esta pausada");
    const keep = (c.bm_account_ids as string[]).filter((id) => !dropAccountIds.includes(id));
    if (dropAccountIds.some((id) => !(c.bm_account_ids as string[]).includes(id))) throw badRequest("so e possivel retirar numeros que ja estao na campanha");
    if (!keep.length) throw badRequest("a campanha precisa de ao menos um numero");
    await tx.execute(sql`update campaigns set bm_account_ids = ${arr(keep)}::uuid[] where id = ${c.id}`);
    await this.assertReadyToSend(tx, { ...c, bm_account_ids: keep });
    await tx.execute(sql`update campaigns set status = 'enviando', pause_reason = null, paused_at = null, pace_until = null where id = ${c.id}`);
    await this.audit.log(tx, c.tenant_id, user, "campaign.resume", { type: "campaign", id: c.id }, { dropped: dropAccountIds.length });
  }

  /** Agendador (a cada minuto): despacha o proximo lote de cada campanha de BM em envio. */
  async tickAll(now: Date = clockNow()): Promise<number> {
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let n = 0;
    for (const t of tenants) {
      const ids = await this.db.withTenant(t.id, (tx) => rows(tx, sql`select id from campaigns where bm_id is not null and status = 'enviando'`));
      for (const c of ids) {
        try {
          n += (await this.tickCampaign(t.id, c.id, now)).dispatched;
        } catch (e) {
          this.log.warn(`campanha ${c.id}: ${(e as Error).message}`);
        }
      }
    }
    return n;
  }

  /**
   * Um passo do ritmo de uma campanha de BM:
   *  1. confere a casa (pausa), o modelo (aprovado) e os numeros (vermelho/restringido pausa a campanha);
   *  2. capacidade = limite diario efetivo (menor entre o do dono e o tier da Meta) menos o que o numero ja enviou nas ultimas 24h;
   *  3. so numeros SAUDAVEIS DA MESMA BM recebem mensagens, sempre o de mais capacidade livre (sem rodizio para driblar limite);
   *  4. teto de velocidade: no maximo `maxPerSecond` por segundo (cada mensagem leva um `notBefore` escalonado; `pace_until` evita estourar entre ticks).
   * A fila nunca troca de BM e nada sai por numero esgotado/bloqueado: espera a capacidade do dia seguinte ou a retomada manual.
   */
  async tickCampaign(tenantId: string, id: string, now: Date = clockNow()): Promise<{ dispatched: number; paused: boolean; completed: boolean }> {
    const after: (() => void)[] = [];
    const plan = await this.db.withTenant(tenantId, async (tx) => {
      const c = await one(tx, sql`select * from campaigns where id = ${id} and bm_id is not null and status = 'enviando' for update`);
      if (!c) return null;
      const brand = await one(tx, sql`select settings from brands where id = ${c.brand_id}`);
      const settings = brand!.settings;
      const stop = async (reason: string, code: string) => {
        await this.pauseTx(tx, c, reason, code, after, null);
        return { paused: true as const };
      };
      if (automationOf(settings).paused) return stop("casa pausada (Pausar tudo)", "brand_paused");
      const tpl = await one(tx, sql`select name, status from wa_bm_templates where id = ${c.bm_template_id}`);
      if (!tpl || tpl.status !== "approved") return stop(`modelo ${tpl?.name ?? ""} ${tpl?.status ?? "removido"} na Meta`, "template_not_approved");
      const accs = await rows(tx, sql`select * from wa_accounts where id = any(${arr(c.bm_account_ids)}::uuid[]) and bm_id = ${c.bm_id} and removed_at is null`);
      const bad = accs.find((a) => numberIsBlocking(a.status, a.quality));
      if (bad) return stop(`numero ${bad.phone_number}: ${bad.status === "banned" ? "conta banida" : bad.status === "restricted" ? "conta restringida" : "qualidade VERMELHA"}`, "number_blocked");
      const healthy = accs.filter((a) => isHealthyNumber({ status: a.status, quality: a.quality, enabled: a.enabled }));
      if (!healthy.length) return stop("nenhum numero saudavel (conectado, qualidade verde ou amarela)", "no_healthy_number");

      const used = await accountUsage(tx, healthy.map((a) => a.id), now);
      const remaining = new Map(healthy.map((a) => [a.id as string, Math.max(0, effectiveDailyLimit({ provider: a.provider, dailyLimit: a.daily_limit, messagingTier: a.messaging_tier ?? null }) - (used.get(a.id) ?? 0))]));
      const totalRemaining = [...remaining.values()].reduce((s, v) => s + v, 0);
      const mps = Math.min(Math.max(c.max_per_second ?? BM_DEFAULT_PER_SECOND, 1), BM_MAX_PER_SECOND);
      const horizon = now.getTime() + TICK_WINDOW_MS;
      const start = Math.max(now.getTime(), c.pace_until ? new Date(c.pace_until).getTime() : 0);
      const slots = start >= horizon ? 0 : Math.floor(((horizon - start) / 1000) * mps);
      const budget = Math.min(slots, totalRemaining);
      const slotsOut = new Map<string, { accountId: string; notBefore: Date }>();
      if (budget > 0) {
        const cands = await rows(tx, sql`
          select m.id, p.country, wc.account_id as conv_account, wc.fep_expires_at as fep_until from outbound_messages m join players p on p.id = m.player_id
          left join wa_conversations wc on wc.brand_id = m.brand_id and wc.phone_hash = m.phone_hash
          where m.campaign_id = ${id} and m.paced and m.status = 'na_fila' and m.scheduled_for <= ${now}
          -- "Priorizar janelas gratis": quem tem janela de 72h aberta sai primeiro (a que fecha antes vai na frente).
          order by ${c.smart?.prioritizeFreeWindows ? sql`(wc.fep_expires_at is null or wc.fep_expires_at <= ${now}), wc.fep_expires_at,` : sql``} m.scheduled_for, m.id limit ${budget * 2 + 20}`);
        const order = healthy.map((a) => a.id as string);
        for (const m of cands) {
          if (slotsOut.size >= budget) break;
          // Silencio no fuso do jogador: espera (nao suprime) e nao gasta capacidade.
          if (quietUntil(now, playerTimezone(m.country, settings), automationOf(settings).quietHours)) continue;
          // Mais capacidade livre primeiro; empate pela ordem fixa dos numeros.
          let best: string | null = null;
          // "Priorizar janelas gratis": a janela de 72h e do numero em que o jogador chegou; usa esse numero (se saudavel e com capacidade).
          if (c.smart?.prioritizeFreeWindows && m.conv_account && m.fep_until && new Date(m.fep_until).getTime() > now.getTime() && (remaining.get(m.conv_account) ?? 0) > 0) best = m.conv_account;
          if (best === null) for (const aid of order) if ((remaining.get(aid) ?? 0) > 0 && (best === null || remaining.get(aid)! > remaining.get(best)!)) best = aid;
          if (!best) break;
          remaining.set(best, remaining.get(best)! - 1);
          slotsOut.set(m.id, { accountId: best, notBefore: new Date(start + Math.floor((slotsOut.size * 1000) / mps)) });
        }
        if (slotsOut.size) await tx.execute(sql`update campaigns set pace_until = ${new Date(start + Math.ceil((slotsOut.size * 1000) / mps))} where id = ${id}`);
      }
      return { paused: false as const, slots: slotsOut };
    });
    for (const f of after) {
      try { f(); } catch { /* tempo real nao derruba o ritmo */ }
    }
    if (!plan) return { dispatched: 0, paused: false, completed: false };
    if (plan.paused) return { dispatched: 0, paused: true, completed: false };
    let dispatched = 0;
    if (plan.slots.size) {
      const r = await this.outbound.dispatchDue(tenantId, now, plan.slots.size, plan.slots);
      dispatched = r.sent;
      // Carteira sem saldo para a proxima mensagem: a campanha pausa (retoma por uma pessoa, depois da recarga).
      if (r.walletBlocked > 0) {
        await this.db.withTenant(tenantId, async (tx) => {
          const c = await one(tx, sql`select * from campaigns where id = ${id} and status = 'enviando' for update`);
          if (c) await this.pauseTx(tx, c, "carteira de creditos sem saldo", "wallet_empty", [], null);
        });
        return { dispatched, paused: true, completed: false };
      }
    }
    const completed = await this.db.withTenant(tenantId, async (tx) => {
      const left = await one(tx, sql`select count(*)::int as n from outbound_messages where campaign_id = ${id} and paced and status = 'na_fila'`);
      if ((left?.n ?? 0) > 0) return false;
      const r = await rows(tx, sql`update campaigns set status = 'concluida', completed_at = ${now} where id = ${id} and status = 'enviando' returning id`);
      return r.length > 0;
    });
    return { dispatched, paused: false, completed };
  }

  /** Numeros da campanha com capacidade (para estimativa e painel). */
  async capacity(tx: Tx, accounts: Row[], now: Date) {
    const used = await accountUsage(tx, accounts.map((a) => a.id), now);
    return accounts.map((a) => accountCapacityView(a, used.get(a.id) ?? 0));
  }
}
