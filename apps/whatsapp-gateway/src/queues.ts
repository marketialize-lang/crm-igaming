/**
 * Ligacao do nucleo com as filas BullMQ (mesmo Redis e mesmo prefixo "bull" da API).
 *
 *   wa-send       API -> gateway   pedidos de envio (jobId = requestId)
 *   wa-control    API -> gateway   comandos (contas, politicas, pausa, opt-out vindo de outro canal)
 *   wa-events     gateway -> API   eventos (status, mensagens recebidas, opt-out, saude)
 *   wa-provider-in (interna)       webhooks da Meta e eventos de plugins ja verificados, processados fora do HTTP
 *
 * Adiamento (horario de silencio) e novas tentativas viram um NOVO job atrasado com o mesmo pedido.
 */
import { Queue, Worker, type ConnectionOptions, type Job } from "bullmq";
import { QUEUES, type GatewayEvent } from "./contract.js";
import type { Gateway } from "./gateway.js";
import type { ProviderEvent } from "./providers/types.js";

export const INTERNAL_QUEUES = { providerIn: "wa-provider-in" } as const;
export const MAX_SEND_ATTEMPTS = 8;

/** BullMQ nao aceita ":" em ids personalizados; normaliza para um id seguro e estavel. */
export function safeJobId(id: string): string {
  return id.replace(/[^A-Za-z0-9_.-]/g, "-").slice(0, 200);
}

export function makeQueueEmitter(queue: Queue): (e: GatewayEvent) => Promise<void> {
  return async (e) => {
    await queue.add(e.type, e, { jobId: safeJobId(e.eventId), removeOnComplete: { age: 3 * 86400, count: 100_000 }, removeOnFail: { age: 7 * 86400 } });
  };
}

/** Evento de provedor serializado para a fila interna (datas viram ISO). */
export type WireProviderEvent = Omit<ProviderEvent, "at" | "expiresAt"> & { at?: string; expiresAt?: string };

export function toWire(e: ProviderEvent): WireProviderEvent {
  const out: Record<string, unknown> = { ...e };
  if ("at" in e) out.at = e.at.toISOString();
  if ("expiresAt" in e) out.expiresAt = e.expiresAt.toISOString();
  return out as WireProviderEvent;
}

export function fromWire(w: WireProviderEvent): ProviderEvent {
  const e: Record<string, unknown> = { ...w };
  if (w.at) e.at = new Date(w.at);
  if (w.expiresAt) e.expiresAt = new Date(w.expiresAt);
  return e as unknown as ProviderEvent;
}

export interface QueueRuntime {
  sendQueue: Queue;
  eventsQueue: Queue;
  providerInQueue: Queue;
  enqueueProviderEvents(events: ProviderEvent[]): Promise<void>;
  close(): Promise<void>;
}

export function startQueues(opts: {
  connection: ConnectionOptions;
  gateway: Gateway;
  eventsQueue: Queue;
  log: (msg: string, extra?: Record<string, unknown>) => void;
  concurrency?: number;
}): QueueRuntime {
  const { connection, gateway, log } = opts;
  const sendQueue = new Queue(QUEUES.send, { connection });
  const providerInQueue = new Queue(INTERNAL_QUEUES.providerIn, { connection });

  const sendWorker = new Worker(
    QUEUES.send,
    async (job: Job) => {
      const data = job.data as Record<string, unknown> & { requestId?: string; __attempt?: number };
      const outcome = await gateway.handleSend(data);
      if (outcome.kind === "defer") {
        const delay = Math.max(1000, outcome.until.getTime() - Date.now());
        await sendQueue.add("send", data, { jobId: safeJobId(`${data.requestId}-defer-${outcome.until.getTime()}`), delay, removeOnComplete: true, removeOnFail: { age: 7 * 86400 } });
      } else if (outcome.kind === "retry") {
        const attempt = (data.__attempt ?? 0) + 1;
        if (attempt >= MAX_SEND_ATTEMPTS) await gateway.giveUp(data, outcome.reason);
        else {
          const delay = Math.min(outcome.delayMs * 2 ** (attempt - 1), 3 * 3600_000);
          await sendQueue.add("send", { ...data, __attempt: attempt }, { jobId: safeJobId(`${data.requestId}-retry-${attempt}`), delay, removeOnComplete: true, removeOnFail: { age: 7 * 86400 } });
        }
      }
      return outcome.kind;
    },
    { connection, concurrency: opts.concurrency ?? 10 },
  );

  const controlWorker = new Worker(QUEUES.control, async (job: Job) => gateway.handleControl(job.data), { connection, concurrency: 1 });

  const providerWorker = new Worker(
    INTERNAL_QUEUES.providerIn,
    async (job: Job) => {
      for (const w of (job.data as { events: WireProviderEvent[] }).events) await gateway.handleProviderEvent(fromWire(w));
    },
    { connection, concurrency: 5 },
  );

  // Nunca registra o conteudo do job (celular, texto): so o id e a mensagem de erro.
  for (const [name, w] of [["envio", sendWorker], ["controle", controlWorker], ["provedor", providerWorker]] as const) {
    w.on("failed", (job, err) => log(`falha na fila de ${name}`, { jobId: job?.id, error: err.message.slice(0, 300) }));
  }

  return {
    sendQueue,
    eventsQueue: opts.eventsQueue,
    providerInQueue,
    async enqueueProviderEvents(events) {
      if (!events.length) return;
      await providerInQueue.add("events", { events: events.map(toWire) }, { removeOnComplete: true, removeOnFail: { age: 7 * 86400 } });
    },
    async close() {
      await Promise.all([sendWorker.close(), controlWorker.close(), providerWorker.close()]);
      await Promise.all([sendQueue.close(), providerInQueue.close()]);
    },
  };
}
