/**
 * Nucleo do servico Meta CAPI (sem fila nem HTTP: testavel em memoria).
 *
 *   handleSend     1 pedido da fila capi-send -> supressao -> mapeamento -> dedup -> lote -> log
 *   handleControl  comandos da fila capi-control (configuracao do Pixel por casa)
 *   health         saude por casa (24h / 7d)
 *
 * Privacidade: nunca registra e-mail, celular, IP, nome, token nem o payload; so ids, status e motivo.
 */
import {
  capiSendRequestSchema,
  capiUserSchema,
  controlCommandSchema,
  DEFAULT_GRAPH_VERSION,
  META_MAX_BATCH,
  META_MAX_EVENT_AGE_MS,
  RETRY_DEADLINE_MS,
  type CapiLogEvent,
  type CapiLogStatus,
  type CapiSendRequest,
  type CapiUser,
  type PixelConfig,
} from "./contract.js";
import { Batcher } from "./batcher.js";
import { buildMetaEvents, mapEventNames, PayloadError, type MetaServerEvent } from "./payload.js";
import { suppressionReason } from "./policy.js";
import { CapiError, type CapiProvider } from "./providers/types.js";
import { hourBucket, lastHours, type Store } from "./store.js";

export type SendOutcome =
  | { kind: "done"; enviados: number; suprimidos: number; erros: number; duplicados: number }
  | { kind: "retry"; delayMs: number; motivo: string };

export interface JobMeta {
  /** Tentativas ja feitas (0 na primeira). */
  attempt: number;
  /** Primeira tentativa (ISO); sem isso, usa createdAt do pedido. */
  firstAttemptAt?: string;
}

export interface CapiServiceDeps {
  store: Store;
  providers: Map<string, CapiProvider>;
  emit: (e: CapiLogEvent) => Promise<void>;
  decrypt: (enc: string) => string;
  now?: () => Date;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
  graphVersion?: string;
  batch?: { maxBatch?: number; lingerMs?: number };
}

interface Item {
  provider: CapiProvider;
  pixel: PixelConfig;
  accessToken: string;
  apiVersion: string;
  testEventCode?: string;
  event: MetaServerEvent;
}
type ItemResult = { status: "enviado"; eventsReceived: number; fbtraceId?: string; messages: string[] } | { status: "erro" | "retry"; error: CapiError };

export const BASE_RETRY_MS = 30_000;
export const MAX_RETRY_DELAY_MS = 3_600_000;

export function backoffMs(attempt: number, hintMs?: number): number {
  return Math.min(MAX_RETRY_DELAY_MS, Math.max(hintMs ?? 0, BASE_RETRY_MS * 2 ** attempt));
}

export class CapiService {
  private readonly batcher: Batcher<Item, ItemResult>;
  private readonly now: () => Date;
  private readonly log: (msg: string, extra?: Record<string, unknown>) => void;

  constructor(private readonly d: CapiServiceDeps) {
    this.now = d.now ?? (() => new Date());
    this.log = d.log ?? (() => {});
    this.batcher = new Batcher<Item, ItemResult>({
      maxBatch: Math.min(META_MAX_BATCH, d.batch?.maxBatch ?? META_MAX_BATCH),
      lingerMs: d.batch?.lingerMs ?? 2000,
      flush: (_key, items) => this.flushGroup(items),
    });
  }

