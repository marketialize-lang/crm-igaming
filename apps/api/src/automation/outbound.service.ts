import { Injectable, Logger } from "@nestjs/common";
import { sql } from "drizzle-orm";
import type { MessageCategory, OutboundMessage, SendRequest } from "@crm/shared";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { automationOf, type BrandSettingsExt } from "../brands/brands.service.js";
import { tenantSettings } from "../common/tenant-settings.js";
import { now as clockNow } from "../common/clock.js";
import { playerResponsibleBlock } from "../common/player-responsible-gaming.js";
import { LinksService } from "../links/links.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { playerTimezone } from "../common/countries.js";
import { WaBusService } from "../whatsapp/wa-bus.service.js";
import { CostService, costSettingsOf } from "../whatsapp/cost.service.js";
import { WalletService } from "../whatsapp/wallet.service.js";
import { recommendedGameText } from "../games/games.service.js";
import { FreeWindowsService } from "../whatsapp/free-windows.service.js";
import { approvedMediaAsset, publicMediaUrl } from "../ai/ai-media-links.js";

const HOUR = 3_600_000;

export type SourceType = "journey" | "campaign" | "manual" | "system";

/** Motivos de supressao (sempre ativos; ordem de verificacao). */
import { decideOffer } from "../uplift/holdout.js";
import { enqueueFreeRoundsForOffer } from "../uplift/actions.service.js";

export const SUPPRESSION_REASONS = [
  "casa_pausada",
  "autoexcluido",
  "menor_de_idade",
  "opt_out",
  "trava_de_risco",
  "sem_opt_in",
  "atendimento_aberto",
  "sem_celular",
  "limite_diario",
  "silencio",
  // Fase 4: risco de dano nivel 2 / trava (ofertas da regua), cacador de bonus (bonus automaticos), VIP que ignora a automacao.
  "cacador_bonus",
  "vip_contato_humano",
  // Custos: "so marketing com retorno esperado", carteira sem preco, modo "somente janelas gratis" sem franquia.
  "sem_retorno_esperado",
  "preco_indefinido",
  "franquia_esgotada",
  // Canais gratuitos (e-mail, Web Push, pop-up): canal indisponivel para a pessoa ou desligado na casa.
  "sem_email",
  "sem_push",
  "sem_presenca_site",
  "canal_desativado",
  "sem_canal_disponivel",
  // SMS: pais sem preco na tabela de custo da casa.
  "sem_preco_sms",
  // Motores 2 e 3 (prova de lucro): jogo responsavel, orcamento, pausa do piloto, supressao por segmento, controle global e local.
  "jogo_responsavel",
  "orcamento_esgotado",
  "automacao_pausada",
  "supressao_segmento",
  "holdout_global",
  "controle_automacao",
] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];

export interface QueueMessageInput {
  tenantId: string;
  brandId: string;
  settings: BrandSettingsExt;
  playerId: string;
  /** Texto por idioma ("pt-BR", "en", "zh-CN", ...). Variaveis: {nome} {bonus} {codigo_bonus} {link} {valor_ultimo_deposito} {dias_sem_depositar} */
  body: Record<string, string>;
  bonusId?: string | null;
  linkUrl?: string | null;
  templateId?: string | null;
  sourceType: SourceType;
  sourceId?: string | null;
  runId?: string | null;
  campaignId?: string | null;
  /** marketing (ofertas, regua), utility (avisos: deposito pendente, saque pago), service (resposta do atendente). */
  category?: MessageCategory;
  /** Fora do horario: true = agenda para o fim do silencio; false = suprime (ex.: deposito pendente). */
  deferrable: boolean;
  /** Mensagem informativa (ex.: "saque pago") nao e oferta: a trava de risco nao a bloqueia. */
  informational?: boolean;
  /** Validade (deposito pendente: 30 min). Padrao: fim do dia local do jogador. */
  expiresInMinutes?: number;
  conversationId?: string | null;
  accountId?: string | null;
  sentBy?: string | null;
  /** BM de disparo: mensagem de campanha despachada pelo ritmo da campanha (nao pelo despachante geral) usando um modelo da BM. */
  paced?: boolean;
  bmTemplateId?: string | null;
  now?: Date;
  /** Supressao extra decidida por quem enfileira (ex.: "so marketing com retorno esperado"); so vale se nenhuma supressao padrao se aplicou. */
  extraSuppression?: SuppressionReason;
}

