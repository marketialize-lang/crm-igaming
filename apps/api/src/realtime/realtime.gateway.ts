import { Logger, OnModuleDestroy } from "@nestjs/common";
import { OnGatewayConnection, OnGatewayInit, WebSocketGateway, WebSocketServer } from "@nestjs/websockets";
import type { Server, Socket } from "socket.io";
import { AuthService } from "../auth/auth.service.js";
import { SESSION_COOKIE } from "../auth/auth.guard.js";
import { RealtimeService } from "./realtime.service.js";
import { allowedOrigins } from "../common/http-guards.js";
import { config } from "../config.js";

function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

/** Mesmo bloqueio do AuthGuard: senha temporaria nao trocada ou 2FA exigido e ainda nao ligado. */
export function blockedReason(u: { mustChangePassword?: boolean; twoFactorSetupRequired?: boolean }): string | null {
  if (u.mustChangePassword) return "password_change_required";
  if (u.twoFactorSetupRequired) return "2fa_setup_required";
  return null;
}

/** socket.io em /ws, autenticado pelo cookie de sessao. */
@WebSocketGateway({
  path: "/ws",
  cors: { origin: allowedOrigins(), credentials: true },
  // Navegador sempre manda Origin: se vier e nao for o painel, recusa. Clientes de servidor (sem Origin) seguem para o cookie.
  allowRequest: (req: { headers: Record<string, string | string[] | undefined> }, cb: (err: string | null, ok: boolean) => void) => {
    const origin = req.headers.origin;
    cb(null, !origin || allowedOrigins().includes(String(origin)));
  },
})
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnModuleDestroy {
  private readonly log = new Logger("Realtime");
  @WebSocketServer() server!: Server;

  constructor(private readonly auth: AuthService, private readonly realtime: RealtimeService) {}

  private timer: NodeJS.Timeout | null = null;

  afterInit(server: Server) {
    this.realtime.attach(server);
    // B-4: revalida as conexoes abertas (sessao expirada/ociosa, usuario desativado, 2FA exigido pela politica, senha temporaria).
    if (config.wsRevalidateMs > 0) {
      this.timer = setInterval(() => this.revalidate().catch((e) => this.log.warn(`revalidacao ws: ${(e as Error).message}`)), config.wsRevalidateMs);
      this.timer.unref();
    }
  }

  /** Revalida todas as conexoes deste processo; devolve quantas foram derrubadas. */
  async revalidate(): Promise<number> {
    let n = 0;
    const sockets = this.server?.of("/").sockets;
    if (!sockets) return 0;
    for (const client of sockets.values()) {
      const token = client.data?.token as string | undefined;
      const s = token ? await this.auth.resolveSession(token).catch(() => null) : null;
      const reason = !s ? "unauthorized" : blockedReason(s.user);
      if (reason) {
        client.emit("crm.error", { code: reason });
        client.disconnect(true);
        n++;
      }
    }
    return n;
  }

  async handleConnection(client: Socket) {
    try {
      const token = readCookie(client.handshake.headers.cookie, SESSION_COOKIE);
      const s = token ? await this.auth.resolveSession(token) : null;
      if (!s) {
        client.emit("crm.error", { code: "unauthorized" });
        client.disconnect(true);
        return;
      }
      // F3-4: as mesmas travas do AuthGuard (HTTP) valem no WebSocket.
      const blocked = blockedReason(s.user);
      if (blocked) {
        client.emit("crm.error", { code: blocked });
        client.disconnect(true);
        return;
      }
      client.data.token = token;
      if (s.user.brandIds === "all") await client.join(`tenant:${s.user.tenantId}`);
      else await client.join(s.user.brandIds.map((b) => `brand:${b}`));
      if (s.user.permissions.includes("audit.read")) await client.join(`admins:${s.user.tenantId}`);
      if (s.user.permissions.includes("settings.manage")) {
        if (s.user.brandIds === "all") await client.join(`manage:tenant:${s.user.tenantId}`);
        else await client.join(s.user.brandIds.map((b) => `manage:brand:${b}`));
      }
      await client.join([`session:${s.sessionId}`, `user:${s.user.id}`]);
    } catch (e) {
      this.log.warn(`conexao ws recusada: ${(e as Error).message}`);
      client.disconnect(true);
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.realtime.shutdown();
  }
}
