import { Injectable } from "@nestjs/common";
import type { Server } from "socket.io";
import type { WsServerMessage } from "@crm/shared";

export const WS_EVENT = "crm";

/**
 * Emite mensagens em tempo real para o painel.
 * Salas: `tenant:<id>` (usuarios com acesso a todas as casas) e `brand:<id>` (usuarios restritos).
 * Fase 1: workers no mesmo processo da API. Para workers separados, trocar por @socket.io/redis-adapter.
 */
@Injectable()
export class RealtimeService {
  private server: Server | null = null;
  private metricsTimers = new Map<string, NodeJS.Timeout>();

  attach(server: Server) {
    this.server = server;
  }

  emit(tenantId: string, brandId: string, msg: WsServerMessage) {
    this.server?.to([`tenant:${tenantId}`, `brand:${brandId}`]).emit(WS_EVENT, msg);
  }

  /** metrics.updated com no maximo 1 envio a cada 2s por casa. */
  metricsChanged(tenantId: string, brandId: string) {
    if (this.metricsTimers.has(brandId)) return;
    this.metricsTimers.set(
      brandId,
      setTimeout(() => {
        this.metricsTimers.delete(brandId);
        this.emit(tenantId, brandId, { type: "metrics.updated", brandId });
      }, 2000),
    );
  }

  shutdown() {
    for (const t of this.metricsTimers.values()) clearTimeout(t);
    this.metricsTimers.clear();
  }
}
