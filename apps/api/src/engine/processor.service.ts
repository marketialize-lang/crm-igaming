import { Injectable, Logger } from "@nestjs/common";
import { now as clockNow } from "../common/clock.js";
import { sql } from "drizzle-orm";
import { Dec } from "@crm/commission";
import {
  DEPOSIT_STATE_PRECEDENCE,
  WITHDRAWAL_STATE_PRECEDENCE,
  normalizePhone,
  type CrmEvent,
} from "@crm/shared";
import { DbService, arr, one, rows, type Tx } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { StatsService, rateToBase, type RecomputeResult } from "./stats.service.js";
import { rgOf, type BrandSettingsExt } from "../brands/brands.service.js";
import { config } from "../config.js";
import { applyAttribution } from "../influencers/linking.js";
import { payloadDeviceHash, payloadDocumentHmac, payloadEmail, payloadIpHash, payloadPhone } from "../ingest/pii.js";

type Ev = CrmEvent & Record<string, any>;

/** Cadastro que adotou um contato esqueleto: a origem do esqueleto fica e o consentimento nao vem do payload (V11-3). */
function stripAdoptedClaims(ev: Ev): Ev {
  const o: any = { ...ev, __adopted: true };
  for (const k of ["marketing_consent", "ref_id", "ref_sub", "ref", "sub_id", "coupon", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "ad_id", "adset_id", "campaign_id", "fbp", "fbc", "fbclid"]) delete o[k];
  return o;
}

export interface ProcessedEvent {
  type: string;
  fresh: boolean;
  transactionId: string | null;
  occurredAt: Date;
  /** Fase 3 (Pixel): id bruto, event_id do contrato, recebimento e historico. */
  rawId?: string;
  eventId?: string;
  receivedAt?: Date;
  historical?: boolean;
  confirmedDeposit?: { occurredAt: string; amountBase: string | null };
}

interface ConfirmedDepositTransition { occurredAt: string; amountBase: string | null }

export interface ProcessOutcome {
  tenantId: string;
  brandId: string;
  playerId: string | null;
  created: boolean;
  recompute: RecomputeResult | null;
  skipped?: boolean;
  eventType?: string;
  /** Evento "fresco" (ate 2h de atraso): so estes disparam reguas. */
  fresh?: boolean;
  transactionId?: string | null;
  /** Eventos aplicados neste processamento (1 ou o lote do jogador), em ordem de occurred_at. */
  events?: ProcessedEvent[];
}

const DEPOSIT_STATUS: Record<string, string> = { deposito_iniciado: "iniciado", deposito_falhou: "falhou", deposito: "confirmado" };
const WITHDRAW_STATUS: Record<string, string> = { saque_solicitado: "solicitado", saque_recusado: "recusado", saque_pago: "pago", saque_cancelado: "cancelado" };

/** Aplica um evento bruto ao estado do jogador. Idempotente: evento ja processado e ignorado. */
@Injectable()
export class ProcessorService {
  private readonly log = new Logger("Processor");

  constructor(private readonly db: DbService, private readonly crypto: CryptoService, private readonly stats: StatsService) {}