  // ------------------------------------------------------------------------------------------ envio
  async handleSend(raw: unknown, meta: JobMeta = { attempt: 0 }): Promise<SendOutcome> {
    const done = (o: Partial<Extract<SendOutcome, { kind: "done" }>> = {}): SendOutcome => ({ kind: "done", enviados: 0, suprimidos: 0, erros: 0, duplicados: 0, ...o });
    const parsed = capiSendRequestSchema.safeParse(raw);
    if (!parsed.success) {
      const r = (raw ?? {}) as Record<string, unknown>;
      const issue = parsed.error.issues[0];
      this.log("pedido invalido na fila capi-send", { requestId: r.requestId, campo: issue?.path.join("."), erro: issue?.message });
      if (typeof r.tenantId === "string" && typeof r.brandId === "string") {
        await this.emitLog({ requestId: String(r.requestId ?? "?"), tenantId: r.tenantId, brandId: r.brandId, playerId: String(r.playerId ?? "?"), sourceEventId: String((r.event as Record<string, unknown> | undefined)?.eventId ?? "?"), source: "desconhecido", teste: false }, null, "erro", meta.attempt, { motivo: `pedido_invalido: ${issue?.path.join(".")}` });
      }
      return done({ erros: 1 });
    }
    const req = parsed.data;
    const base = { requestId: req.requestId, tenantId: req.tenantId, brandId: req.brandId, playerId: req.playerId, sourceEventId: req.event.eventId, source: req.source, teste: req.teste } as const;
    const now = this.now();
    const pixel = await this.d.store.getPixel(req.brandId);
    const fail = async (names: (string | null)[], motivo: string, errorCode?: string) => {
      for (const n of names.length ? names : [null]) await this.record(base, n, "erro", meta.attempt, { motivo, errorCode });
      return done({ erros: Math.max(1, names.length) });
    };

    if (pixel && pixel.tenantId !== req.tenantId) return fail([], "casa_de_outro_dono");

    let user: CapiUser = req.user ?? {};
    if (req.userEnc) {
      try {
        user = capiUserSchema.parse(JSON.parse(this.d.decrypt(req.userEnc)));
      } catch {
        return fail([], "user_enc_invalido");
      }
    }

    const reason = suppressionReason(req, pixel, now);
    const names = pixel ? mapEventNames(req, pixel.eventMap) : [];
    if (reason) {
      for (const n of names.length ? names : [null]) await this.record(base, n, "suprimido", meta.attempt, { motivo: reason });
      return done({ suprimidos: Math.max(1, names.length) });
    }
    if (!names.length) {
      await this.record(base, null, "suprimido", meta.attempt, { motivo: "evento_nao_mapeado" });
      return done({ suprimidos: 1 });
    }
    const p = pixel!;

    let events: MetaServerEvent[];
    try {
      events = buildMetaEvents(req, user, p);
    } catch (e) {
      if (e instanceof PayloadError) return fail(names, e.code);
      throw e;
    }
    if (now.getTime() - Date.parse(req.event.occurredAt) > META_MAX_EVENT_AGE_MS - 3_600_000) return fail(names, "evento_expirado");

    const provider = this.d.providers.get(p.provider);
    if (!provider) return fail(names, "provedor_indisponivel");
    let accessToken = "";
    if (p.provider === "graph") {
      if (!p.accessTokenEnc) return fail(names, "sem_token");
      try {
        accessToken = this.d.decrypt(p.accessTokenEnc);
      } catch {
        return fail(names, "token_ilegivel");
      }
    }
    if (req.teste && !p.testEventCode) return fail(names, "sem_codigo_de_teste");
    const testEventCode = req.teste || p.modoTeste ? p.testEventCode : undefined;
    const apiVersion = p.apiVersion ?? this.d.graphVersion ?? DEFAULT_GRAPH_VERSION;
    const batchKey = [provider.kind, p.brandId, p.pixelId, apiVersion, testEventCode ?? ""].join("|");

    // deduplicacao por (pixel, evento Meta, event_id): o mesmo deposito reenviado gera 1 envio
    let duplicados = 0;
    const claimed: { ev: MetaServerEvent; key: string }[] = [];
    for (const ev of events) {
      const key = `${p.pixelId}:${ev.event_name}:${ev.event_id}${testEventCode ? ":teste" : ""}`;
      const c = await this.d.store.claim(key, req.reenvio);
      if (c === "ok") claimed.push({ ev, key });
      else duplicados++;
    }
    if (!claimed.length) return done({ duplicados });

    const results = await Promise.all(claimed.map(({ ev }) => this.batcher.add(batchKey, { provider, pixel: p, accessToken, apiVersion, testEventCode, event: ev })));

    let enviados = 0;
    let erros = 0;
    const retry: { ev: MetaServerEvent; key: string; error: CapiError }[] = [];
    for (let i = 0; i < claimed.length; i++) {
      const { ev, key } = claimed[i]!;
      const r = results[i]!;
      if (r.status === "enviado") {
        enviados++;
        await this.d.store.finish(key, "enviado");
        await this.record(base, ev.event_name, "enviado", meta.attempt, { eventsReceived: r.eventsReceived, fbtraceId: r.fbtraceId, metaMessages: r.messages.length ? r.messages : undefined });
      } else if (r.status === "erro") {
        erros++;
        await this.d.store.finish(key, "erro");
        await this.record(base, ev.event_name, "erro", meta.attempt, { motivo: r.error.message, errorCode: r.error.code, fbtraceId: r.error.fbtraceId });
      } else {
        await this.d.store.release(key);
        retry.push({ ev, key, error: r.error });
      }
    }
    if (!retry.length) return done({ enviados, erros, duplicados });

    const first = Date.parse(meta.firstAttemptAt ?? req.createdAt);
    const delayMs = backoffMs(meta.attempt, Math.max(...retry.map((r) => r.error.retryAfterMs ?? 0)));
    const at = now.getTime() + delayMs;
    const expira = Date.parse(req.event.occurredAt) + META_MAX_EVENT_AGE_MS - 3_600_000;
    if (at - first > RETRY_DEADLINE_MS || at > expira) {
      for (const r of retry) {
        await this.d.store.finish(r.key, "erro");
        await this.record(base, r.ev.event_name, "erro", meta.attempt, { motivo: `desistiu (${at > expira ? "evento vai passar de 7 dias" : "24h de tentativas"}): ${r.error.message}`, errorCode: r.error.code, fbtraceId: r.error.fbtraceId });
      }
      return done({ enviados, erros: erros + retry.length, duplicados });
    }
    for (const r of retry) await this.record(base, r.ev.event_name, "retentando", meta.attempt, { motivo: r.error.message, errorCode: r.error.code, fbtraceId: r.error.fbtraceId });
    return { kind: "retry", delayMs, motivo: retry[0]!.error.message };
  }

