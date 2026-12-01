import { Body, Controller, Get, HttpCode, Injectable, Logger, Param, Post, Put, Query, Req } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser, Temperature } from "@crm/shared";
import { Dec } from "@crm/commission";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService, type BrandSettingsExt } from "../brands/brands.service.js";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { badRequest, iso, notFound, parseBody } from "../common/http.js";
import { now as clockNow } from "../common/clock.js";
import { OutboundService } from "./outbound.service.js";
import { ChannelsService } from "../channels/channels.service.js";
import { TeamsService } from "./teams.service.js";
import { journeyDefinitionSchema, type Condition, type JourneyDefinition, type Step, type TriggerType } from "./journey-def.js";
import { CostService, costSettingsOf } from "../whatsapp/cost.service.js";
import { clipToFreeWindow } from "@crm/shared";
import { JOURNEY_LIBRARY } from "./journey-library.js";
import { tenantSettings } from "../common/tenant-settings.js";
import type { ProcessOutcome } from "../engine/processor.service.js";
import type { RecomputeResult } from "../engine/stats.service.js";

const UUID = /^[0-9a-f-]{36}$/i;
const DAY = 86_400_000;

const createSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  libraryKey: z.string().max(60).optional(),
  definition: z.unknown().optional(),
  /** Bonus usado nas mensagens da regua pronta que mostram {bonus}. */
  bonusId: z.string().uuid().optional(),
  linkUrl: z.string().url().max(2000).optional(),
}).refine((b) => !!b.libraryKey !== !!b.definition, "informe libraryKey OU definition");
const versionSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), definition: z.unknown(), activate: z.boolean().optional() });
const activateSchema = z.object({ version: z.number().int().min(1).optional() });

interface Trigger {
  type: TriggerType;
  dedupeKey: string;
  context: Record<string, unknown>;
  to?: Temperature;
}

function parseDefinition(d: unknown): JourneyDefinition {
  const r = journeyDefinitionSchema.safeParse(d);
  if (!r.success) throw badRequest("regua invalida", r.error.flatten());
  return r.data;
}

const journeyView = (r: Row) => ({
  id: r.id, brandId: r.brand_id, name: r.name, libraryKey: r.library_key, status: r.status, activeVersion: r.active_version,
  triggerType: r.trigger_type, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
});

/**
 * Motor de reguas (jornadas) com versoes. Entradas so por eventos FRESCOS (ate 2h; historico/atrasado nunca dispara),
 * mudanca de temperatura e ritmo atrasado. Cada execucao fica presa a versao em que entrou.
 * Supressoes (autoexclusao, opt-out, trava de risco, menor, limite diario, silencio no fuso do jogador, casa pausada) sao
 * aplicadas na criacao da mensagem e de novo no envio (OutboundService) — nao sao configuraveis na regua.
 */