export interface QueueMessageResult {
  messageId: string;
  status: "na_fila" | "suprimida";
  reason: SuppressionReason | null;
  scheduledFor: Date;
}

function localHourMinute(d: Date, tz: string): { h: number; m: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz || "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  return { h: Number(parts.find((p) => p.type === "hour")!.value), m: Number(parts.find((p) => p.type === "minute")!.value) };
}

/** Esta no silencio (ex.: 22h–8h)? Se sim, devolve quando termina. */
export function quietUntil(d: Date, tz: string, q: { start: number; end: number }): Date | null {
  if (q.start === q.end) return null;
  const { h, m } = localHourMinute(d, tz);
  const inQuiet = q.start > q.end ? h >= q.start || h < q.end : h >= q.start && h < q.end;
  if (!inQuiet) return null;
  const hoursToEnd = (q.end - h + 24) % 24 || 24;
  return new Date(d.getTime() + hoursToEnd * HOUR - m * 60_000 - d.getUTCSeconds() * 1000 - d.getUTCMilliseconds());
}

/** Fim do dia local (meia-noite seguinte no fuso). */
export function endOfLocalDay(d: Date, tz: string): Date {
  const { h, m } = localHourMinute(d, tz);
  return new Date(d.getTime() + (24 - h) * HOUR - m * 60_000 - d.getUTCSeconds() * 1000 - d.getUTCMilliseconds());
}

/** Texto da mensagem de saida (criptografado no banco; linhas antigas podem ter o claro em `body`). */
export function messageText(crypto: CryptoService, m: Row): string {
  return m.body_enc ? crypto.decrypt(m.body_enc) : String(m.body ?? "");
}
export function messageVariables(crypto: CryptoService, m: Row): Record<string, string> {
  return m.variables_enc ? JSON.parse(crypto.decrypt(m.variables_enc)) : ((m.variables ?? {}) as Record<string, string>);
}

export function pickLocale(body: Record<string, string>, playerLang: string | null, fallback: string): string {
  const keys = Object.keys(body).filter((k) => body[k]?.trim());
  if (!keys.length) return fallback;
  const lang = (playerLang ?? "").toLowerCase();
  const exact = keys.find((k) => k.toLowerCase() === lang);
  if (exact) return exact;
  const prefix = keys.find((k) => lang && k.toLowerCase().startsWith(lang.slice(0, 2)));
  if (prefix) return prefix;
  if (keys.includes(fallback)) return fallback;
  return keys[0]!;
}

/** Variaveis de mensagem do jogador: {nome} {bonus} {codigo_bonus} {jogo_recomendado} {valor_ultimo_deposito} {dias_sem_depositar} (compartilhado entre os canais). */
export async function playerVariables(tx: Tx, p: Row, bonusId: string | null, now: Date, texts: string[] = []): Promise<Record<string, string>> {
  const bonus = bonusId ? await one(tx, sql`select * from bonus_catalog where id = ${bonusId}`) : null;
  const lastDep = p.last_deposit_at
    ? await one(tx, sql`select amount, currency from transactions where player_id = ${p.id} and kind = 'deposit' and status = 'confirmado' order by occurred_at desc limit 1`)
    : null;
  // {jogo_recomendado}: so calcula quando algum texto usa a variavel (afinidade; margem so desempata entre RTP equivalente)
  const jogo = texts.some((t) => t.includes("{jogo_recomendado}")) ? await recommendedGameText(tx, p, now) : "";
  return {
    nome: (p.name ?? "").split(" ")[0] ?? "",
    jogo_recomendado: jogo,
    bonus: bonus?.value ?? "",
    codigo_bonus: bonus?.code ?? "",
    valor_ultimo_deposito: lastDep ? `${Number(lastDep.amount).toFixed(2)} ${lastDep.currency}` : "",
    dias_sem_depositar: p.last_deposit_at ? String(Math.floor((now.getTime() - new Date(p.last_deposit_at).getTime()) / 86_400_000)) : "",
  };
}

export function render(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? vars[k]! : all));
}

