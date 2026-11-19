import { Injectable, Logger } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { automationOf, type BrandSettingsExt } from "../brands/brands.service.js";
import { tenantSettings } from "../common/tenant-settings.js";
import { now as clockNow } from "../common/clock.js";
import { LinksService } from "../links/links.service.js";

const HOUR = 3_600_000;

export type SourceType = "journey" | "campaign" | "manual" | "system";

/** Motivos de supressao (sempre ativos; ordem de verificacao). */
export const SUPPRESSION_REASONS = [
  "casa_pausada",
  "autoexcluido",
  "menor_de_idade",
  "opt_out",
  "trava_de_risco",
  "atendimento_aberto",
  "sem_celular",
  "limite_diario",
  "silencio",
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
  sourceType: SourceType;
  sourceId?: string | null;
  runId?: string | null;
  campaignId?: string | null;
  /** Fora do horario: true = agenda para o fim do silencio; false = suprime (ex.: deposito pendente). */
  deferrable: boolean;
  /** Mensagem informativa (ex.: "saque pago") nao e oferta: a trava de risco nao a bloqueia. */
  informational?: boolean;
  now?: Date;
}

export interface QueueMessageResult {
  messageId: string;
  status: "na_fila" | "suprimida";
  reason: SuppressionReason | null;
  scheduledFor: Date;
}

/** Interface do gateway de WhatsApp (implementacao real quando docs/CONTRATO-WHATSAPP.md existir). */
export interface GatewayClient {
  isConfigured(): boolean;
  send(msg: { id: string; tenantId: string; brandId: string; phone: string; body: string; locale: string | null }): Promise<{ externalId: string; accountId?: string | null }>;
}

/** Sem gateway configurado: as mensagens ficam "na_fila" ate o gateway existir. */
export class NoGateway implements GatewayClient {
  isConfigured() {
    return false;
  }
  async send(): Promise<never> {
    throw new Error("gateway de WhatsApp nao configurado");
  }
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

function pickLocale(body: Record<string, string>, playerLang: string | null, fallback: string): string {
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

export function render(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? vars[k]! : all));
}

@Injectable()
export class OutboundService {
  private readonly log = new Logger("Outbound");
  private gateway: GatewayClient = new NoGateway();

  constructor(private readonly db: DbService, private readonly links: LinksService) {}

  /** Troca o cliente do gateway (implementacao real na integracao com o gateway; testes usam um falso). */
  setGateway(g: GatewayClient) {
    this.gateway = g;
  }

  /** Verifica as supressoes sempre ativas. Retorna motivo, ou "adiar ate X" para o silencio. */
  async checkSuppression(
    tx: Tx,
    p: Row,
    input: Pick<QueueMessageInput, "tenantId" | "settings" | "sourceType" | "deferrable" | "informational">,
    now: Date,
  ): Promise<{ reason: SuppressionReason | null; deferUntil: Date | null }> {
    const auto = automationOf(input.settings);
    const marketing = input.sourceType !== "manual";
    if (marketing && auto.paused) return { reason: "casa_pausada", deferUntil: null };
    if (p.self_excluded) return { reason: "autoexcluido", deferUntil: null };
    if (isMinor(p, now)) return { reason: "menor_de_idade", deferUntil: null };
    if (p.opted_out_at || p.marketing_consent?.whatsapp === false) return { reason: "opt_out", deferUntil: null };
    const holdActive = (p.rg_hold_until && p.rg_hold_until.getTime() > now.getTime()) || p.rg_level >= 3;
    if (marketing && holdActive && !input.informational) return { reason: "trava_de_risco", deferUntil: null };
    if (marketing && p.open_tickets > 0) return { reason: "atendimento_aberto", deferUntil: null };
    if (!p.phone_hash) return { reason: "sem_celular", deferUntil: null };
    if (marketing) {
      const limit = (await tenantSettings(tx, input.tenantId)).messaging.dailyLimitPerPerson;
      const c = await one(tx, sql`
        select count(*)::int as n from outbound_messages
        where phone_hash = ${p.phone_hash} and source_type <> 'manual'
          and status in ('na_fila','enviada','entregue','lida') and created_at > ${new Date(now.getTime() - 24 * HOUR)}`);
      if ((c?.n ?? 0) >= limit) return { reason: "limite_diario", deferUntil: null };
      const until = quietUntil(now, input.settings.timezone, auto.quietHours);
      if (until) return input.deferrable ? { reason: null, deferUntil: until } : { reason: "silencio", deferUntil: null };
    }
    return { reason: null, deferUntil: null };
  }