@Injectable()
export class JourneysService {
  private readonly log = new Logger("Journeys");

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly brands: BrandsService,
    private readonly outbound: OutboundService,
    private readonly costs: CostService,
    private readonly teams: TeamsService,
    private readonly channels: ChannelsService,
  ) {}

  // ------------------------------------------------------------------ cadastro e versoes

  library() {
    return JOURNEY_LIBRARY.map((l) => ({ key: l.key, name: l.name, description: l.description, definition: l.definition }));
  }

  list(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const r = await rows(tx, sql`
        select j.*, (select count(*)::int from journey_runs r where r.journey_id = j.id and r.status in ('ativa','aguardando')) as running
        from journeys j where j.brand_id = ${brandId} and j.status <> 'arquivada' order by j.created_at`);
      return r.map((x) => ({ ...journeyView(x), running: x.running }));
    });
  }

  async get(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const j = await this.load(tx, user, id);
      const versions = await rows(tx, sql`select version, definition, created_by, created_at from journey_versions where journey_id = ${id} order by version desc`);
      return { ...journeyView(j), versions: versions.map((v) => ({ version: v.version, definition: v.definition, createdBy: v.created_by, createdAt: iso(v.created_at) })), stats: await this.statsTx(tx, id) };
    });
  }

  /** Prévia sem PII dos eventos frescos (janela que pode iniciar uma régua) e dos bloqueios atuais. */
  preview(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const j = await this.load(tx, user, id);
      const v = j.active_version ? await one(tx, sql`select definition from journey_versions where journey_id = ${id} and version = ${j.active_version}`)
        : await one(tx, sql`select definition from journey_versions where journey_id = ${id} order by version desc limit 1`);
      const def = v?.definition as JourneyDefinition | undefined;
      const step = def?.steps.find((s) => s.type === "mensagem");
      const msgChannels = step?.type === "mensagem" ? (step.channels ?? ["whatsapp"]).filter((ch) => !(step.freeOnly && ["whatsapp", "sms"].includes(ch))) : ["whatsapp"];
      const selected = msgChannels.length ? msgChannels : ["whatsapp"];
      const channel = selected.join(" → ");
      const rawType = j.trigger_type === "primeiro_deposito" ? "deposito" : j.trigger_type as string;
      const triggerGuard = j.trigger_type === "primeiro_deposito" ? sql`and p.deposit_count = 1` : sql``;
      const candidateSource = j.trigger_type === "ritmo_atrasado"
        ? sql`select p.* from players p where p.brand_id = ${j.brand_id} and p.deposit_count >= 2 and p.avg_interval_days is not null and p.last_deposit_at <= now() - make_interval(secs => p.avg_interval_days::float8 * 1.5 * 86400)`
        : j.trigger_type === "temperatura"
          ? sql`select distinct p.* from events_raw e join players p on p.brand_id = e.brand_id and p.external_id = e.player_ext_id
               where e.brand_id = ${j.brand_id} and e.type in ('cadastro','deposito','saque_pago') and e.status = 'processed' and e.fresh
                 and e.historical = false and e.occurred_at >= now() - interval '2 hours'
                 and p.temperature = any(${sql.param((def?.trigger.type === "temperatura" ? def.trigger.to : []) ?? [])}::text[])`
          : sql`select distinct p.* from events_raw e join players p on p.brand_id = e.brand_id and p.external_id = e.player_ext_id
               where e.brand_id = ${j.brand_id} and e.type = ${rawType} and e.status = 'processed' and e.fresh
                 and e.historical = false and e.occurred_at >= now() - interval '2 hours' ${triggerGuard}`;
      const contactFor = (ch: string) => ch === "email" ? sql`p.email_enc is not null`
        : ch === "webpush" ? sql`exists (select 1 from push_subscriptions ps where ps.player_id = p.id)`
        : ch === "popup" ? sql`exists (select 1 from player_site_presence sp where sp.player_id = p.id and sp.last_seen_at > now() - interval '30 days')`
        : ch === "sms" ? sql`p.phone_enc is not null` : sql`p.phone_hash is not null`;
      const availableFor = (ch: string) => {
        const contact = contactFor(ch);
        const optout = sql`not exists (select 1 from channel_opt_outs co where co.player_id = p.id and co.channel = ${ch})`;
        const consent = ch === "whatsapp" ? sql`p.marketing_consent->>'whatsapp' = 'true' and p.opted_out_at is null and not exists (select 1 from contact_opt_outs co where co.phone_hash = p.phone_hash and co.opted_out)`
          : ch === "email" ? sql`p.marketing_consent->>'email' = 'true'`
          : ch === "sms" ? sql`p.marketing_consent->>'sms' = 'true' and not exists (select 1 from sms_blocklist sb where sb.brand_id = p.brand_id and sb.phone_hash = p.phone_hash)`
          : sql`true`;
        return sql`(${contact} and ${optout} and ${consent})`;
      };
      const hasContact = sql`(${sql.join(selected.map(contactFor), sql` or `)})`;
      const hasConsent = sql`(${sql.join(selected.map(availableFor), sql` or `)})`;
      const brand = await one(tx, sql`select settings from brands where id = ${j.brand_id}`);
      const brandCap = (brand?.settings as any)?.whatsappPolicy?.dailyCapPerPerson as number | undefined;
      const dailyLimit = brandCap ?? (await tenantSettings(tx, user.tenantId)).messaging.dailyLimitPerPerson;
      const result = await one(tx, sql`
        with candidates as (
          select distinct on (p.id) p.id, p.self_excluded, p.rg_level, p.rg_hold_until, p.phone_hash,
                 case
                   when p.self_excluded then 'autoexcluido'
                   when coalesce(p.rg_hold_until > now(), false) or coalesce(p.rg_level, 0) >= 2 then 'trava_de_risco'
                   when not ${hasContact} then 'canal_sem_contato'
                   when not ${hasConsent} then 'sem_consentimento'
                   when (select count(*) from outbound_messages om where om.category <> 'service' and om.status in ('na_fila','despachada','enviada','entregue','lida') and om.scheduled_for > now() - interval '24 hours' and (om.player_id = p.id or (p.phone_hash is not null and om.phone_hash = p.phone_hash)))
                      + (select count(*) from channel_messages cm where cm.player_id = p.id and cm.category <> 'service' and cm.status in ('na_fila','enviada','entregue') and cm.scheduled_for > now() - interval '24 hours') >= ${dailyLimit} then 'limite_de_frequencia'
                   else 'elegivel'
                 end as reason
          from (${candidateSource}) p
          order by p.id
        )
        select count(*)::int as candidates,
               count(*) filter (where reason = 'elegivel')::int as eligible,
               count(*) filter (where reason = 'autoexcluido')::int as self_excluded,
               count(*) filter (where reason = 'trava_de_risco')::int as risk_locked,
               count(*) filter (where reason = 'canal_sem_contato')::int as no_contact,
               count(*) filter (where reason = 'sem_consentimento')::int as no_consent,
               count(*) filter (where reason = 'limite_de_frequencia')::int as frequency_capped
        from candidates`);
      return {
        journeyId: id, trigger: j.trigger_type, channel, lookbackHours: 2,
        candidates: result!.candidates, eligible: result!.eligible,
        blocked: { sem_consentimento: result!.no_consent, autoexcluido: result!.self_excluded, trava_de_risco: result!.risk_locked, canal_sem_contato: result!.no_contact, limite_de_frequencia: result!.frequency_capped },
      };
    });
  }

  private async load(tx: Tx, user: SessionUser, id: string): Promise<Row> {
    if (!UUID.test(id)) throw notFound("regua");
    const j = await one(tx, sql`select * from journeys where id = ${id}`);
    if (!j) throw notFound("regua");
    await this.brands.getBrand(tx, j.brand_id, user);
    return j;
  }

  async create(user: SessionUser, brandId: string, b: z.infer<typeof createSchema>) {
    let def: JourneyDefinition;
    let name = b.name;
    if (b.libraryKey) {
      const item = JOURNEY_LIBRARY.find((l) => l.key === b.libraryKey);
      if (!item) throw badRequest("regua pronta desconhecida");
      def = structuredClone(item.definition);
      for (const s of def.steps) {
        if (s.type !== "mensagem") continue;
        const usesBonus = Object.values(s.body).some((t) => /\{(bonus|codigo_bonus)\}/.test(t));
        if (b.bonusId && usesBonus) s.bonusId = b.bonusId;
        if (b.linkUrl) s.linkUrl = b.linkUrl;
      }
      def = parseDefinition(def);
      name ??= item.name["pt-BR"];
    } else def = parseDefinition(b.definition);
    if (!name) throw badRequest("informe o nome");
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      await this.assertBonuses(tx, brandId, def);
      const j = await one(tx, sql`
        insert into journeys (tenant_id, brand_id, name, library_key, status, trigger_type, created_by)
        values (${user.tenantId}, ${brandId}, ${name}, ${b.libraryKey ?? null}, 'rascunho', ${def.trigger.type}, ${user.id}) returning *`);
      await tx.execute(sql`
        insert into journey_versions (tenant_id, journey_id, version, definition, created_by)
        values (${user.tenantId}, ${j!.id}, 1, ${JSON.stringify(def)}::jsonb, ${user.id})`);
      await this.audit.log(tx, user.tenantId, user, "journey.create", { type: "journey", id: j!.id }, { brandId, libraryKey: b.libraryKey ?? null });
      return { ...journeyView(j!), version: 1 };
    });
  }

  private async assertBonuses(tx: Tx, brandId: string, def: JourneyDefinition) {
    for (const s of def.steps) {
      if (s.type === "mensagem" && s.emailTemplateId) await this.channels.assertTemplate(tx, brandId, s.emailTemplateId);
      if (s.type === "mensagem" && s.bonusId) {
        const bo = await one(tx, sql`select 1 from bonus_catalog where id = ${s.bonusId} and brand_id = ${brandId} and active`);
        if (!bo) throw badRequest("bonus invalido ou inativo para esta casa");
      }
    }
  }

  /** Nova versao (execucoes em andamento continuam na versao em que entraram). */
  async saveVersion(user: SessionUser, id: string, b: z.infer<typeof versionSchema>) {
    const def = parseDefinition(b.definition);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const j = await this.load(tx, user, id);
      if (def.trigger.type !== j.trigger_type) throw badRequest("o gatilho nao muda entre versoes; crie outra regua");
      await this.assertBonuses(tx, j.brand_id, def);
      const v = ((await one(tx, sql`select max(version)::int as v from journey_versions where journey_id = ${id}`))?.v ?? 0) + 1;
      await tx.execute(sql`
        insert into journey_versions (tenant_id, journey_id, version, definition, created_by)
        values (${user.tenantId}, ${id}, ${v}, ${JSON.stringify(def)}::jsonb, ${user.id})`);
      const r = await one(tx, sql`
        update journeys set name = ${b.name ?? j.name}, updated_at = now(),
               active_version = case when ${!!b.activate} then ${v} else active_version end,
               status = case when ${!!b.activate} then 'ativa' else status end
        where id = ${id} returning *`);
      await this.audit.log(tx, user.tenantId, user, "journey.version", { type: "journey", id }, { version: v, activate: !!b.activate });
      return { ...journeyView(r!), version: v };
    });
  }

  async setStatus(user: SessionUser, id: string, status: "ativa" | "pausada" | "arquivada", version?: number) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const j = await this.load(tx, user, id);
      let v = j.active_version as number | null;
      if (status === "ativa") {
        v = version ?? (await one(tx, sql`select max(version)::int as v from journey_versions where journey_id = ${id}`))?.v ?? null;
        const ok = v ? await one(tx, sql`select 1 from journey_versions where journey_id = ${id} and version = ${v}`) : null;
        if (!ok) throw badRequest("versao inexistente");
      }
      const r = await one(tx, sql`update journeys set status = ${status}, active_version = ${v}, updated_at = now() where id = ${id} returning *`);
      if (status === "arquivada") {
        await tx.execute(sql`update journey_runs set status = 'saiu', exit_reason = 'regua_arquivada', updated_at = now() where journey_id = ${id} and status in ('ativa','aguardando')`);
      }
      await this.audit.log(tx, user.tenantId, user, `journey.${status === "ativa" ? "activate" : status === "pausada" ? "pause" : "archive"}`, { type: "journey", id }, { version: v });
      return journeyView(r!);
    });
  }

  runs(user: SessionUser, id: string, status?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.load(tx, user, id);
      const r = await rows(tx, sql`
        select r.*, p.name as player_name from journey_runs r join players p on p.id = r.player_id
        where r.journey_id = ${id} ${status ? sql`and r.status = ${status}` : sql``} order by r.started_at desc limit 200`);
      return r.map((x) => ({
        id: x.id, playerId: x.player_id, playerName: x.player_name, version: x.version, status: x.status, stepIndex: x.step_index,
        nextAt: iso(x.next_at), startedAt: iso(x.started_at), exitReason: x.exit_reason ?? null,
      }));
    });
  }

  private async statsTx(tx: Tx, id: string) {
    const s = await one(tx, sql`
      select count(*)::int as entered,
             count(*) filter (where status in ('ativa','aguardando'))::int as running,
             count(*) filter (where status = 'concluida')::int as completed,
             count(*) filter (where status = 'saiu')::int as exited
      from journey_runs where journey_id = ${id}`);
    const msgs = await rows(tx, sql`
      select m.status, m.suppression_reason, count(*)::int as n from outbound_messages m
      join journey_runs r on r.id = m.run_id where r.journey_id = ${id} group by 1, 2`);
    const dep = await one(tx, sql`
      select count(distinct r.player_id)::int as depositors, coalesce(sum(t.amount_base), 0)::text as total
      from journey_runs r join transactions t on t.player_id = r.player_id and t.kind = 'deposit' and t.status = 'confirmado'
        and t.occurred_at > r.started_at and t.occurred_at <= r.started_at + interval '7 days'
      where r.journey_id = ${id}`);
    const suppressed: Record<string, number> = {};
    const byStatus: Record<string, number> = {};
    for (const m of msgs) {
      byStatus[m.status] = (byStatus[m.status] ?? 0) + m.n;
      if (m.status === "suprimida" && m.suppression_reason) suppressed[m.suppression_reason] = (suppressed[m.suppression_reason] ?? 0) + m.n;
    }
    return { ...s, messages: byStatus, suppressed, depositors7d: dep?.depositors ?? 0, depositedBase7d: Number(dep?.total ?? 0).toFixed(2) };
  }

  // ------------------------------------------------------------------ gatilhos

  /** Depois do processamento de eventos (fila). So eventos frescos disparam reguas. */
  async onProcessed(out: ProcessOutcome): Promise<void> {
    if (!out.playerId) return;
    const triggers: Trigger[] = [];
    const evs = out.events ?? [];
    for (const e of evs) {
      if (!e.fresh) continue;
      const since = e.occurredAt.toISOString();
      if (e.type === "cadastro") triggers.push({ type: "cadastro", dedupeKey: "cadastro", context: { since } });
      if (e.type === "deposito") triggers.push({ type: "deposito", dedupeKey: `dep:${e.transactionId}`, context: { since, transactionId: e.transactionId } });
      if (e.type === "deposito_iniciado") triggers.push({ type: "deposito_iniciado", dedupeKey: `pend:${e.transactionId}`, context: { since, transactionId: e.transactionId } });
      if (e.type === "saque_pago") triggers.push({ type: "saque_pago", dedupeKey: `saque:${e.transactionId}`, context: { since, transactionId: e.transactionId } });
    }
    const rc = out.recompute;
    const anyFresh = evs.some((e) => e.fresh);
    if (anyFresh && rc && rc.depositCountBefore === 0 && rc.depositCount >= 1) {
      const dep = evs.filter((e) => e.fresh && e.type === "deposito").at(-1);
      triggers.push({ type: "primeiro_deposito", dedupeKey: "ftd", context: { since: dep?.occurredAt.toISOString() ?? clockNow().toISOString() } });
    }
    if (anyFresh && rc?.changed) triggers.push(this.tempTrigger(rc));
    await this.fire(out.tenantId, out.playerId, triggers);
  }

  /** Reavaliacao no tempo (o card esfriou sozinho) e ritmo atrasado. */
  async onReevaluated(tenantId: string, playerId: string, rc: RecomputeResult | null): Promise<void> {
    if (!rc) return;
    const triggers: Trigger[] = [];
    if (rc.changed) triggers.push(this.tempTrigger(rc));
    const p = await this.db.withTenant(tenantId, (tx) => one(tx, sql`select deposit_count, avg_interval_days, last_deposit_at from players where id = ${playerId}`));
    if (p && p.deposit_count >= 2 && p.avg_interval_days && p.last_deposit_at) {
      const avg = Number(p.avg_interval_days);
      const since = (clockNow().getTime() - new Date(p.last_deposit_at).getTime()) / DAY;
      // Atrasado no proprio ritmo: passou 1,5x do intervalo medio (no minimo 1 dia). Uma vez por intervalo sem deposito.
      if (since >= Math.max(1, avg * 1.5)) {
        triggers.push({ type: "ritmo_atrasado", dedupeKey: `ritmo:${new Date(p.last_deposit_at).toISOString()}`, context: { since: new Date(p.last_deposit_at).toISOString(), avgIntervalDays: avg } });
      }
    }
    await this.fire(tenantId, playerId, triggers);
  }

  private tempTrigger(rc: RecomputeResult): Trigger {
    const at = clockNow().toISOString();
    return { type: "temperatura", to: rc.to, dedupeKey: `temp:${rc.to}:${at.slice(0, 16)}`, context: { since: at, from: rc.from, to: rc.to } };
  }

  private async fire(tenantId: string, playerId: string, triggers: Trigger[]) {
    if (!triggers.length) return;
    const started: string[] = [];
    await this.db.withTenant(tenantId, async (tx) => {
      const p = await one(tx, sql`select brand_id, self_excluded from players where id = ${playerId}`);
      if (!p || p.self_excluded) return;
      const js = await rows(tx, sql`
        select j.id, j.active_version, j.trigger_type, v.definition from journeys j
        join journey_versions v on v.journey_id = j.id and v.version = j.active_version
        where j.brand_id = ${p.brand_id} and j.status = 'ativa' and j.trigger_type = any(${sql.param([...new Set(triggers.map((t) => t.type))])}::text[])`);
      const now = clockNow();
      for (const j of js) {
        const def = j.definition as JourneyDefinition;
        for (const t of triggers.filter((x) => x.type === j.trigger_type)) {
          if (t.type === "temperatura" && !(def.trigger.to ?? []).includes(t.to!)) continue;
          // Uma execucao por vez por jogador na mesma regua.
          const busy = await one(tx, sql`select 1 from journey_runs where journey_id = ${j.id} and player_id = ${playerId} and status in ('ativa','aguardando')`);
          if (busy) continue;
          const r = await one(tx, sql`
            insert into journey_runs (tenant_id, brand_id, journey_id, version, player_id, dedupe_key, status, step_index, next_at, context, started_at, updated_at)
            values (${tenantId}, ${p.brand_id}, ${j.id}, ${j.active_version}, ${playerId}, ${t.dedupeKey}, 'ativa', 0, ${now}, ${JSON.stringify(t.context)}::jsonb, ${now}, ${now})
            on conflict (journey_id, player_id, dedupe_key) do nothing returning id`);
          if (r) started.push(r.id);
        }
      }
    });
    for (const id of started) await this.advance(tenantId, id).catch((e) => this.log.warn(`regua ${id}: ${e.message}`));
  }

  // ------------------------------------------------------------------ execucao

  /** Executa os passos da execucao ate um "esperar", o fim ou a saida por condicao. */
  async advance(tenantId: string, runId: string, now: Date = clockNow()): Promise<void> {
    await this.db.withTenant(tenantId, async (tx) => {
      const run = await one(tx, sql`select * from journey_runs where id = ${runId} and status in ('ativa','aguardando') for update skip locked`);
      if (!run) return;
      const j = await one(tx, sql`select status from journeys where id = ${run.journey_id}`);
      if (j?.status === "pausada") return;
      if (j?.status !== "ativa") return this.finish(tx, run.id, "saiu", "regua_inativa", now);
      const v = await one(tx, sql`select definition from journey_versions where journey_id = ${run.journey_id} and version = ${run.version}`);
      const def = v!.definition as JourneyDefinition;
      const p = await one(tx, sql`select * from players where id = ${run.player_id}`);
      if (!p) return this.finish(tx, run.id, "saiu", "jogador_removido", now);
      if (p.self_excluded) return this.finish(tx, run.id, "saiu", "autoexcluido", now);
      const brand = await one(tx, sql`select settings from brands where id = ${run.brand_id}`);
      const settings = brand!.settings as BrandSettingsExt;
      let i = run.step_index as number;
      for (let guard = 0; guard < 40; guard++) {
        const step = def.steps[i] as Step | undefined;
        if (!step) return this.finish(tx, run.id, "concluida", null, now, i);
        if (step.type === "esperar") {
          let at = new Date(now.getTime() + step.minutes * 60_000);
          // "Priorizar janelas gratis" (boas-vindas / 1o deposito): a oferta cai antes da janela de 72h fechar.
          if (def.smart?.prioritizeFreeWindows && (def.trigger.type === "cadastro" || def.trigger.type === "primeiro_deposito") && p.phone_hash) {
            const l = await this.costs.load(tx, { brandId: run.brand_id, phoneHash: p.phone_hash, category: "marketing", isTemplate: true, now, accountId: null, cs: costSettingsOf(settings) });
            at = clipToFreeWindow(at, l.ctx);
          }
          await tx.execute(sql`update journey_runs set status = 'aguardando', step_index = ${i + 1}, next_at = ${at}, updated_at = ${now} where id = ${run.id}`);
          return;
        }
        if (step.type === "condicao") {
          if (!(await this.check(tx, step.check, run, p, now))) return this.finish(tx, run.id, "saiu", `condicao:${step.check.type}`, now, i);
        } else if (step.type === "mensagem") {
          const pending = def.trigger.type === "deposito_iniciado";
          // "So marketing com retorno esperado": oferta paga a quem nao compensa e suprimida (informativas e utilidade nunca).
          const gate = def.smart?.onlyExpectedReturn?.enabled && !pending && !step.informational && p.phone_hash
            ? await this.costs.returnGate(tx, { brandId: run.brand_id, tenantId, p, smart: def.smart, settings, now, category: "marketing" })
            : null;
          const common = {
            tenantId, brandId: run.brand_id, settings, playerId: p.id, body: step.body, bonusId: step.bonusId ?? null, linkUrl: step.linkUrl ?? null,
            sourceType: "journey" as const, sourceId: run.journey_id, runId: run.id,
            category: (pending || step.informational ? "utility" : "marketing") as "utility" | "marketing", informational: !!step.informational,
            // Deposito pendente: vale 30 min e nao e adiado pelo silencio (passou, perdeu o sentido).
            deferrable: !pending, expiresInMinutes: pending ? 30 : undefined, now,
          };
          const extra = gate?.block ? { extraSuppression: "sem_retorno_esperado" as const } : {};
          // Multicanal: primeiro canal disponivel da lista (ex.: Web Push -> E-mail -> WhatsApp BM pago); sem lista, so WhatsApp como antes.
          const queued = step.channels?.length
            ? await this.channels.queueMulti(tx, { ...common, channels: step.channels, freeOnly: step.freeOnly, subject: step.subject, emailTemplateId: step.emailTemplateId ?? null, wa: { ...extra, templateId: step.templateId ?? null } })
            : await this.outbound.queueMessage(tx, { ...extra, ...common, templateId: step.templateId ?? null });
          if (gate?.block && queued.reason === "sem_retorno_esperado") await this.costs.recordSkipped(tx, { tenantId, brandId: run.brand_id, campaignId: null, messageId: queued.messageId, country: p.country ?? null, gate });
        } else if (step.type === "tarefa") {
          await tx.execute(sql`
            insert into player_tasks (tenant_id, brand_id, player_id, title, due_at, assignee_id, source_type, source_id, created_at)
            values (${tenantId}, ${run.brand_id}, ${p.id}, ${step.title}, ${step.dueMinutes !== undefined ? new Date(now.getTime() + step.dueMinutes * 60_000) : null},
                    ${p.assignee_id ?? null}, 'regua', ${run.journey_id}, ${now})`);
        } else if (step.type === "atribuir") {
          if (step.mode === "usuario" && step.userId) {
            const u = await one(tx, sql`select id from users where id = ${step.userId} and active`);
            if (u) await this.teams.assign(tx, tenantId, p, { userId: u.id, teamId: null, queue: step.queue ?? null }, "regua");
          } else await this.teams.roulette(tx, tenantId, p.id, step.queue ?? (p.deposit_count > 0 ? "manutencao" : "conversao"), "regua");
        } else if (step.type === "tag") {
          await tx.execute(sql`
            update players set tags = array(select distinct t from unnest(tags || ${sql.param(step.add ?? [])}::text[]) t
                                            where not (t = any(${sql.param(step.remove ?? [])}::text[]))) where id = ${p.id}`);
        }
        i++;
        await tx.execute(sql`update journey_runs set step_index = ${i}, status = 'ativa', updated_at = ${now} where id = ${run.id}`);
      }
    });
  }

  private async finish(tx: Tx, runId: string, status: "concluida" | "saiu", reason: string | null, now: Date, step?: number) {
    await tx.execute(sql`
      update journey_runs set status = ${status}, exit_reason = ${reason}, next_at = null, updated_at = ${now},
             step_index = coalesce(${step ?? null}::int, step_index) where id = ${runId}`);
  }

  private async check(tx: Tx, c: Condition, run: Row, p: Row, now: Date): Promise<boolean> {
    const since = run.context?.since ? new Date(run.context.since) : new Date(run.started_at);
    switch (c.type) {
      case "sem_deposito_desde_entrada": {
        const d = await one(tx, sql`select 1 from transactions where player_id = ${p.id} and kind = 'deposit' and status = 'confirmado' and occurred_at >= ${since} limit 1`);
        return !d;
      }
      case "deposito_pendente": {
        const t = await one(tx, sql`select status from transactions where player_id = ${p.id} and kind = 'deposit' and transaction_id = ${String(run.context?.transactionId ?? "")}`);
        return t?.status === "iniciado";
      }
      case "temperatura_em":
        return c.values.includes(p.temperature);
      case "depositos_no_maximo":
        return p.deposit_count <= c.n;
      case "lucro_real_30d": {
        // Soma do ledger dos ultimos 30 dias (dias fechados ate hoje); sem ledger = 0.
        const r = await one(tx, sql`
          select coalesce(sum(net_profit), 0)::text as net from player_profit_daily
          where player_id = ${p.id} and date > (${now}::date - 30) and date <= ${now}::date`);
        const v = Dec.of(r?.net ?? "0");
        return (c.min === undefined || v.gte(c.min)) && (c.max === undefined || v.lte(c.max));
      }
      case "sem_contato_ha_horas": {
        const x = await one(tx, sql`select 1 from contact_log where player_id = ${p.id} and direction = 'saida' and at > ${new Date(now.getTime() - c.hours * 3_600_000)} limit 1`);
        return !x;
      }
    }
  }

  /** Execucoes cujo "esperar" terminou. */
  async runDue(tenantId: string, now: Date = clockNow(), limit = 1000): Promise<number> {
    const due = await this.db.withTenant(tenantId, (tx) =>
      rows(tx, sql`select r.id from journey_runs r join journeys j on j.id = r.journey_id and j.status = 'ativa'
                   where r.status in ('ativa','aguardando') and r.next_at <= ${now} order by r.next_at limit ${limit}`));
    for (const r of due) await this.advance(tenantId, r.id, now).catch((e) => this.log.warn(`regua ${r.id}: ${e.message}`));
    return due.length;
  }

  async runDueAll(now: Date = clockNow()): Promise<number> {
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let n = 0;
    for (const t of tenants) n += await this.runDue(t.id, now);
    return n;
  }
}