/** Menor de idade (conservador): data de nascimento exata se houver; so o ano -> 18 ou menos conta como menor. */
export function isMinor(p: Row, now: Date): boolean {
  if (p.birth_date) {
    const b = new Date(p.birth_date);
    const eighteen = new Date(Date.UTC(b.getUTCFullYear() + 18, b.getUTCMonth(), b.getUTCDate()));
    return now.getTime() < eighteen.getTime();
  }
  if (p.birth_year) return now.getUTCFullYear() - p.birth_year <= 18;
  return false;
}

export function riskLocked(p: Row, now: Date): boolean {
  return (!!p.rg_hold_until && new Date(p.rg_hold_until).getTime() > now.getTime()) || p.rg_level >= 3;
}

/** Idade confirmada pela casa: KYC aprovado ou data de nascimento de adulto. */
export function ageVerified(p: Row, now: Date): boolean {
  if (/^(aprovado|approved|verified|verificado)$/i.test(String(p.kyc_status ?? ""))) return true;
  return !!(p.birth_date || p.birth_year) && !isMinor(p, now);
}

/** Politica de WhatsApp da casa (mesmos campos do comando brand.policy). */
export function waPolicyOf(s: BrandSettingsExt): { dailyCapPerPerson?: number; requireAgeVerified?: boolean; quietStartHour?: number; quietEndHour?: number } {
  return ((s as any).whatsappPolicy ?? {}) as any;
}

/**
 * Mensagens de saida: supressoes sempre ativas (na criacao e de novo no envio) e producao na fila wa-send do gateway.
 * O gateway repete as regras obrigatorias (G-1..G-3); a API manda o que e dela (opt-in, opt-out do Postgres, autoexclusao, risco, idade).
 */
@Injectable()
export class OutboundService {
  private readonly log = new Logger("Outbound");

  constructor(
    private readonly db: DbService,
    private readonly links: LinksService,
    private readonly crypto: CryptoService,
    private readonly bus: WaBusService,
    private readonly costs: CostService,
    private readonly wallet: WalletService,
    private readonly windows: FreeWindowsService,
  ) {}

  /**
   * Custo e janelas antes de enviar: classifica (gratis 72h / franquia / utilidade / marketing), aplica o modo "somente janelas gratis"
   * (espera a janela do jogador), cobra a carteira (modo revenda) e registra o custo esperado. Nunca afrouxa uma supressao.
   */
  private async costGate(tx: Tx, m: Row, p: Row, settings: unknown, now: Date, accountId: string | null, notifies: (() => void)[]):
    Promise<{ action: "go"; m: Row } | { action: "hold" } | { action: "wallet" } | { action: "suppress"; reason: SuppressionReason }> {
    const cs = costSettingsOf(settings);
    const freeOk = (k: string) => k === "free_fep" || k === "free_service";
    const released = !!(await one(tx, sql`select 1 from wa_window_queue where message_id = ${m.id} and status = 'liberada'`));
    let mm = m;
    let d = await this.costs.decide(tx, m, p, cs, now, accountId);
    // Janela aberta pelo jogador: a resposta sai como texto livre de atendimento (gratis dentro da franquia), nao como modelo cobrado.
    if ((cs.freeOnly.enabled || released) && !freeOk(d.decision.klass) && m.category !== "service") {
      const d2 = await this.costs.decide(tx, m, p, cs, now, accountId, { category: "service", isTemplate: false });
      if (d2.decision.klass === "free_service") {
        d = d2;
        mm = { ...m, category: "service", bm_template_id: null, template_id: null };
      }
    }
    if (cs.freeOnly.enabled && !freeOk(d.decision.klass)) {
      if (m.category === "service") return { action: "suppress", reason: "franquia_esgotada" };
      return { action: "hold" };
    }
    const acc = accountId ?? d.loaded.conv?.account_id ?? null;
    let sale = 0;
    const w = await this.wallet.get(tx, m.tenant_id);
    if (w?.enabled) {
      const price = this.wallet.price(w, { free: d.decision.free, category: d.decision.chargeCategory, country: p.country ?? null, metaCostUsd: d.listUsd });
      if (price === null) return { action: "suppress", reason: "preco_indefinido" };
      const r = await this.wallet.debit(tx, w, m, price, { category: d.decision.chargeCategory, country: p.country ?? null, costClass: d.decision.klass, metaCostUsd: d.listUsd }, notifies);
      if (!r.ok) return { action: "wallet" };
      sale = price;
    }
    await this.costs.record(tx, m, p, d, acc, sale, cs, notifies);
    return { action: "go", m: mm };
  }

