/**
 * Ligacao do nucleo com as filas BullMQ (mesmo Redis e prefixo "bull" da API).
 *
 *   capi-send     API -> servico   pedidos (jobId = requestId). Concorrencia alta de proposito: os jobs ficam
 *                                  esperando o lote (Batcher) e saem juntos numa chamada so a Meta.
 *   capi-control  API -> servico   configuracao do Pixel por casa
 *   capi-events   servico -> API   log por evento Meta
 *
 * Retentativa = NOVO job atrasado com o mesmo pedido (__attempt, __firstAttemptAt), backoff exponencial ate 24h.
 */
import { Queue, Worker, type ConnectionOptions, type Job } from "bullmq";
import { CAPI_QUEUES, type CapiLogEvent } from "./contract.js";
import type { CapiService } from "./service.js";

/** BullMQ nao aceita ":" em ids personalizados. */
export function safeJobId(id: string): string {
  return id.replace(/[^A-Za-z0-9_.-]/g, "-").slice(0, 200);
}

export function makeLogEmitter(queue: Queue): (e: CapiLogEvent) => Promise<void> {
  return async (e) => {
    await queue.add(e.type, e, { jobId: safeJobId(e.logId), removeOnComplete: { age: 3 * 86400, count: 100_000 }, removeOnFail: { age: 7 * 86400 } });
  };
}

export interface QueueRuntime {
  sendQueue: Queue;
  close(): Promise<void>;
}

export function startQueues(opts: {
  connection: ConnectionOptions;
  service: CapiService;
  log: (msg: string, extra?: Record<string, unknown>) => void;
  concurrency?: number;
}): QueueRuntime {
  const { connection, service, log } = opts;
  const sendQueue = new Queue(CAPI_QUEUES.send, { connection });

  const sendWorker = new Worker(
    CAPI_QUEUES.send,
    async (job: Job) => {
      const data = job.data as Record<string, unknown> & { requestId?: string; __attempt?: number; __firstAttemptAt?: string };
      const attempt = data.__attempt ?? 0;
      const firstAttemptAt = data.__firstAttemptAt ?? new Date(job.timestamp).toISOString();
      const outcome = await service.handleSend(data, { attempt, firstAttemptAt });
      if (outcome.kind === "retry") {
        const next = attempt + 1;
        await sendQueue.add("send", { ...data, __attempt: next, __firstAttemptAt: firstAttemptAt }, { jobId: safeJobId(`${data.requestId}-retry-${next}`), delay: outcome.delayMs, removeOnComplete: true, removeOnFail: { age: 7 * 86400 } });
      }
      return outcome.kind;
    },
    { connection, concurrency: opts.concurrency ?? 200 },
  );
  const controlWorker = new Worker(CAPI_QUEUES.control, async (job: Job) => service.handleControl(job.data), { connection, concurrency: 1 });

  // Nunca registra o conteudo do job (e-mail, celular, IP): so o id e a mensagem de erro.
  for (const [name, w] of [["envio", sendWorker], ["controle", controlWorker]] as const) {
    w.on("failed", (job, err) => log(`falha na fila de ${name}`, { jobId: job?.id, error: err.message.slice(0, 300) }));
  }

  return {
    sendQueue,
    async close() {
      await Promise.all([sendWorker.close(), controlWorker.close()]);
      await service.close();
      await sendQueue.close();
    },
  };
}
