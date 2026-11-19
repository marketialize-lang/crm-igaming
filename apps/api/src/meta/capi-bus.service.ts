import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { config } from "../config.js";
import { CAPI_QUEUES, capiSendRequestSchema, controlCommandSchema, type CapiControlCommand, type CapiLogEvent, type CapiSendRequest, type CapiSendRequestInput } from "./capi-contract.js";

/** BullMQ nao aceita ":" no jobId (docs/CONTRATO-META-CAPI.md §2). */
export const safeJobId = (id: string) => id.replace(/:/g, "-");

/**
 * Transporte API <-> servico meta-capi (mesmo Redis, prefixo "bull"):
 *  - capi-send    (produz)  CapiSendRequest   jobId = requestId (o mesmo evento enfileirado 2x vira 1 job)
 *  - capi-control (produz)  CapiControlCommand
 *  - capi-events  (consome) CapiLogEvent      (upsert em meta_capi_log)
 * Com QUEUE_INLINE=1 (testes) fica em memoria.
 */
@Injectable()
export class CapiBusService implements OnModuleDestroy {
  private readonly log = new Logger("CapiBus");
  private connection: Redis | null = null;
  private sendQ: Queue | null = null;
  private controlQ: Queue | null = null;
  private worker: Worker | null = null;
  readonly sent: CapiSendRequest[] = [];
  readonly controls: CapiControlCommand[] = [];

  get inMemory(): boolean {
    return config.inlineQueue;
  }

  private conn(): Redis {
    this.connection ??= new Redis(config.redisUrl, { maxRetriesPerRequest: null });
    return this.connection;
  }

  async send(req: CapiSendRequestInput): Promise<CapiSendRequest> {
    const r = capiSendRequestSchema.parse(req);
    if (this.inMemory) {
      if (!this.sent.some((x) => x.requestId === r.requestId)) this.sent.push(r);
      return r;
    }
    this.sendQ ??= new Queue(CAPI_QUEUES.send, { connection: this.conn() });
    await this.sendQ.add("send", r, { jobId: safeJobId(r.requestId), removeOnComplete: 10_000, removeOnFail: 10_000 });
    return r;
  }

  async control(cmd: CapiControlCommand): Promise<void> {
    const c = controlCommandSchema.parse(cmd);
    if (this.inMemory) {
      this.controls.push(c);
      return;
    }
    this.controlQ ??= new Queue(CAPI_QUEUES.control, { connection: this.conn() });
    await this.controlQ.add(c.type, c, { attempts: 5, backoff: { type: "exponential", delay: 2000 }, removeOnComplete: 2000, removeOnFail: 2000 });
  }

  consume(handler: (ev: CapiLogEvent) => Promise<void>): void {
    if (this.inMemory || !config.runWorkers || this.worker) return;
    this.worker = new Worker(CAPI_QUEUES.events, (job: Job) => handler(job.data as CapiLogEvent), {
      connection: this.conn().duplicate(),
      concurrency: Number(process.env.CAPI_EVENTS_CONCURRENCY ?? 8),
    });
    this.worker.on("failed", (job, err) => this.log.warn(`log do Pixel ${job?.id} falhou: ${err.message}`));
  }

  async onModuleDestroy() {
    await Promise.allSettled([this.worker?.close(), this.sendQ?.close(), this.controlQ?.close()]);
    await this.connection?.quit().catch(() => undefined);
  }
}
