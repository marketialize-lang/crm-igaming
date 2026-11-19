import type { PixelConfig } from "../contract.js";
import type { MetaServerEvent } from "../payload.js";

/**
 * Tipos de erro:
 *   data      evento invalido (4xx de dados): sem retentativa; num lote, o servico reenvia um a um para isolar o ruim
 *   transient 5xx / rede / erro temporario da Meta: retentativa exponencial
 *   rate      limite de chamadas: retentativa com espera maior
 *   config    token invalido/expirado ou sem permissao: retentativa lenta (o operador corrige o token) ate 24h
 */
export type CapiErrorKind = "data" | "transient" | "rate" | "config";

export class CapiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly kind: CapiErrorKind,
    readonly retryAfterMs?: number,
    readonly fbtraceId?: string,
  ) {
    super(message);
    this.name = "CapiError";
  }
}

export interface CapiBatchInput {
  pixel: PixelConfig;
  /** Token em claro (decifrado na hora; nunca registrado). */
  accessToken: string;
  apiVersion: string;
  events: MetaServerEvent[];
  testEventCode?: string;
}

export type CapiBatchResult =
  | { ok: true; eventsReceived: number; fbtraceId?: string; messages: string[] }
  | { ok: false; error: CapiError };

export interface CapiProvider {
  readonly kind: "graph" | "simulated";
  sendBatch(input: CapiBatchInput): Promise<CapiBatchResult>;
}
