import { CanActivate, ExecutionContext, HttpStatus, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Permission } from "@crm/shared";
import { AuthService } from "./auth.service.js";
import { ApiException, forbidden } from "../common/http.js";
import { IS_PUBLIC, REQUIRED_PERMS } from "./permissions.js";

export const SESSION_COOKIE = "crm_session";

/** Guard global: exige cookie de sessao valido (exceto @Public) e as permissoes de @RequirePermission. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly auth: AuthService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== "http") return true;
    const handlers = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, handlers)) return true;

    const req = ctx.switchToHttp().getRequest();
    const token: string | undefined = req.cookies?.[SESSION_COOKIE];
    if (!token) throw new ApiException(HttpStatus.UNAUTHORIZED, "unauthorized", "faca login");
    const s = await this.auth.resolveSession(token);
    if (!s) throw new ApiException(HttpStatus.UNAUTHORIZED, "unauthorized", "sessao expirada");
    req.user = s.user;
    req.sessionId = s.sessionId;

    // Senha temporaria: so pode trocar a senha, ver a si mesmo e sair (A1 / M-5).
    if (s.user.mustChangePassword) {
      const path: string = req.path ?? req.url ?? "";
      if (!/\/auth\/(me|password|logout)$/.test(path.split("?")[0]!)) {
        throw new ApiException(HttpStatus.FORBIDDEN, "password_change_required", "troque a senha temporaria antes de continuar");
      }
    }
    const perms = this.reflector.getAllAndOverride<Permission[]>(REQUIRED_PERMS, handlers) ?? [];
    for (const p of perms) if (!s.user.permissions.includes(p)) throw forbidden(`permissao necessaria: ${p}`);
    return true;
  }
}