  /** Verifica as supressoes sempre ativas. Retorna motivo, ou "adiar ate X" para o silencio. */
  async checkSuppression(
    tx: Tx,
    p: Row,
    input: Pick<QueueMessageInput, "tenantId" | "settings" | "sourceType" | "deferrable" | "informational" | "category" | "sourceId" | "campaignId"> & { bonusId?: string | null },
    now: Date,
  ): Promise<{ reason: SuppressionReason | null; deferUntil: Date | null }> {
    const auto = automationOf(input.settings);
    const category: MessageCategory = input.category ?? (input.sourceType === "manual" ? "service" : "marketing");
    const outbound = category !== "service";
    // Autoexclusao, menor e trava de risco bloqueiam TODAS as categorias, inclusive atendimento (G-2).
    if (outbound && auto.paused) return { reason: "casa_pausada", deferUntil: null };
    const responsibleBlock = playerResponsibleBlock(p, now);
    if (responsibleBlock === "self_excluded") return { reason: "autoexcluido", deferUntil: null };
    if (outbound && responsibleBlock && !input.informational) return { reason: "trava_de_risco", deferUntil: null };
    if (isMinor(p, now)) return { reason: "menor_de_idade", deferUntil: null };
    if (riskLocked(p, now) && (category === "service" || !input.informational)) return { reason: "trava_de_risco", deferUntil: null };
    if (category === "marketing" && input.sourceType === "manual" && input.sourceId && Number(p.rg_level) >= 2
      && await one(tx, sql`select 1 from vip_service_work where id = ${input.sourceId} and player_id = ${p.id} and brand_id = ${p.brand_id}`)) {
      return { reason: "trava_de_risco", deferUntil: null };
    }
    // Fase 4 §2.6: risco de dano nivel 2 -> ofertas AUTOMATICAS (regua) pausadas.
    if (input.sourceType === "journey" && Number(p.rg_level) >= 2 && (!input.informational || input.bonusId)) return { reason: "trava_de_risco", deferUntil: null };
    if (input.sourceType === "journey" && p.bonus_hunter && input.bonusId) return { reason: "cacador_bonus", deferUntil: null };
    if (input.sourceType === "journey" && p.ignores_automation_at && !input.informational) return { reason: "vip_contato_humano", deferUntil: null };
    if (!p.phone_hash) return { reason: "sem_celular", deferUntil: null };
    if (outbound) {
      const oo = await one(tx, sql`select opted_out from contact_opt_outs where phone_hash = ${p.phone_hash}`);
      if (p.opted_out_at || oo?.opted_out || p.marketing_consent?.whatsapp === false) return { reason: "opt_out", deferUntil: null };
      if (p.marketing_consent?.whatsapp !== true) return { reason: "sem_opt_in", deferUntil: null };
      const pol = waPolicyOf(input.settings);
      if (category === "marketing" && pol.requireAgeVerified && !ageVerified(p, now)) return { reason: "menor_de_idade", deferUntil: null };
      if (category === "marketing" && p.open_tickets > 0) return { reason: "atendimento_aberto", deferUntil: null };
      const limit = pol.dailyCapPerPerson ?? (await tenantSettings(tx, input.tenantId)).messaging.dailyLimitPerPerson;
      // Limite por pessoa (mesmo celular) somando TODAS as casas do dono; atendimento nao conta.
      const c = await one(tx, sql`
        select count(*)::int as n from outbound_messages
        where phone_hash = ${p.phone_hash} and category <> 'service'
          and status in ('na_fila','despachada','enviada','entregue','lida') and scheduled_for > ${new Date(now.getTime() - 24 * HOUR)}`);
      // O limite soma TODOS os canais: mensagens de e-mail / Web Push / pop-up da mesma pessoa tambem contam.
      const cc = await one(tx, sql`
        select count(*)::int as n from channel_messages
        where player_id = ${p.id} and category <> 'service' and status in ('na_fila','enviada','entregue') and scheduled_for > ${new Date(now.getTime() - 24 * HOUR)}`);
      if ((c?.n ?? 0) + (cc?.n ?? 0) >= limit) return { reason: "limite_diario", deferUntil: null };
      // Motores 2 e 3: ofertas de bonus (reguas/campanhas) passam pelo jogo responsavel, orcamento, supressao por segmento e controle (holdout).
      if (input.bonusId) {
        const up = await decideOffer(tx, p, { tenantId: input.tenantId, brandId: p.brand_id, sourceType: input.sourceType, sourceId: input.sourceId, campaignId: input.campaignId, bonusId: input.bonusId }, now);
        if (up) return { reason: up, deferUntil: null };
      }
      const tz = playerTimezone(p.country, input.settings);
      const until = quietUntil(now, tz, auto.quietHours);
      if (until) return input.deferrable ? { reason: null, deferUntil: until } : { reason: "silencio", deferUntil: null };
    }
    return { reason: null, deferUntil: null };
  }

