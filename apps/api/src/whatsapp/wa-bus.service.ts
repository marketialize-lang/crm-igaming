import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { WA_QUEUES, controlCommandSchema, sendRequestSchema, type ControlCommand, type GatewayEvent, type SendRequest } from "@crm/shared";
import { config } from "../config.js";

/**
 * Transporte API <-> gateway de WhatsApp (docs/CONTRATO-WHATSAPP.md §2): filas BullMQ no mesmo Redis, prefixo padrao "bull".
 *  - wa-send    (produz)  SendRequest   jobId = requestId (idempotente)
 *  - wa-control (produz)  ControlCommand
 *  - wa-events  (consome) GatewayEvent  (deduplicado por eventId em quem trata)
 * Com QUEUE_INLINE=1 (testes) fica em memoria: `sent`/`controls` guardam o que sairia e os eventos sao injetados direto.
 */
@Injectable()
export class WaBusService implements OnModuleDestroy {
  private readonly log = new Logger("WaBus");
  private connection: Redis | null = null;
  private sendQ: Queue | null = null;
  private controlQ: Queue | null = null;
  private worker: Worker | null = null;
  /** Memoria (testes / sem Redis). */
  readonly sent: SendRequest[] = [];
  readonly controls: ControlCommand[] = [];

  get inMemory(): boolean {
    return config.inlineQueue;
  }

  private conn(): Redis {
    this.connection ??= new Redis(config.redisUrl, { maxRetriesPerRequest: null });
    return this.connection;
  }

  async send(req: SendRequest): Promise<void> {
    const r = sendRequestSchema.parse(req);
    if (this.inMemory) {
      if (!this.sent.some((x) => x.requestId === r.requestId)) this.sent.push(r);
      return;
    }
    this.sendQ ??= new Queue(WA_QUEUES.send, { connection: this.conn() });
    await this.sendQ.add("send", r, { jobId: r.requestId.replace(/:/g, "-"), attempts: 5, backoff: { type: "exponential", delay: 2000 }, removeOnComplete: 5000, removeOnFail: 5000 });
  }

  async control(cmd: ControlCommand): Promise<void> {
    const c = controlCommandSchema.parse(cmd);
    if (this.inMemory) {
      this.controls.push(c);
      return;
    }
    this.controlQ ??= new Queue(WA_QUEUES.control, { connection: this.conn() });
    await this.controlQ.add(c.type, c, { attempts: 5, backoff: { type: "exponential", delay: 2000 }, removeOnComplete: 2000, removeOnFail: 2000 });
  }

  /** Consumidor de wa-events (so em processos com workers). */
  consume(handler: (ev: GatewayEvent) => Promise<void>): void {
    if (this.inMemory || !config.runWorkers || this.worker) return;
    this.worker = new Worker(WA_QUEUES.events, (job: Job) => handler(job.data as GatewayEvent), {
      connection: this.conn().duplicate(),
      concurrency: Number(process.env.WA_EVENTS_CONCURRENCY ?? 8),
    });
    this.worker.on("failed", (job, err) => this.log.warn(`evento do gateway ${job?.id} falhou: ${err.message}`));
  }

  async onModuleDestroy() {
    await Promise.allSettled([this.worker?.close(), this.sendQ?.close(), this.controlQ?.close()]);
    await this.connection?.quit().catch(() => undefined);
  }
}