  async processRaw(tenantId: string, rawId: string): Promise<ProcessOutcome | null> {
    try {
      return await this.db.withTenant(tenantId, async (tx) => {
        const raw = await one(tx, sql`select * from events_raw where id = ${rawId} for update`);
        if (!raw) return null;
        if (raw.status !== "pending") return { tenantId, brandId: raw.brand_id, playerId: null, created: false, recompute: null, skipped: true };
        // Serializa eventos do mesmo jogador (varios workers em paralelo).
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${raw.brand_id + ":" + raw.player_ext_id}))`);
        const brand = await one(tx, sql`select settings from brands where id = ${raw.brand_id}`);
        const settings = brand!.settings as BrandSettingsExt;
        const ev = raw.payload as Ev;
        const { playerId, created, adopted } = await this.ensurePlayer(tx, tenantId, raw.brand_id, ev.player_id, ev.type === "cadastro", ev, settings);
        const confirmedDeposit = await this.apply(tx, tenantId, raw.brand_id, playerId, adopted && ev.type === "cadastro" ? stripAdoptedClaims(ev) : ev, settings);
        const recompute = await this.stats.recompute(tx, playerId, settings);
        await tx.execute(sql`update events_raw set status = 'processed', processed_at = now(), error = null where id = ${rawId}`);
        const fresh = raw.fresh && !raw.historical;
        return {
          tenantId, brandId: raw.brand_id, playerId, created, recompute,
          eventType: ev.type, fresh, transactionId: (ev as any).transaction_id ?? null,
          events: [{
            type: ev.type, fresh, transactionId: (ev as any).transaction_id ?? null, occurredAt: new Date(ev.occurred_at),
            rawId: String(raw.id), eventId: raw.event_id ?? ev.event_id, receivedAt: new Date(raw.received_at), historical: !!raw.historical,
            ...(confirmedDeposit && raw.fresh && !raw.historical ? { confirmedDeposit } : {}),
          }],
        };
      });
    } catch (err) {
      // Continua "pending" (a fila tenta de novo); vira "failed" apos a ultima tentativa (markFailed).
      this.log.error(`falha ao processar evento ${rawId}: ${(err as Error).message}`);
      await this.db
        .withTenant(tenantId, (tx) =>
          tx.execute(sql`update events_raw set error = ${String((err as Error).message).slice(0, 500)} where id = ${rawId} and status = 'pending'`),
        )
        .catch(() => undefined);
      throw err;
    }
  }

  /**
   * Varios eventos do MESMO jogador numa transacao: aplica em ordem de occurred_at e recalcula 1 vez (QA D4).
   * Qualquer erro desfaz o lote inteiro (quem chamou reprocessa um a um).
   */
  async processBatch(tenantId: string, rawIds: string[]): Promise<ProcessOutcome | null> {
    return this.db.withTenant(tenantId, async (tx) => {
      const raws = await rows(tx, sql`select * from events_raw where id = any(${arr(rawIds)}::bigint[]) for update`);
      const pending = raws.filter((r) => r.status === "pending").sort((a, b) => +new Date(a.occurred_at) - +new Date(b.occurred_at) || Number(a.id) - Number(b.id));
      if (!pending.length) return null;
      const first = pending[0]!;
      if (pending.some((r) => r.brand_id !== first.brand_id || r.player_ext_id !== first.player_ext_id)) throw new Error("lote com jogadores diferentes");
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${first.brand_id + ":" + first.player_ext_id}))`);
      const brand = await one(tx, sql`select settings from brands where id = ${first.brand_id}`);
      const settings = brand!.settings as BrandSettingsExt;
      const hasRegistration = pending.some((r) => (r.payload as Ev).type === "cadastro");
      const { playerId, created, adopted } = await this.ensurePlayer(tx, tenantId, first.brand_id, first.player_ext_id, hasRegistration, pending.map((r) => r.payload as Ev).find((e) => e.type === "cadastro"), settings);
      const events: ProcessedEvent[] = [];
      for (const raw of pending) {
        let ev = raw.payload as Ev;
        if (adopted && ev.type === "cadastro") ev = stripAdoptedClaims(ev);
        const confirmedDeposit = await this.apply(tx, tenantId, first.brand_id, playerId, ev, settings);
        events.push({
          type: ev.type, fresh: raw.fresh && !raw.historical, transactionId: (ev as any).transaction_id ?? null, occurredAt: new Date(ev.occurred_at),
          rawId: String(raw.id), eventId: raw.event_id ?? ev.event_id, receivedAt: new Date(raw.received_at), historical: !!raw.historical,
          ...(confirmedDeposit && raw.fresh && !raw.historical ? { confirmedDeposit } : {}),
        });
      }
      const recompute = await this.stats.recompute(tx, playerId, settings);
      await tx.execute(sql`update events_raw set status = 'processed', processed_at = now(), error = null
                           where id = any(${arr(pending.map((r) => String(r.id)))}::bigint[])`);
      const last = events[events.length - 1]!;
      return {
        tenantId, brandId: first.brand_id, playerId, created, recompute,
        eventType: last.type, fresh: last.fresh, transactionId: last.transactionId, events,
      };
    });
  }

  async markFailed(tenantId: string, rawId: string): Promise<void> {
    await this.db.withTenant(tenantId, (tx) =>
      tx.execute(sql`update events_raw set status = 'failed' where id = ${rawId} and status = 'pending'`),
    );
  }

  private async ensurePlayer(tx: Tx, tenantId: string, brandId: string, extId: string, isRegistration: boolean, ev?: Ev, settings?: BrandSettingsExt): Promise<{ playerId: string; created: boolean; adopted?: boolean }> {
    const found = await one(tx, sql`select id from players where brand_id = ${brandId} and external_id = ${extId}`);
    if (found) return { playerId: found.id, created: false };
    // Contato que escreveu antes (robo de primeira resposta): o cadastro com o mesmo celular adota o contato em vez de duplicar.
    if (isRegistration && ev) {
      const rawPhone = payloadPhone(this.crypto, ev);
      const e164 = rawPhone ? normalizePhone(rawPhone, ev.country ?? settings?.countries?.[0] ?? null) : null;
      if (e164) {
        // V11-3: so adota contato recente, sem vinculo de influenciador e sem consentimento proprio (digitar o celular alheio nao rende a conversa de outra pessoa).
        const adopted = await one(tx, sql`
          update players set external_id = ${extId}, updated_at = now()
          where brand_id = ${brandId} and phone_hash = ${this.crypto.lookupHash(e164)} and external_id like 'wa:%' and incomplete
            and influencer_id is null and ref_id is null and marketing_consent = '{}'::jsonb
            and created_at > now() - make_interval(mins => ${config.skeletonAdoptWindowMin}) returning id`);
        if (adopted) await tx.execute(sql`insert into audit_log (tenant_id, action, target_type, target_id, details) values (${tenantId}, 'player.skeleton_adopted', 'player', ${adopted.id}, ${JSON.stringify({ brandId, externalId: extId })}::jsonb)`);
        if (adopted) return { playerId: adopted.id, created: true, adopted: true };
      }
    }
    // Evento antes do cadastro: cria jogador "esqueleto" (incompleto), completado quando o cadastro chegar.
    const r = await one(tx, sql`
      insert into players (tenant_id, brand_id, external_id, incomplete, temperature, temperature_since)
      values (${tenantId}, ${brandId}, ${extId}, ${!isRegistration}, 'novo', ${clockNow()})
      returning id`);
    await tx.execute(sql`
      insert into temperature_history (tenant_id, brand_id, player_id, from_temp, to_temp, at)
      values (${tenantId}, ${brandId}, ${r!.id}, null, 'novo', ${clockNow()})`);
    return { playerId: r!.id, created: true };
  }

  private async apply(tx: Tx, tenantId: string, brandId: string, playerId: string, ev: Ev, settings: BrandSettingsExt): Promise<ConfirmedDepositTransition | null | void> {
    const at = new Date(ev.occurred_at);
    switch (ev.type) {
      case "cadastro":
      case "atualizacao_jogador":
        await this.applyProfile(tx, playerId, ev, settings, ev.type === "cadastro");
        return applyAttribution(tx, { tenantId, brandId, playerId, ev, settings, isRegistration: ev.type === "cadastro" });
      case "deposito_iniciado":
      case "deposito":
      case "deposito_falhou":
        return this.upsertTx(tx, tenantId, brandId, playerId, "deposit", DEPOSIT_STATUS[ev.type]!, DEPOSIT_STATE_PRECEDENCE[ev.type]!, ev, at);
      case "saque_solicitado":
      case "saque_pago":
      case "saque_recusado":
        return this.upsertTx(tx, tenantId, brandId, playerId, "withdrawal", WITHDRAW_STATUS[ev.type]!, WITHDRAWAL_STATE_PRECEDENCE[ev.type]!, ev, at);
      case "saque_cancelado":
        // Sinal de risco de jogo (cancelou o saque, em geral para voltar a jogar). NUNCA gatilho de oferta:
        // sobe o nivel de risco e aplica trava de risco (sem ofertas/automacao) por N dias.
        await this.upsertTx(tx, tenantId, brandId, playerId, "withdrawal", WITHDRAW_STATUS[ev.type]!, WITHDRAWAL_STATE_PRECEDENCE[ev.type]!, ev, at);
        return this.applyRiskSignal(tx, tenantId, brandId, playerId, "saque_cancelado", { transaction_id: ev.transaction_id, reason: ev.reason ?? null }, at, settings);
      case "chargeback":
        // QA D3: nao muda o total depositado bruto; desconta do liquido/NGR (recompute) e vira sinal de risco/fraude.
        await this.upsertTx(tx, tenantId, brandId, playerId, "chargeback", "registrado", 1, ev, at);
        await tx.execute(sql`
          insert into rg_signals (tenant_id, brand_id, player_id, type, details, at)
          select ${tenantId}, ${brandId}, ${playerId}, 'chargeback', ${JSON.stringify({ transaction_id: ev.transaction_id, reason: ev.reason ?? null })}::jsonb, ${at}
          where not exists (select 1 from rg_signals where player_id = ${playerId} and type = 'chargeback' and details->>'transaction_id' = ${ev.transaction_id})`);
        await tx.execute(sql`update players set tags = array(select distinct unnest(tags || array['chargeback'])) where id = ${playerId}`);
        return;
      case "bonus_concedido":
      case "bonus_cumprido":
      case "bonus_cancelado":
        return this.applyBonus(tx, tenantId, brandId, playerId, ev, at);
      case "resumo_apostas":
        return this.applyBetSummary(tx, tenantId, brandId, playerId, ev);
      case "aposta":
        return this.applyBet(tx, tenantId, brandId, playerId, ev, settings);
      case "login":
        await tx.execute(sql`
          update players set last_login_at = greatest(coalesce(last_login_at, ${at}), ${at}),
                 ip = coalesce(${payloadIpHash(this.crypto, ev)}, ip), ip_enc = coalesce(${ev.ip_enc ?? null}, ip_enc),
                 device_id = coalesce(${payloadDeviceHash(this.crypto, ev)}, device_id),
                 user_agent = coalesce(${ev.user_agent ?? null}, user_agent)
          where id = ${playerId}`);
        return;
      case "autoexclusao":
        // Estado pelo occurred_at mais recente de cada lado (QA D1). Reativa so se o "false" for POSTERIOR ao ultimo "true";
        // empate ou duvida: prevalece a exclusao. `until` so vale do "true" mais recente.
        if (ev.active) {
          await tx.execute(sql`
            update players set
              self_excluded_until = case when self_excluded_true_at is null or ${at} >= self_excluded_true_at then ${ev.until ?? null}::timestamptz else self_excluded_until end,
              self_excluded_true_at = greatest(coalesce(self_excluded_true_at, ${at}), ${at})
            where id = ${playerId}`);
        } else {
          await tx.execute(sql`
            update players set self_excluded_false_at = greatest(coalesce(self_excluded_false_at, ${at}), ${at}) where id = ${playerId}`);
        }
        await tx.execute(sql`
          update players set self_excluded = (self_excluded_true_at is not null
            and (self_excluded_false_at is null or self_excluded_true_at >= self_excluded_false_at))
          where id = ${playerId}`);
        return;
      case "responsible_pause":
        await tx.execute(sql`update players set
          responsible_pause_active=${ev.active},
          responsible_pause_until=${ev.active ? ev.until ?? null : null}::timestamptz,
          responsible_pause_at=${at}
          where id=${playerId} and (responsible_pause_at is null or responsible_pause_at<=${at})`);
        return;
      case "deposit_limit":
        await tx.execute(sql`update players set deposit_limit_active=${ev.active},deposit_limit_at=${at}
          where id=${playerId} and (deposit_limit_at is null or deposit_limit_at<=${at})`);
        return;
      case "kyc":
        await tx.execute(sql`
          update players set kyc_status = ${ev.status}, kyc_at = ${at}
          where id = ${playerId} and (kyc_at is null or ${at} >= kyc_at)`);
        return;
      case "ticket_aberto":
        await tx.execute(sql`update players set open_tickets = open_tickets + 1 where id = ${playerId}`);
        return;
      case "ticket_resolvido":
        await tx.execute(sql`update players set open_tickets = greatest(open_tickets - 1, 0) where id = ${playerId}`);
        return;
    }
  }

  private async applyRiskSignal(tx: Tx, tenantId: string, brandId: string, playerId: string, type: string, details: Record<string, unknown>, at: Date, settings: BrandSettingsExt) {
    const days = rgOf(settings).holdDaysOnWithdrawalCancel;
    const holdUntil = new Date(at.getTime() + days * 86_400_000);
    await tx.execute(sql`
      insert into rg_signals (tenant_id, brand_id, player_id, type, details, at)
      values (${tenantId}, ${brandId}, ${playerId}, ${type}, ${JSON.stringify(details)}::jsonb, ${at})`);
    await tx.execute(sql`
      update players set
        withdrawals_cancelled = withdrawals_cancelled + 1,
        rg_level = least(3, rg_level + 1),
        rg_hold_until = case when ${days} > 0 then greatest(coalesce(rg_hold_until, ${holdUntil}), ${holdUntil}) else rg_hold_until end,
        updated_at = now()
      where id = ${playerId}`);
  }

  private async applyProfile(tx: Tx, playerId: string, ev: Ev, settings: BrandSettingsExt, isRegistration: boolean) {
    const country: string | null = ev.country ?? null;
    let phoneEnc: string | null = null, phoneHash: string | null = null, last4: string | null = null, cc: string | null = null;
    const rawPhone = payloadPhone(this.crypto, ev);
    if (rawPhone) {
      const e164 = normalizePhone(rawPhone, country ?? settings.countries?.[0] ?? null);
      if (e164) {
        phoneEnc = this.crypto.encrypt(e164);
        phoneHash = this.crypto.lookupHash(e164);
        last4 = e164.slice(-4);
        cc = guessDialCode(e164);
      }
    }
    const rawEmail = payloadEmail(this.crypto, ev);
    const emailEnc = rawEmail ? this.crypto.encrypt(rawEmail.toLowerCase()) : null;
    const utm: Record<string, string> = {};
    for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) if (ev[k]) utm[k.replace("utm_", "")] = ev[k];
    const ad: Record<string, string> = {};
    for (const k of ["ad_id", "adset_id", "campaign_id", "fbp", "fbc", "fbclid"]) if (ev[k]) ad[k] = ev[k];

    // Indicacao (ref_id/cupom) e tratada em applyAttribution (primeiro vinculo vale); aqui so anuncio/organico.
    let sourceType: string | null = null;
    let sourceLabel: string | null = null;
    if (ev.__adopted) {
      sourceType = null; // contato adotado: a origem do esqueleto fica
    } else if (ev.ref_id) {
      sourceType = null;
    } else if (ev.ad_id || ev.fbclid || ev.utm_source) {
      sourceType = "ad";
      sourceLabel = ev.utm_campaign ?? ev.utm_source ?? ev.ad_id ?? "anuncio";
    } else if (isRegistration) {
      sourceType = "organic";
    }

    await tx.execute(sql`
      update players set
        name = coalesce(${ev.name ?? null}, name),
        phone_enc = coalesce(${phoneEnc}, phone_enc),
        phone_hash = coalesce(${phoneHash}, phone_hash),
        phone_last4 = coalesce(${last4}, phone_last4),
        phone_cc = coalesce(${cc}, phone_cc),
        email_enc = coalesce(${emailEnc}, email_enc),
        country = coalesce(${country}, country),
        language = coalesce(${ev.language ?? null}, language),
        currency = coalesce(${ev.currency ?? null}, currency),
        coupon = coalesce(${ev.coupon ?? null}, coupon),
        utm = utm || ${JSON.stringify(utm)}::jsonb,
        ad = ad || ${JSON.stringify(ad)}::jsonb,
        ip = coalesce(${payloadIpHash(this.crypto, ev)}, ip),
        ip_enc = coalesce(${ev.ip_enc ?? null}, ip_enc),
        user_agent = coalesce(${ev.user_agent ?? null}, user_agent),
        device_id = coalesce(${payloadDeviceHash(this.crypto, ev)}, device_id),
        document_hash = coalesce(${payloadDocumentHmac(this.crypto, ev)}, document_hash),
        birth_year = coalesce(${ev.birth_year ?? null}, birth_year),
        birth_date = coalesce(${validBirthDate(ev.birth_date)}::date, birth_date),
        marketing_consent = marketing_consent || ${JSON.stringify(ev.marketing_consent ?? {})}::jsonb,
        source_type = case when ${sourceType}::text is not null and source_type in ('unknown','organic') then ${sourceType} else source_type end,
        source_label = case when ${sourceType}::text is not null and source_type in ('unknown','organic') then ${sourceLabel} else source_label end,
        registered_at = case when ${isRegistration} then coalesce(least(registered_at, ${ev.occurred_at}::timestamptz), ${ev.occurred_at}::timestamptz) else registered_at end,
        incomplete = case when ${isRegistration} then false else incomplete end,
        updated_at = now()
      where id = ${playerId}`);
  }

  private async upsertTx(tx: Tx, tenantId: string, brandId: string, playerId: string, kind: string, status: string, rank: number, ev: Ev, at: Date) {
    let wasConfirmed = false;
    if (kind === "deposit" && status === "confirmado") {
      // Serializa estados da mesma transação. Só a primeira transição para confirmado gera um pulso ao vivo.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${brandId}:deposit:${ev.transaction_id}`}))`);
      const prior = await one(tx, sql`select status from transactions where brand_id = ${brandId} and kind = 'deposit' and transaction_id = ${ev.transaction_id} for update`);
      wasConfirmed = prior?.status === "confirmado";
    }
    const amount: string | null = ev.amount ?? null;
    const currency: string | null = ev.currency ?? null;
    let amountBase: string | null = null;
    if (amount && currency) {
      const rate = await rateToBase(tx, tenantId, currency, at);
      if (rate !== null) amountBase = (Number(amount) * rate).toFixed(8);
      else this.log.warn(`sem taxa de cambio para ${currency}; valor convertido ficara 0`);
    }
    const reason: string | null = ev.reason ?? ev.detail ?? null;
    await tx.execute(sql`
      insert into transactions (tenant_id, brand_id, player_id, kind, transaction_id, status, state_rank, last_event_id,
                                amount, currency, amount_base, method, gateway, reason, occurred_at, first_seen_at, bonus_id)
      values (${tenantId}, ${brandId}, ${playerId}, ${kind}, ${ev.transaction_id}, ${status}, ${rank}, ${ev.event_id},
              ${amount}::numeric, ${currency}, ${amountBase}::numeric, ${ev.method ?? null}, ${ev.gateway ?? null}, ${reason},
              ${at}, ${at}, ${typeof ev.bonus_id === "string" ? ev.bonus_id : null})
      on conflict (brand_id, kind, transaction_id) do update set
        status = excluded.status, state_rank = excluded.state_rank, last_event_id = excluded.last_event_id,
        amount = coalesce(excluded.amount, transactions.amount),
        currency = coalesce(excluded.currency, transactions.currency),
        amount_base = coalesce(excluded.amount_base, transactions.amount_base),
        method = coalesce(excluded.method, transactions.method),
        gateway = coalesce(excluded.gateway, transactions.gateway),
        reason = coalesce(excluded.reason, transactions.reason),
        bonus_id = coalesce(excluded.bonus_id, transactions.bonus_id),
        occurred_at = excluded.occurred_at, updated_at = now()
      where excluded.state_rank > transactions.state_rank
         or (excluded.state_rank = transactions.state_rank and excluded.occurred_at >= transactions.occurred_at)`);
    if (kind === "deposit" && status === "confirmado" && !wasConfirmed) {
      const saved = await one(tx, sql`select status, amount_base from transactions where brand_id = ${brandId} and kind = 'deposit' and transaction_id = ${ev.transaction_id}`);
      if (saved?.status === "confirmado") return { occurredAt: at.toISOString(), amountBase: saved.amount_base == null ? null : String(saved.amount_base) };
    }
    // Evento de estado "menor" que chegou atrasado: nao muda o estado, mas completa dados e o primeiro horario visto.
    await tx.execute(sql`
      update transactions set first_seen_at = least(first_seen_at, ${at}),
             amount = coalesce(amount, ${amount}::numeric), currency = coalesce(currency, ${currency}),
             amount_base = coalesce(amount_base, ${amountBase}::numeric),
             bonus_id = coalesce(bonus_id, ${typeof ev.bonus_id === "string" ? ev.bonus_id : null})
      where brand_id = ${brandId} and kind = ${kind} and transaction_id = ${ev.transaction_id}`);
    return null;
  }

  private async applyBonus(tx: Tx, tenantId: string, brandId: string, playerId: string, ev: Ev, at: Date) {
    const status = ev.type === "bonus_concedido" ? "concedido" : ev.type === "bonus_cumprido" ? "cumprido" : "cancelado";
    let amountBase: string | null = null;
    if (ev.amount && ev.currency) {
      const rate = await rateToBase(tx, tenantId, ev.currency, at);
      if (rate !== null) amountBase = (Number(ev.amount) * rate).toFixed(8);
    }
    await tx.execute(sql`
      insert into bonus_grants (tenant_id, brand_id, player_id, bonus_grant_id, bonus_id, bonus_type, amount, currency, amount_base,
                                status, converted_amount, reason, granted_at)
      values (${tenantId}, ${brandId}, ${playerId}, ${ev.bonus_grant_id}, ${ev.bonus_id ?? null}, ${ev.bonus_type ?? ev.type_bonus ?? null},
              ${ev.amount ?? null}::numeric, ${ev.currency ?? null}, ${amountBase}::numeric, ${status},
              ${ev.converted_amount ?? null}::numeric, ${ev.reason ?? null}, ${status === "concedido" ? at : null})
      on conflict (brand_id, bonus_grant_id) do update set
        status = case when excluded.status = 'concedido' then bonus_grants.status else excluded.status end,
        bonus_id = coalesce(excluded.bonus_id, bonus_grants.bonus_id),
        amount = coalesce(excluded.amount, bonus_grants.amount),
        currency = coalesce(excluded.currency, bonus_grants.currency),
        amount_base = coalesce(excluded.amount_base, bonus_grants.amount_base),
        converted_amount = coalesce(excluded.converted_amount, bonus_grants.converted_amount),
        reason = coalesce(excluded.reason, bonus_grants.reason),
        granted_at = coalesce(bonus_grants.granted_at, excluded.granted_at),
        updated_at = now()`);
  }

  /** Resumo diario reenviado para o mesmo dia SUBSTITUI o anterior. */
  private async applyBetSummary(tx: Tx, tenantId: string, brandId: string, playerId: string, ev: Ev) {
    await tx.execute(sql`
      insert into bet_daily (tenant_id, brand_id, player_id, date, bets_count, stake, payout, currency, bonus_stake, valid_stake, by_category, by_game, source)
      values (${tenantId}, ${brandId}, ${playerId}, ${ev.date}::date, ${ev.bets_count}, ${ev.stake}::numeric, ${ev.payout}::numeric,
              ${ev.currency}, ${ev.bonus_stake ?? null}::numeric, ${ev.valid_stake ?? null}::numeric,
              ${JSON.stringify(ev.by_category ?? [])}::jsonb, ${JSON.stringify(ev.by_game ?? [])}::jsonb, 'resumo')
      on conflict (brand_id, player_id, date) do update set
        bets_count = excluded.bets_count, stake = excluded.stake, payout = excluded.payout, currency = excluded.currency,
        bonus_stake = excluded.bonus_stake, valid_stake = excluded.valid_stake, by_category = excluded.by_category, by_game = excluded.by_game,
        source = 'resumo', updated_at = now()`);
  }

  /** Aposta individual: soma no dia (no fuso da casa). */
  private async applyBet(tx: Tx, tenantId: string, brandId: string, playerId: string, ev: Ev, settings: BrandSettingsExt) {
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: settings.timezone || "UTC" }).format(new Date(ev.occurred_at));
    const cur = await one(tx, sql`select by_category, by_game from bet_daily where brand_id = ${brandId} and player_id = ${playerId} and date = ${date}::date`);
    const cats: { category: string; stake: string; payout: string; bets_count: number }[] = cur?.by_category ?? [];
    const c = cats.find((x) => x.category === ev.category);
    const payout = ev.payout ?? "0";
    if (c) {
      c.stake = (Number(c.stake) + Number(ev.stake)).toFixed(2);
      c.payout = (Number(c.payout) + Number(payout)).toFixed(2);
      c.bets_count += 1;
    } else cats.push({ category: ev.category, stake: ev.stake, payout, bets_count: 1 });
    // v1.1: com game_id e provider, a aposta tambem entra no by_game do dia (soma decimal exata).
    const games: { game_id: string; provider: string; stake: string; payout: string; bets_count: number }[] = cur?.by_game ?? [];
    if (ev.game_id && ev.provider) {
      const g = games.find((x) => x.game_id === ev.game_id && x.provider === ev.provider);
      if (g) {
        g.stake = Dec.of(g.stake).add(ev.stake).toFixed(8);
        g.payout = Dec.of(g.payout).add(payout).toFixed(8);
        g.bets_count += 1;
      } else games.push({ game_id: ev.game_id, provider: ev.provider, stake: ev.stake, payout, bets_count: 1 });
    }
    await tx.execute(sql`
      insert into bet_daily (tenant_id, brand_id, player_id, date, bets_count, stake, payout, currency, by_category, by_game, source)
      values (${tenantId}, ${brandId}, ${playerId}, ${date}::date, 1, ${ev.stake}::numeric, ${payout}::numeric, ${ev.currency},
              ${JSON.stringify(cats)}::jsonb, ${JSON.stringify(games)}::jsonb, 'apostas')
      on conflict (brand_id, player_id, date) do update set
        bets_count = bet_daily.bets_count + 1, stake = bet_daily.stake + excluded.stake, payout = bet_daily.payout + excluded.payout,
        by_category = ${JSON.stringify(cats)}::jsonb, by_game = ${JSON.stringify(games)}::jsonb, updated_at = now()`);
  }
}

/** Codigo do pais pelo maior prefixo conhecido. */
import { DIAL_CODES } from "@crm/shared";
const CODES = [...new Set(Object.values(DIAL_CODES))].sort((a, b) => b.length - a.length);
export function guessDialCode(e164: string): string | null {
  const digits = e164.replace(/\D/g, "");
  return CODES.find((c) => digits.startsWith(c) && digits.length - c.length >= 6) ?? null;
}

/** birth_date (AAAA-MM-DD) ainda nao esta no contrato v1; aceito se vier (campos extras sao preservados). */
function validBirthDate(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(v + "T00:00:00Z");
  return Number.isNaN(d.getTime()) || d.getUTCFullYear() < 1900 ? null : v;
}
