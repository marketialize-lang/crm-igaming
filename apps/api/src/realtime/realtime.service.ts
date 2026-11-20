import { Injectable, Logger } from "@nestjs/common";
import type { Server } from "socket.io";
import { Redis } from "ioredis";
import { Emitter } from "@socket.io/redis-emitter";
import type { WsServerMessage } from "@crm/shared";
import { config } from "../config.js";

export const WS_EVENT = "crm";

/**
 * Emite mensagens em tempo real para o painel.
 * Salas: `tenant:<id>` (usuarios com acesso a todas as casas) e `brand:<id>` (usuarios restritos).
 *
 * - Processo da API: tem o servidor socket.io (com adaptador Redis), emite direto e o adaptador replica para outras instancias.
 * - Processo worker (sem servidor): publica pelo Redis (@socket.io/redis-emitter) e as APIs entregam aos navegadores.
 * - Testes (QUEUE_INLINE=1, sem Redis): so local.
 */
@Injectable()
export class RealtimeService {
  private readonly log = new Logger("Realtime");
  private server: Server | null = null;
  private emitter: Emitter | null = null;
  private emitterRedis: Redis | null = null;
  private metricsTimers = new Map<string, NodeJS.Timeout>();

  attach(server: Server) {
    this.server = server;
  }

  private target(): Pick<Server, "to"> | Emitter | null {
    if (this.server) return this.server;
    if (config.inlineQueue) return null;
    if (!this.emitter) {
      this.emitterRedis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3, lazyConnect: false });
      this.emitterRedis.on("error", (e) => this.log.warn(`redis (emitter): ${e.message}`));
      this.emitter = new Emitter(this.emitterRedis);
    }
    return this.emitter;
  }

  emit(tenantId: string, brandId: string, msg: WsServerMessage) {
    this.target()?.to([`tenant:${tenantId}`, `brand:${brandId}`]).emit(WS_EVENT, msg);
  }

  /** So para quem tem permissao de auditoria (dono/admin): alertas de seguranca e exportacao (A1 / B-6). */
  emitAdmins(tenantId: string, msg: WsServerMessage) {
    this.target()?.to(`admins:${tenantId}`).emit(WS_EVENT, msg);
  }

  /**
   * So para quem tem `settings.manage` da casa (QR Code do WhatsApp, estado dos numeros — contrato WhatsApp §5).
   * Salas: `manage:tenant:<id>` (todas as casas) e `manage:brand:<id>` (restritos).
   * Tipos novos (wa.*, automation.*) ainda nao estao em WsServerMessage do shared — pedido ao diretor.
   */
  emitManagers(tenantId: string, brandId: string, msg: Record<string, unknown> & { type: string }) {
    this.target()?.to([`manage:tenant:${tenantId}`, `manage:brand:${brandId}`]).emit(WS_EVENT, msg as unknown as WsServerMessage);
  }

  /** Mensagem para um usuario (todas as sessoes dele). Ex.: queue.item.added (Fase 4). */
  emitUser(userId: string, msg: Record<string, unknown> & { type: string }) {
    this.target()?.to(`user:${userId}`).emit(WS_EVENT, msg as unknown as WsServerMessage);
  }

  /** Mensagem de tipo novo (ainda fora do WsServerMessage do shared) para quem ve a casa. */
  emitRaw(tenantId: string, brandId: string, msg: Record<string, unknown> & { type: string }) {
    this.target()?.to([`tenant:${tenantId}`, `brand:${brandId}`]).emit(WS_EVENT, msg as unknown as WsServerMessage);
  }

  /** Derruba os sockets da sessao (logout) ou de todas as sessoes do usuario exceto uma (troca de senha/desativacao). */
  disconnectSession(sessionId: string) {
    const t = this.target() as any;
    t?.in?.(`session:${sessionId}`)?.disconnectSockets?.(true);
  }
  disconnectUser(userId: string, exceptSessionId?: string) {
    const t = this.target() as any;
    const room = t?.in?.(`user:${userId}`);
    if (!room) return;
    (exceptSessionId ? room.except(`session:${exceptSessionId}`) : room).disconnectSockets?.(true);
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

  async shutdown() {
    for (const t of this.metricsTimers.values()) clearTimeout(t);
    this.metricsTimers.clear();
    await this.emitterRedis?.quit().catch(() => undefined);
  }
}
