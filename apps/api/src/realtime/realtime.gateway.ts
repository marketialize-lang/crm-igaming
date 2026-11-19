import { Logger, OnModuleDestroy } from "@nestjs/common";
import { OnGatewayConnection, OnGatewayInit, WebSocketGateway, WebSocketServer } from "@nestjs/websockets";
import type { Server, Socket } from "socket.io";
import { AuthService } from "../auth/auth.service.js";
import { SESSION_COOKIE } from "../auth/auth.guard.js";
import { RealtimeService } from "./realtime.service.js";
import { allowedOrigins } from "../common/http-guards.js";

function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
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

  afterInit(server: Server) {
    this.realtime.attach(server);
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
    this.realtime.shutdown();
  }
}