  /**
   * Cria a mensagem (na fila ou suprimida, com motivo). Registra a oferta de bonus e o link rastreado.
   * O envio de fato e feito pelo despachante (dispatchDue) quando o gateway estiver configurado.
   */
  async queueMessage(tx: Tx, input: QueueMessageInput): Promise<QueueMessageResult> {
    const now = input.now ?? clockNow();
    const p = await one(tx, sql`select * from players where id = ${input.playerId}`);
    if (!p) throw new Error("jogador nao encontrado");
    const sup = await this.checkSuppression(tx, p, input, now);
    const locale = pickLocale(input.body, p.language, input.settings.defaultLocale);
    const bonus = input.bonusId ? await one(tx, sql`select * from bonus_catalog where id = ${input.bonusId}`) : null;
    const lastDep = p.last_deposit_at
      ? await one(tx, sql`select amount, currency from transactions where player_id = ${p.id} and kind = 'deposit' and status = 'confirmado' order by occurred_at desc limit 1`)
      : null;
    const vars: Record<string, string> = {
      nome: (p.name ?? "").split(" ")[0] ?? "",
      bonus: bonus?.value ?? "",
      codigo_bonus: bonus?.code ?? "",
      valor_ultimo_deposito: lastDep ? `${Number(lastDep.amount).toFixed(2)} ${lastDep.currency}` : "",
      dias_sem_depositar: p.last_deposit_at ? String(Math.floor((now.getTime() - p.last_deposit_at.getTime()) / 86_400_000)) : "",
    };
    const msgId = (await one(tx, sql`select gen_random_uuid() as id`))!.id as string;
    let link: { id: string; url: string } | null = null;
    if (input.linkUrl && !sup.reason) {
      link = await this.links.create(tx, {
        tenantId: input.tenantId, brandId: input.brandId, target: input.linkUrl, playerId: p.id, messageId: msgId,
        campaignId: input.campaignId ?? null, runId: input.runId ?? null,
      });
      vars.link = link.url;
    } else if (input.linkUrl) vars.link = "";
    const text = render(input.body[locale] ?? Object.values(input.body)[0] ?? "", vars);
    const status = sup.reason ? "suprimida" : "na_fila";
    const scheduledFor = sup.deferUntil ?? now;
    await tx.execute(sql`
      insert into outbound_messages (id, tenant_id, brand_id, player_id, locale, body, variables, source_type, source_id, run_id,
                                     bonus_id, is_offer, status, suppression_reason, scheduled_for, created_at, phone_hash)
      values (${msgId}, ${input.tenantId}, ${input.brandId}, ${p.id}, ${locale}, ${text}, ${JSON.stringify(vars)}::jsonb,
              ${input.sourceType}, ${input.sourceId ?? input.campaignId ?? null}, ${input.runId ?? null}, ${input.bonusId ?? null},
              ${!input.informational}, ${status}, ${sup.reason}, ${scheduledFor}, ${now}, ${p.phone_hash})`);
    if (!sup.reason && input.bonusId && input.sourceType !== "system") {
      await tx.execute(sql`
        insert into bonus_offers (tenant_id, brand_id, bonus_id, player_id, source_type, source_id, message_id, offered_at)
        values (${input.tenantId}, ${input.brandId}, ${input.bonusId}, ${p.id}, ${input.sourceType === "manual" ? "manual" : input.sourceType},
                ${input.sourceId ?? input.campaignId ?? null}, ${msgId}, ${now})`);
    }
    return { messageId: msgId, status, reason: sup.reason, scheduledFor };
  }