  /** Envia um lote; erro de DADOS num lote com mais de 1 evento => reenvia um a um para isolar o evento ruim. */
  private async flushGroup(items: Item[]): Promise<ItemResult[]> {
    const h = items[0]!;
    let r: Awaited<ReturnType<typeof h.provider.sendBatch>>;
    try {
      r = await h.provider.sendBatch({ pixel: h.pixel, accessToken: h.accessToken, apiVersion: h.apiVersion, testEventCode: h.testEventCode, events: items.map((i) => i.event) });
    } catch (e) {
      // M-4: excecao inesperada do provedor (bug, nao erro classificado) => retentativa de cada item, com log; nada se perde
      this.log("excecao inesperada no envio do lote; itens voltam como retentativa", { itens: items.length, error: String((e as Error)?.message ?? e).slice(0, 200) });
      const err = new CapiError(`excecao no envio: ${String((e as Error)?.message ?? e).slice(0, 200)}`, "exception", "transient");
      return items.map(() => ({ status: "retry" as const, error: err }));
    }
    if (r.ok) return items.map(() => ({ status: "enviado" as const, eventsReceived: r.eventsReceived, fbtraceId: r.fbtraceId, messages: r.messages }));
    if (r.error.kind === "data") {
      if (items.length === 1) return [{ status: "erro", error: r.error }];
      const out: ItemResult[] = [];
      for (const it of items) out.push(...(await this.flushGroup([it])));
      return out;
    }
    if (r.error.kind === "config") await this.d.store.setLastError(h.pixel.brandId, { at: this.now().toISOString(), code: r.error.code, motivo: `configuracao: ${r.error.message}` });
    return items.map(() => ({ status: "retry" as const, error: r.error }));
  }

  private async record(
    base: Omit<CapiLogEvent, "type" | "logId" | "eventName" | "status" | "attempts" | "at">,
    eventName: string | null,
    status: CapiLogStatus,
    attempt: number,
    extra: Partial<Pick<CapiLogEvent, "motivo" | "errorCode" | "eventsReceived" | "fbtraceId" | "metaMessages">> = {},
  ) {
    const hour = hourBucket(this.now());
    await this.d.store.incrHealth(base.brandId, hour, status === "suprimido" ? `suprimido:${extra.motivo}` : status);
    if (status === "erro") await this.d.store.setLastError(base.brandId, { at: this.now().toISOString(), code: extra.errorCode ?? "-", motivo: String(extra.motivo ?? "erro").slice(0, 300) });
    await this.emitLog(base, eventName, status, attempt, extra);
  }

  private async emitLog(
    base: Omit<CapiLogEvent, "type" | "logId" | "eventName" | "status" | "attempts" | "at">,
    eventName: string | null,
    status: CapiLogStatus,
    attempt: number,
    extra: Partial<CapiLogEvent>,
  ) {
    const e: CapiLogEvent = {
      type: "capi.log",
      logId: `${base.requestId}:${eventName ?? "-"}:${attempt}`,
      ...base,
      eventName,
      status,
      attempts: attempt + 1,
      at: this.now().toISOString(),
      ...Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined)),
    };
    await this.d.emit(e);
  }

  // ------------------------------------------------------------------------------------------ controle
  async handleControl(raw: unknown): Promise<void> {
    const cmd = controlCommandSchema.parse(raw);
    if (cmd.type === "pixel.upsert") {
      await this.d.store.upsertPixel(cmd.pixel);
      this.log("pixel atualizado", { brandId: cmd.pixel.brandId, enabled: cmd.pixel.enabled, provider: cmd.pixel.provider });
    } else {
      await this.d.store.removePixel(cmd.brandId);
      this.log("pixel removido", { brandId: cmd.brandId });
    }
  }

  // ------------------------------------------------------------------------------------------ saude
  async health(brandId?: string) {
    const now = this.now();
    const h24 = lastHours(now, 24);
    const d7 = lastHours(now, 168);
    const pixels = (await this.d.store.listPixels()).filter((p) => !brandId || p.brandId === brandId);
    const summary = (c: Record<string, number>) => {
      const suprimido: Record<string, number> = {};
      for (const [k, v] of Object.entries(c)) if (k.startsWith("suprimido:")) suprimido[k.slice(10)] = v;
      const enviado = c.enviado ?? 0;
      const erro = c.erro ?? 0;
      return { enviado, erro, retentando: c.retentando ?? 0, suprimido, taxaSucesso: enviado + erro ? Math.round((enviado / (enviado + erro)) * 10_000) / 10_000 : null };
    };
    return Promise.all(
      pixels.map(async (p) => ({
        brandId: p.brandId,
        pixelId: p.pixelId,
        enabled: p.enabled,
        provider: p.provider,
        modoTeste: p.modoTeste,
        h24: summary(await this.d.store.getHealth(p.brandId, h24)),
        d7: summary(await this.d.store.getHealth(p.brandId, d7)),
        ultimoErro: await this.d.store.getLastError(p.brandId),
      })),
    );
  }

  async close(): Promise<void> {
    await this.batcher.drain();
  }
}

export type { CapiSendRequest };