  /**
   * Cria a mensagem (na fila ou suprimida, com motivo). Registra a oferta de bonus e o link rastreado.
   * O envio de fato e feito pelo despachante (dispatchDue -> fila wa-send).
   */
  async queueMessage(tx: Tx, input: QueueMessageInput): Promise<QueueMessageResult> {
    const now = input.now ?? clockNow();
    const category: MessageCategory = input.category ?? (input.sourceType === "manual" ? "service" : "marketing");
    const p = await one(tx, sql`select * from players where id = ${input.playerId}`);
    if (!p) throw new Error("jogador nao encontrado");
    let sup = await this.checkSuppression(tx, p, { ...input, category }, now);
    if (!sup.reason && input.extraSuppression) sup = { reason: input.extraSuppression, deferUntil: null };
    const locale = pickLocale(input.body, p.language, input.settings.defaultLocale);
    const vars = await playerVariables(tx, p, input.bonusId ?? null, now, Object.values(input.body ?? {}));
    const msgId = (await one(tx, sql`select gen_random_uuid() as id`))!.id as string;
    if (input.linkUrl && !sup.reason) {
      const link = await this.links.create(tx, {
        tenantId: input.tenantId, brandId: input.brandId, target: input.linkUrl, playerId: p.id, messageId: msgId,
        campaignId: input.campaignId ?? null, runId: input.runId ?? null,
      });
      vars.link = link.url;
      vars.link_code = link.code;
    } else if (input.linkUrl) vars.link = "";
    const text = render(input.body[locale] ?? Object.values(input.body)[0] ?? "", vars);
    const status = sup.reason ? "suprimida" : "na_fila";
    const scheduledFor = sup.deferUntil ?? now;
    const tz = playerTimezone(p.country, input.settings);
    const expiresAt = input.expiresInMinutes ? new Date(scheduledFor.getTime() + input.expiresInMinutes * 60_000) : category === "service" ? null : endOfLocalDay(scheduledFor, tz);
    await tx.execute(sql`
      insert into outbound_messages (id, tenant_id, brand_id, player_id, locale, body, variables, source_type, source_id, run_id,
                                     bonus_id, is_offer, status, suppression_reason, scheduled_for, created_at, phone_hash,
                                     category, template_id, sent_by, account_id, conversation_id, campaign_id, expires_at,
                                     body_enc, variables_enc, paced, bm_template_id)
      values (${msgId}, ${input.tenantId}, ${input.brandId}, ${p.id}, ${locale}, null, '{}'::jsonb,
              ${input.sourceType}, ${input.sourceId ?? input.campaignId ?? null}, ${input.runId ?? null}, ${input.bonusId ?? null},
              ${!input.informational && category === "marketing"}, ${status}, ${sup.reason}, ${scheduledFor}, ${now}, ${p.phone_hash},
              ${category}, ${input.templateId ?? null}, ${input.sentBy ?? null}, ${input.accountId ?? null}, ${input.conversationId ?? null},
              ${input.campaignId ?? null}, ${expiresAt}, ${this.crypto.encrypt(text)}, ${this.crypto.encrypt(JSON.stringify(vars))},
              ${input.paced ?? false}, ${input.bmTemplateId ?? null})`);
    if (!sup.reason && input.bonusId && input.sourceType !== "system") {
      await tx.execute(sql`
        insert into bonus_offers (tenant_id, brand_id, bonus_id, player_id, source_type, source_id, message_id, offered_at)
        values (${input.tenantId}, ${input.brandId}, ${input.bonusId}, ${p.id}, ${input.sourceType === "manual" ? "manual" : input.sourceType},
                ${input.sourceId ?? input.campaignId ?? null}, ${msgId}, ${now})`);
      await enqueueFreeRoundsForOffer(tx, { tenantId: input.tenantId, brandId: input.brandId, playerId: p.id, bonusId: input.bonusId, messageId: msgId });
    }
    return { messageId: msgId, status, reason: sup.reason, scheduledFor };
  }