@Controller()
export class JourneysController {
  constructor(private readonly j: JourneysService) {}

  @Get("journeys/library")
  @RequirePermission("players.read")
  library() {
    return this.j.library();
  }

  @Get("brands/:brandId/journeys")
  @RequirePermission("players.read")
  list(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) {
    return this.j.list(u, brandId);
  }

  @Post("brands/:brandId/journeys")
  @RequirePermission("settings.manage")
  create(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.j.create(u, brandId, parseBody(createSchema, body));
  }

  @Get("journeys/:id")
  @RequirePermission("players.read")
  get(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.j.get(u, id);
  }

  @Post("journeys/:id/preview")
  @HttpCode(200)
  @RequirePermission("players.read")
  preview(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.j.preview(u, id);
  }

  @Put("journeys/:id")
  @RequirePermission("settings.manage")
  save(@CurrentUser() u: SessionUser, @Param("id") id: string, @Body() body: unknown) {
    return this.j.saveVersion(u, id, parseBody(versionSchema, body));
  }

  @Post("journeys/:id/activate")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  activate(@CurrentUser() u: SessionUser, @Param("id") id: string, @Body() body: unknown) {
    return this.j.setStatus(u, id, "ativa", parseBody(activateSchema, body ?? {}).version);
  }

  @Post("journeys/:id/pause")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  pause(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.j.setStatus(u, id, "pausada");
  }

  @Post("journeys/:id/archive")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  archive(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.j.setStatus(u, id, "arquivada");
  }

  @Get("journeys/:id/runs")
  @RequirePermission("players.read")
  runs(@Req() req: AuthedRequest, @Param("id") id: string, @Query("status") status?: string) {
    return this.j.runs(req.user, id, status && /^[a-z]+$/.test(status) ? status : undefined);
  }
}
