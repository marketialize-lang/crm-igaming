import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { now as clockNow, nowMs, toRealDelay, isAccelerated } from "../common/clock.js";
import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { sql } from "drizzle-orm";
import { ModuleRef } from "@nestjs/core";
import { config } from "../config.js";
import { DbService, rows } from "../db/db.service.js";
import type { ProcessorService, ProcessOutcome } from "../engine/processor.service.js";
import type { PlayersService } from "../players/players.service.js";

const EVENTS_Q = "crm-events";
const TEMP_Q = "crm-temperature";

/**
 * Filas BullMQ:
 *  - crm-events: processa cada evento bruto (ordem de occurred_at no enfileiramento; lock por jogador no banco).
 *  - crm-temperature: reavaliacao agendada (job atrasado no momento exato em que a temperatura muda) + varredura a cada 5 min.
 * Com QUEUE_INLINE=1 (testes) tudo roda na hora, sem Redis.
 */
@Injectable()
export class QueueService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger("Queue");
  private connection: Redis | null = null;
  private eventsQ: Queue | null = null;
  private tempQ: Queue | null = null;
  private workers: Worker[] = [];
  private processor!: ProcessorService;
  private players!: PlayersService;

  constructor(private readonly moduleRef: ModuleRef, private readonly db: DbService) {}

  async onModuleInit() {
    // Resolucao tardia para evitar dependencia circular (processor -> queue -> processor).
    const { ProcessorService } = await import("../engine/processor.service.js");
    const { PlayersService } = await import("../players/players.service.js");
    this.processor = this.moduleRef.get(ProcessorService, { strict: false });
    this.players = this.moduleRef.get(PlayersService, { strict: false });
    const { JourneysService } = await import("../automation/journeys.service.js");
    const { TeamsService } = await import("../automation/teams.service.js");
    this.journeysSvc = this.moduleRef.get(JourneysService, { strict: false });
    this.teamsSvc = this.moduleRef.get(TeamsService, { strict: false });
    if (config.inlineQueue) return;

    this.connection = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
    this.eventsQ = new Queue(EVENTS_Q, { connection: this.connection });
    this.tempQ = new Queue(TEMP_Q, { connection: this.connection });
    if (!config.runWorkers) return;

    this.workers.push(
      new Worker(EVENTS_Q, (job: Job) =>
        job.name === "batch" ? this.handleBatch(job.data.tenantId, job.data.rawIds) : this.handleEvent(job.data.tenantId, job.data.rawId), {
        connection: this.connection.duplicate(),
        concurrency: Number(process.env.EVENT_WORKER_CONCURRENCY ?? 8),
      }),
      new Worker(
        TEMP_Q,
        async (job: Job) => {
          if (job.name === "sweep") return this.sweep();
          if (job.name === "wa-dispatch") return this.dispatchMessages();
          if (job.name === "automation") return this.runAutomation();
          if (job.name === "profit-recalc") return this.runProfitRecalc(job.data.tenantId, job.data.brandId, job.data.from, job.data.to);
          if (job.name === "brand-reeval") return this.reevaluateBrandNow(job.data.tenantId, job.data.brandId);
          return this.reevaluate(job.data.tenantId, job.data.playerId);
        },
        { connection: this.connection.duplicate(), concurrency: 4 },
      ),
    );
    for (const w of this.workers) {
      w.on("failed", (job, err) => {
        this.log.warn(`job ${job?.name}/${job?.id} falhou (tentativa ${job?.attemptsMade}): ${err.message}`);
        if (job?.name === "event" && job.attemptsMade >= (job.opts.attempts ?? 1)) {
          this.processor.markFailed(job.data.tenantId, job.data.rawId).catch(() => undefined);
        }
        if (job?.name === "batch" && job.attemptsMade >= (job.opts.attempts ?? 1)) {
          for (const id of job.data.rawIds as string[]) this.processor.markFailed(job.data.tenantId, id).catch(() => undefined);
        }
      });
    }
    // Demonstracao acelerada: varre a cada 1 min real (o tempo simulado anda rapido).
    await this.tempQ.upsertJobScheduler("sweep-5min", { every: isAccelerated() ? 60_000 : 5 * 60_000 }, { name: "sweep" });
    // Despacho das mensagens na fila (regua, campanha, adiadas pelo silencio) para o gateway (wa-send).
    await this.tempQ.upsertJobScheduler("automation-1min", { every: isAccelerated() ? 10_000 : 60_000 }, { name: "automation" });
    await this.tempQ.upsertJobScheduler("wa-dispatch", { every: Number(process.env.WA_DISPATCH_EVERY_MS ?? 30_000) }, { name: "wa-dispatch" });
  }

  async onModuleDestroy() {
    await Promise.allSettled(this.workers.map((w) => w.close()));
    await Promise.allSettled([this.eventsQ?.close(), this.tempQ?.close()]);
    await this.connection?.quit().catch(() => undefined);
  }

  /**
   * Enfileira eventos ja gravados (em ordem de occurred_at). Com o jogador informado, agrupa por jogador:
   * 1 job = todos os eventos do lote daquele jogador, numa transacao e com 1 recalculo (QA D4: vazao).
   * Jogadores diferentes sao processados em paralelo (concorrencia do worker); o lock por jogador continua no banco.
   */
  async enqueueEvents(tenantId: string, items: string[] | { id: string; player: string }[]) {
    const groups = new Map<string, string[]>();
    for (const it of items) {
      const key = typeof it === "string" ? `__${it}` : it.player;
      const id = typeof it === "string" ? it : it.id;
      const g = groups.get(key);
      if (g) g.push(id);
      else groups.set(key, [id]);
    }
    if (config.inlineQueue || !this.eventsQ) {
      for (const ids of groups.values()) await this.handleBatch(tenantId, ids).catch(() => undefined);
      return;
    }
    await this.eventsQ.addBulk(
      [...groups.values()].map((ids) =>
        ids.length === 1
          ? { name: "event", data: { tenantId, rawId: ids[0] }, opts: { jobId: `ev-${ids[0]}`, attempts: 5, backoff: { type: "exponential", delay: 2000 }, removeOnComplete: 1000, removeOnFail: 5000 } }
          : { name: "batch", data: { tenantId, rawIds: ids }, opts: { jobId: `evb-${ids[0]}-${ids.length}`, attempts: 5, backoff: { type: "exponential", delay: 2000 }, removeOnComplete: 1000, removeOnFail: 5000 } },
      ),
    );
  }

  /** Lote de eventos do MESMO jogador. Se o lote falhar, cai para um a um (um evento ruim nao trava os outros). */
  async handleBatch(tenantId: string, rawIds: string[]): Promise<void> {
    if (rawIds.length === 1) {
      await this.handleEvent(tenantId, rawIds[0]!).catch(async (e) => {
        if (config.inlineQueue) await this.processor.markFailed(tenantId, rawIds[0]!).catch(() => undefined);
        else throw e;
      });
      return;
    }
    let out: ProcessOutcome | null = null;
    try {
      out = await this.processor.processBatch(tenantId, rawIds);
    } catch {
      for (const id of rawIds) {
        await this.handleEvent(tenantId, id).catch(() => this.processor.markFailed(tenantId, id).catch(() => undefined));
      }
      return;
    }
    if (out && !out.skipped) await this.afterProcess(out);
  }

  async scheduleEval(tenantId: string, playerId: string, at: Date | null) {
    if (!at || config.inlineQueue || !this.tempQ) return;
    // `at` esta no relogio do motor; o atraso do job e em tempo real (difere so no modo demonstracao).
    const delay = toRealDelay(at.getTime() - nowMs());
    await this.tempQ.add(
      "reeval",
      { tenantId, playerId },
      { jobId: `t-${playerId}-${at.getTime()}`, delay, removeOnComplete: true, removeOnFail: 1000 },
    );
  }

  async handleEvent(tenantId: string, rawId: string): Promise<ProcessOutcome | null> {
    const out = await this.processor.processRaw(tenantId, rawId);
    if (out && !out.skipped) await this.afterProcess(out);
    return out;
  }

  async afterProcess(out: ProcessOutcome) {
    if (!out.playerId) return;
    const { RealtimeService } = await import("../realtime/realtime.service.js");
    const realtime = this.moduleRef.get(RealtimeService, { strict: false });
    for (const event of out.events ?? []) {
      if (event.confirmedDeposit) realtime.emitRaw(out.tenantId, out.brandId, {
        type: "deposit.confirmed", brandId: out.brandId,
        occurredAt: event.confirmedDeposit.occurredAt, amountBase: event.confirmedDeposit.amountBase,
      });
    }
    await this.players.publishPlayer(out.tenantId, out.playerId, out.created, out.recompute, {
      eventType: out.eventType,
      // so "Depositou" quando houve deposito CONFIRMADO neste processamento (iniciado/falhou nao conta); o total vem do card ja gravado.
      depositConfirmed: (out.events ?? []).some((e) => e.type === "deposito"),
    });
    if (out.recompute?.nextEvalAt) await this.scheduleEval(out.tenantId, out.playerId, out.recompute.nextEvalAt);
    // Equipes (roleta no cadastro, passagem no 1o deposito) e reguas: falha aqui nunca desfaz o evento ja processado.
    const firstDeposit = !!out.recompute && out.recompute.depositCountBefore === 0 && out.recompute.depositCount >= 1;
    const created = out.created && (out.events ?? []).some((e) => e.type === "cadastro");
    await this.teams().autoAssign(out.tenantId, out.playerId, { created, firstDeposit }).catch((e) => this.log.warn(`equipes: ${e.message}`));
    await this.journeys().onProcessed(out).catch((e) => this.log.warn(`reguas: ${e.message}`));
    // Pixel da Meta: cadastro e depositos frescos -> capi-send (falha aqui nunca desfaz o evento).
    const { PixelService } = await import("../meta/pixel.service.js");
    await this.moduleRef.get(PixelService, { strict: false }).onProcessed(out).catch((e: Error) => this.log.warn(`pixel: ${e.message}`));
    // Fase 4: risco de dano, baleia precoce, cacador de bonus, baleia esfriando e fila do dia em tempo real.
    const { MoneyService } = await import("../money/money.service.js");
    await this.moduleRef.get(MoneyService, { strict: false }).onProcessed(out).catch((e: Error) => this.log.warn(`camada de dinheiro: ${e.message}`));
  }

  async reevaluate(tenantId: string, playerId: string) {
    const r = await this.players.reevaluate(tenantId, playerId);
    if (r?.nextEvalAt) await this.scheduleEval(tenantId, playerId, r.nextEvalAt);
    await this.journeys().onReevaluated(tenantId, playerId, r).catch((e) => this.log.warn(`reguas: ${e.message}`));
    const { MoneyService } = await import("../money/money.service.js");
    await this.moduleRef.get(MoneyService, { strict: false }).onReevaluated(tenantId, playerId, r).catch((e: Error) => this.log.warn(`camada de dinheiro: ${e.message}`));
    return r;
  }

  private journeysSvc: import("../automation/journeys.service.js").JourneysService | null = null;
  private teamsSvc: import("../automation/teams.service.js").TeamsService | null = null;
  private journeys() {
    return this.journeysSvc!;
  }
  private teams() {
    return this.teamsSvc!;
  }

  /** Reguas: execucoes cujo "esperar" venceu + campanhas agendadas. */
  async runAutomation(): Promise<void> {
    await this.journeys().runDueAll();
    const { CampaignsService } = await import("../automation/campaigns.service.js");
    await this.moduleRef.get(CampaignsService, { strict: false }).runScheduled();
    // BM de disparo: proximo lote de cada campanha em envio (ritmo por capacidade e teto por segundo).
    const { BmCampaignsService } = await import("../automation/bm-campaigns.service.js");
    await this.moduleRef.get(BmCampaignsService, { strict: false }).tickAll().catch((e: Error) => this.log.warn(`ritmo das campanhas de BM: ${e.message}`));
    // Comissao de influenciadores: fechamento automatico no dia D+N (no maximo 1x/hora por processo).
    const { CommissionService } = await import("../influencers/commission.service.js");
    await this.moduleRef.get(CommissionService, { strict: false }).autoCloseDue().catch((e: Error) => this.log.warn(`fechamento de comissao: ${e.message}`));
    // Fase 4: alertas (pagamentos, saques, bonus), fila do dia das 08:00 e 日报 (no maximo 1x/min cada).
    const { MoneyService } = await import("../money/money.service.js");
    await this.moduleRef.get(MoneyService, { strict: false }).runChecks().catch((e: Error) => this.log.warn(`alertas da camada de dinheiro: ${e.message}`));
    const { ReportsService } = await import("../money/reports.service.js");
    await this.moduleRef.get(ReportsService, { strict: false }).generateDue().catch((e: Error) => this.log.warn(`日报: ${e.message}`));
    // Chefe no bolso: 日报 no horario do usuario e alertas para Telegram/WhatsApp (no maximo 1x/min).
    const { PocketService } = await import("../pocket/pocket.service.js");
    await this.moduleRef.get(PocketService, { strict: false }).tick().catch((e: Error) => this.log.warn(`chefe no bolso: ${e.message}`));
    // Radar de saque: saldo projetado cruzando o piso do canal dentro de N horas (no maximo 1x/5 min; so avisa, nunca mexe em saque).
    const { LiquidityService } = await import("../liquidity/liquidity.service.js");
    await this.moduleRef.get(LiquidityService, { strict: false }).runChecks().catch((e: Error) => this.log.warn(`radar de saque: ${e.message}`));
    // Motor 1 (lucro real): D-1 de cada casa, 1x/dia por casa (idempotente).
    const { ProfitService } = await import("../profit/profit.service.js");
    await this.moduleRef.get(ProfitService, { strict: false }).runDaily().catch((e: Error) => this.log.warn(`lucro real: ${e.message}`));
    // Financeiro: recorrencias e lancamentos automaticos (jogo, folha, influenciadores, 提成, mensagens); idempotente, no maximo 1x/10 min.
    const { FinanceAutoService } = await import("../finance/finance-auto.service.js");
    await this.moduleRef.get(FinanceAutoService, { strict: false }).runDaily().catch((e: Error) => this.log.warn(`financeiro: ${e.message}`));
    // Motores 2 e 3: prova de lucro / piloto automatico (1x/dia, depois do ledger) e entrega das acoes de saida assinadas (rodadas gratis).
    const { UpliftService } = await import("../uplift/uplift.service.js");
    await this.moduleRef.get(UpliftService, { strict: false }).runDaily().catch((e: Error) => this.log.warn(`prova de lucro: ${e.message}`));
    const { ProfitReportsService } = await import("../profit/profit-reports.service.js");
    await this.moduleRef.get(ProfitReportsService, { strict: false }).runDue().catch((e: Error) => this.log.warn(`relatórios de lucro: ${e.message}`));
    const { OutboundActionsService } = await import("../uplift/actions.service.js");
    await this.moduleRef.get(OutboundActionsService, { strict: false }).dispatchAll().catch((e: Error) => this.log.warn(`acoes de saida: ${e.message}`));
  }

  private async runProfitRecalc(tenantId: string, brandId: string | null, from: string, to: string) {
    const { ProfitService } = await import("../profit/profit.service.js");
    return this.moduleRef.get(ProfitService, { strict: false }).recalc(tenantId, brandId, from, to);
  }

  /** Recalculo do ledger de lucro real sob demanda: no worker (fila) ou inline (testes/sem Redis). Idempotente por intervalo. */
  async enqueueProfitRecalc(tenantId: string, brandId: string | null, from: string, to: string): Promise<{ mode: "inline" | "queued"; from: string; to: string; results?: unknown }> {
    if (config.inlineQueue || !this.tempQ) return { mode: "inline", from, to, results: await this.runProfitRecalc(tenantId, brandId, from, to) };
    await this.tempQ.add("profit-recalc", { tenantId, brandId, from, to }, { jobId: `pr-${tenantId}-${brandId ?? "all"}-${from}-${to}-${Date.now()}`, removeOnComplete: true, removeOnFail: 50 });
    return { mode: "queued", from, to };
  }

  /** Regras da casa mudaram: reavalia todos os jogadores dela agora (job imediato; inline nos testes). */
  async reevaluateBrand(tenantId: string, brandId: string): Promise<void> {
    if (config.inlineQueue || !this.tempQ) {
      await this.reevaluateBrandNow(tenantId, brandId);
      return;
    }
    await this.tempQ.add("brand-reeval", { tenantId, brandId }, { jobId: `br-${brandId}-${Date.now()}`, removeOnComplete: true, removeOnFail: 100 });
  }

  async reevaluateBrandNow(tenantId: string, brandId: string, batch = 500): Promise<number> {
    let n = 0;
    for (;;) {
      const due = await this.db.withTenant(tenantId, (tx) =>
        rows(tx, sql`select id from players where brand_id = ${brandId} and not locked and deposit_count > 0
                     and next_eval_at <= ${clockNow()} order by id limit ${batch}`),
      );
      if (!due.length) break;
      for (const p of due) {
        await this.reevaluate(tenantId, p.id).catch((e) => this.log.warn(`reavaliacao ${p.id}: ${e.message}`));
        n++;
      }
      if (due.length < batch || n > 5_000_000) break;
    }
    return n;
  }

  /** Varredura de seguranca: reavalia quem ja passou do horario (ex.: Redis reiniciou e perdeu jobs atrasados). */
  async sweep(limitPerTenant = 2000): Promise<number> {
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let n = 0;
    for (const t of tenants) {
      const due = await this.db.withTenant(t.id, (tx) =>
        rows(tx, sql`select id from players where next_eval_at <= ${clockNow()} order by next_eval_at limit ${limitPerTenant}`),
      );
      for (const p of due) {
        await this.reevaluate(t.id, p.id).catch((e) => this.log.warn(`reavaliacao ${p.id}: ${e.message}`));
        n++;
      }
    }
    if (n) this.log.log(`varredura: ${n} jogador(es) reavaliado(s)`);
    // Teste gratis hospedado: exclusao automatica dos testes vencidos apos a carencia (LGPD/GDPR).
    if (config.deploymentMode === "hosted_trial") {
      const purged = await this.db.rawRows<{ purge_expired_trials: string }>(sql`select * from purge_expired_trials()`);
      if (purged.length) this.log.log(`teste gratis: ${purged.length} tenant(s) vencido(s) apagado(s)`);
    }
    return n;
  }

  async dispatchMessages(): Promise<number> {
    const { OutboundService } = await import("../automation/outbound.service.js");
    const n = await this.moduleRef.get(OutboundService, { strict: false }).dispatchAll();
    // Canais gratuitos (e-mail, Web Push): mesmo ciclo do despacho do WhatsApp.
    const { ChannelsService } = await import("../channels/channels.service.js");
    const free = await this.moduleRef.get(ChannelsService, { strict: false }).dispatchAll().catch((e: Error) => {
      this.log.warn(`canais gratuitos: ${e.message}`);
      return 0;
    });
    return n + free;
  }

  async ping(): Promise<boolean> {
    if (!this.connection) return config.inlineQueue;
    return (await this.connection.ping().catch(() => "")) === "PONG";
  }
}