  /** Reconfere no momento do envio (o jogador pode ter se autoexcluido ou pedido para sair enquanto esperava). */
  private async recheck(tx: Tx, p: Row, m: Row, settings: BrandSettingsExt, now: Date): Promise<SuppressionReason | null> {
    const category = m.category as MessageCategory;
    if (category !== "service" && automationOf(settings).paused) return "casa_pausada";
    const responsibleBlock = playerResponsibleBlock(p, now);
    if (responsibleBlock === "self_excluded") return "autoexcluido";
    if (category !== "service" && responsibleBlock && !m.informational) return "trava_de_risco";
    if (isMinor(p, now)) return "menor_de_idade";
    if (riskLocked(p, now) && (category === "service" || m.is_offer)) return "trava_de_risco";
    if (category === "marketing" && m.source_type === "manual" && m.source_id && Number(p.rg_level) >= 2
      && await one(tx, sql`select 1 from vip_service_work where id = ${m.source_id} and player_id = ${p.id} and brand_id = ${p.brand_id}`)) {
      return "trava_de_risco";
    }
    if (m.source_type === "journey" && Number(p.rg_level) >= 2 && (m.is_offer || m.bonus_id)) return "trava_de_risco";
    if (m.source_type === "journey" && p.bonus_hunter && m.bonus_id) return "cacador_bonus";
    if (category !== "service") {
      const oo = await one(tx, sql`select opted_out from contact_opt_outs where phone_hash = ${p.phone_hash}`);
      if (p.opted_out_at || oo?.opted_out || p.marketing_consent?.whatsapp === false) return "opt_out";
      if (p.marketing_consent?.whatsapp !== true) return "sem_opt_in";
      if (category === "marketing") {
        const limit = waPolicyOf(settings).dailyCapPerPerson ?? (await tenantSettings(tx, m.tenant_id)).messaging.dailyLimitPerPerson;
        const since = new Date(now.getTime() - 24 * HOUR);
        const waCount = await one(tx, sql`select count(*)::int as n from outbound_messages where id <> ${m.id} and category <> 'service' and status in ('na_fila','despachada','enviada','entregue','lida') and scheduled_for > ${since} and (player_id = ${p.id} or (phone_hash is not null and phone_hash = ${p.phone_hash}))`);
        const channelCount = await one(tx, sql`select count(*)::int as n from channel_messages where player_id = ${p.id} and category <> 'service' and status in ('na_fila','enviada','entregue') and scheduled_for > ${since}`);
        if ((waCount?.n ?? 0) + (channelCount?.n ?? 0) >= limit) return "limite_diario";
      }
      if (quietUntil(now, playerTimezone(p.country, settings), automationOf(settings).quietHours)) return "silencio";
    }
    return null;
  }