  /**
   * Despacha mensagens na fila cujo horario chegou (casas nao pausadas). Sem gateway: nao faz nada.
   * Reconfere supressoes no momento do envio (o jogador pode ter se autoexcluido enquanto esperava).
   */
  async dispatchDue(tenantId: string, now: Date = clockNow(), limit = 200): Promise<{ sent: number; suppressed: number; failed: number }> {
    const out = { sent: 0, suppressed: 0, failed: 0 };
    if (!this.gateway.isConfigured()) return out;
    const due = await this.db.withTenant(tenantId, (tx) =>
      rows(tx, sql`
        select m.id from outbound_messages m join brands b on b.id = m.brand_id
        where m.status = 'na_fila' and m.scheduled_for <= ${now}
          and coalesce((b.settings->'automation'->>'paused')::boolean, false) = false
        order by m.scheduled_for limit ${limit}`),
    );
    for (const d of due) {
      try {
        const r = await this.db.withTenant(tenantId, async (tx) => {
          const m = await one(tx, sql`select * from outbound_messages where id = ${d.id} and status = 'na_fila' for update skip locked`);
          if (!m) return "skip";
          const p = await one(tx, sql`select * from players where id = ${m.player_id}`);
          const b = await one(tx, sql`select settings from brands where id = ${m.brand_id}`);
          const sup = await this.recheck(tx, p!, m, b!.settings, now);
          if (sup) {
            await tx.execute(sql`update outbound_messages set status = 'suprimida', suppression_reason = ${sup} where id = ${m.id}`);
            return "suppressed";
          }
          if (!p!.phone_enc) return "skip";
          return { m, p };
        });
        if (r === "skip") continue;
        if (r === "suppressed") {
          out.suppressed++;
          continue;
        }
        const { CryptoService } = await import("../common/crypto.service.js");
        const phone = new CryptoService().decrypt(r.p!.phone_enc);
        const res = await this.gateway.send({ id: r.m.id, tenantId, brandId: r.m.brand_id, phone, body: r.m.body, locale: r.m.locale });
        await this.db.withTenant(tenantId, (tx) =>
          tx.execute(sql`update outbound_messages set status = 'enviada', sent_at = ${clockNow()}, external_id = ${res.externalId},
                         account_id = ${res.accountId ?? null} where id = ${r.m.id}`),
        );
        out.sent++;
      } catch (e) {
        out.failed++;
        this.log.warn(`envio ${d.id} falhou: ${(e as Error).message}`);
        await this.db.withTenant(tenantId, (tx) =>
          tx.execute(sql`update outbound_messages set status = 'falhou', failed_reason = ${String((e as Error).message).slice(0, 300)} where id = ${d.id}`),
        );
      }
    }
    return out;
  }

  private async recheck(tx: Tx, p: Row, m: Row, settings: BrandSettingsExt, now: Date): Promise<SuppressionReason | null> {
    if (p.self_excluded) return "autoexcluido";
    if (isMinor(p, now)) return "menor_de_idade";
    if (p.opted_out_at || p.marketing_consent?.whatsapp === false) return "opt_out";
    const holdActive = (p.rg_hold_until && p.rg_hold_until.getTime() > now.getTime()) || p.rg_level >= 3;
    if (m.source_type !== "manual" && m.is_offer && holdActive) return "trava_de_risco";
    if (m.source_type !== "manual" && quietUntil(now, settings.timezone, automationOf(settings).quietHours)) return "silencio";
    return null;
  }

  /** Atualizacao de status vinda do gateway (entregue, lida, falhou). */
  async applyStatus(tenantId: string, messageId: string, status: "entregue" | "lida" | "falhou", at: Date, reason?: string) {
    await this.db.withTenant(tenantId, (tx) =>
      tx.execute(sql`
        update outbound_messages set
          status = case when status = 'lida' then status when ${status} = 'entregue' and status = 'lida' then status else ${status} end,
          delivered_at = case when ${status} in ('entregue','lida') then coalesce(delivered_at, ${at}) else delivered_at end,
          read_at = case when ${status} = 'lida' then coalesce(read_at, ${at}) else read_at end,
          failed_reason = case when ${status} = 'falhou' then ${reason ?? null} else failed_reason end
        where id = ${messageId}`),
    );
  }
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