  /** Monta o pedido do contrato (wa-send). */
  async buildSendRequest(tx: Tx, m: Row, p: Row, settings: BrandSettingsExt, now: Date, notBefore?: Date): Promise<SendRequest> {
    const oo = await one(tx, sql`select opted_out, at from contact_opt_outs where phone_hash = ${p.phone_hash}`);
    const optedOutAt: Date | null = oo?.opted_out ? new Date(oo.at) : p.opted_out_at ? new Date(p.opted_out_at) : null;
    let assignedAccountId: string | null = null;
    const conv = await one(tx, sql`select account_id from wa_conversations where brand_id = ${m.brand_id} and phone_hash = ${p.phone_hash}`);
    if (conv?.account_id) assignedAccountId = conv.account_id;
    else if (p.assignee_id) {
      const a = await one(tx, sql`select id from wa_accounts where brand_id = ${m.brand_id} and removed_at is null and enabled and ${p.assignee_id}::uuid = any(agent_ids) limit 1`);
      assignedAccountId = a?.id ?? null;
    }
    const bodyText = messageText(this.crypto, m);
    let message: OutboundMessage = { kind: "text", text: bodyText, previewUrl: false };
    if (m.bm_template_id && m.category !== "service") {
      // Modelo da BM do dono: so sai se estiver APROVADO na Meta. Variaveis vazias viram "-" (a Meta recusa parametro vazio).
      const t = await one(tx, sql`select name, language, status, variables, url_button_var, ai_media_id from wa_bm_templates where id = ${m.bm_template_id}`);
      if (!t || t.status !== "approved") throw new Error(`modelo da BM nao aprovado (${t?.status ?? "inexistente"})`);
      const vars = messageVariables(this.crypto, m);
      const imageAsset = t.ai_media_id
        ? await approvedMediaAsset(tx, m.tenant_id, m.brand_id, t.ai_media_id, "bm")
        : null;
      message = {
        kind: "template", name: t.name, language: t.language,
        bodyParams: (t.variables as string[]).map((k) => ({ type: "text" as const, text: (vars[k] || "-").slice(0, 1024) })),
        buttons: t.url_button_var && vars[t.url_button_var] ? [{ index: 0, subType: "url" as const, param: vars[t.url_button_var]! }] : [],
        ...(imageAsset ? { header: { type: "image" as const, link: publicMediaUrl({ tenantId: m.tenant_id, brandId: m.brand_id, assetId: imageAsset.id, channel: "bm" }) } } : {}),
      };
    } else if (m.template_id && m.category !== "service") {
      const t = await one(tx, sql`select meta, media, ai_media_id from message_templates where id = ${m.template_id}`);
      const meta = t?.meta?.[m.locale ?? ""] as { name?: string; language?: string; params?: string[]; urlButtonVar?: string } | undefined;
      if (meta?.name && meta.language) {
        const vars = messageVariables(this.crypto, m);
        const imageAsset = t?.ai_media_id
          ? await approvedMediaAsset(tx, m.tenant_id, m.brand_id, t.ai_media_id, "whatsapp")
          : null;
        message = {
          kind: "template", name: meta.name, language: meta.language,
          bodyParams: (meta.params ?? []).map((k) => ({ type: "text" as const, text: (vars[k] ?? "").slice(0, 1024) })),
          buttons: meta.urlButtonVar && vars[meta.urlButtonVar] ? [{ index: 0, subType: "url" as const, param: vars[meta.urlButtonVar]! }] : [],
          ...(imageAsset ? { header: { type: "image" as const, link: publicMediaUrl({ tenantId: m.tenant_id, brandId: m.brand_id, assetId: imageAsset.id, channel: "whatsapp" }) } }
            : t?.media?.link ? { header: { type: t.media.type, link: t.media.link } } : {}),
        };
      }
    }
    return {
      requestId: m.id,
      tenantId: m.tenant_id,
      brandId: m.brand_id,
      playerId: p.id,
      category: m.category,
      recipient: {
        phone: this.crypto.decrypt(p.phone_enc),
        timezone: playerTimezone(p.country, settings),
        optInWhatsapp: p.marketing_consent?.whatsapp === true,
        selfExcluded: !!p.self_excluded,
        riskLocked: riskLocked(p, now),
        isMinor: isMinor(p, now),
        ageVerified: ageVerified(p, now),
        optedOutAt: optedOutAt ? optedOutAt.toISOString() : null,
        assignedAccountId,
      },
      message,
      ...(message.kind === "template" ? { fallbackText: bodyText.slice(0, 4096) } : {}),
      ...(m.account_id ? { accountId: m.account_id } : {}),
      ...(m.campaign_id ? { campaignId: m.campaign_id } : {}),
      ...(m.run_id ? { journeyRunId: m.run_id } : {}),
      ...(m.expires_at ? { expiresAt: new Date(m.expires_at).toISOString() } : {}),
      ...(notBefore ? { notBefore: notBefore.toISOString() } : {}),
      createdAt: new Date(m.created_at).toISOString(),
    };
  }

  /**
   * Despacha para o gateway (fila wa-send) as mensagens cujo horario chegou. Reconfere supressoes; expiradas viram "expirada".
   * WA_DISPATCH=0 desliga (mensagens ficam "na_fila").
   */
  async dispatchDue(
    tenantId: string, now: Date = clockNow(), limit = 500,
    /** BM de disparo: despacha SO estas mensagens (ja escolhidas pelo ritmo), cada uma pelo numero e horario indicados. */
    paced?: Map<string, { accountId: string; notBefore: Date }>,
  ): Promise<{ sent: number; suppressed: number; failed: number; expired: number; held: number; walletBlocked: number }> {
    const out = { sent: 0, suppressed: 0, failed: 0, expired: 0, held: 0, walletBlocked: 0 };
    if (process.env.WA_DISPATCH === "0") return out;
    // O despachante geral nunca toca nas mensagens de campanha por BM (paced): elas saem so pelo ritmo da campanha.
    const due = paced
      ? [...paced.keys()].map((id) => ({ id }))
      : await this.db.withTenant(tenantId, (tx) =>
          rows(tx, sql`select id from outbound_messages where status = 'na_fila' and not paced and scheduled_for <= ${now} order by scheduled_for limit ${limit}`));
    for (const d of due) {
      let req: SendRequest | null = null;
      const notifies: (() => void)[] = [];
      try {
        req = await this.db.withTenant(tenantId, async (tx) => {
          const m = await one(tx, sql`select * from outbound_messages where id = ${d.id} and status = 'na_fila' for update skip locked`);
          if (!m) return null;
          if (m.expires_at && new Date(m.expires_at).getTime() <= now.getTime()) {
            await tx.execute(sql`update outbound_messages set status = 'expirada', status_rank = 3, status_at = ${now} where id = ${m.id}`);
            out.expired++;
            return null;
          }
          // Lock the current RG state through suppression and dispatch selection.
          const p = await one(tx, sql`select * from players where id = ${m.player_id} for update`);
          const b = await one(tx, sql`select settings from brands where id = ${m.brand_id}`);
          const sup = p ? await this.recheck(tx, p, m, b!.settings, now) : "sem_celular";
          if (sup || !p?.phone_enc) {
            await tx.execute(sql`update outbound_messages set status = 'suprimida', suppression_reason = ${sup ?? "sem_celular"} where id = ${m.id}`);
            out.suppressed++;
            return null;
          }
          const slot = paced?.get(m.id);
          const gate = await this.costGate(tx, m, p, b!.settings, now, slot?.accountId ?? m.account_id ?? null, notifies);
          if (gate.action === "hold") {
            await this.windows.hold(tx, m, p, costSettingsOf(b!.settings).freeOnly.ttlDays, now);
            out.held++;
            return null;
          }
          if (gate.action === "wallet") {
            out.walletBlocked++;
            return null;
          }
          if (gate.action === "suppress") {
            await tx.execute(sql`update outbound_messages set status = 'suprimida', suppression_reason = ${gate.reason} where id = ${m.id}`);
            out.suppressed++;
            return null;
          }
          const r = await this.buildSendRequest(tx, { ...gate.m, ...(slot ? { account_id: slot.accountId } : {}) }, p, b!.settings, now, slot?.notBefore);
          await tx.execute(sql`
            update outbound_messages set status = 'despachada', status_rank = 1, dispatched_at = ${now}, status_at = ${now},
                   account_id = coalesce(${slot?.accountId ?? null}::uuid, account_id) where id = ${m.id}`);
          return r;
        });
        for (const f of notifies) { try { f(); } catch { /* alerta nao derruba o envio */ } }
        if (!req) continue;
        await this.bus.send(req);
        out.sent++;
      } catch (e) {
        out.failed++;
        this.log.warn(`envio ${d.id} falhou: ${(e as Error).message}`);
        await this.db.withTenant(tenantId, async (tx) => {
          await tx.execute(sql`update outbound_messages set status = 'falhou', status_rank = 3, failed_reason = ${String((e as Error).message).slice(0, 300)} where id = ${d.id}`);
          await this.wallet.refund(tx, tenantId, d.id, "envio falhou antes de sair");
        });
      }
    }
    return out;
  }

  /** Todas as casas (agendador). */
  async dispatchAll(now: Date = clockNow()): Promise<number> {
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let n = 0;
    for (const t of tenants) {
      await this.windows.expire(t.id, now).catch(() => 0);
      // Quem tem janela aberta e mensagem esperando (silencio acabou, franquia voltou): libera uma por pessoa.
      const rel = await this.windows.sweep(t.id, now).catch(() => []);
      if (rel.length) n += (await this.dispatchDue(t.id, now, rel.length, new Map(rel.map((r) => [r.messageId, { accountId: r.accountId, notBefore: now }])))).sent;
      n += (await this.dispatchDue(t.id, now)).sent;
    }
    return n;
  }
}
