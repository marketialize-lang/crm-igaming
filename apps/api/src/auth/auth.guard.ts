import { CanActivate, ExecutionContext, HttpStatus, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AuthService } from "./auth.service.js";
import { ApiException, forbidden } from "../common/http.js";
import { IS_PUBLIC, REQUIRED_PERMS, TENANT_WIDE_PERMS, hasAllBrands, type ApiPermission } from "./permissions.js";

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

    const path: string = (req.path ?? req.url ?? "").split("?")[0]!;
    // Senha temporaria: so pode trocar a senha, ver a si mesmo e sair (A1 / M-5).
    if (s.user.mustChangePassword) {
      if (!/\/auth\/(me|password|logout)$/.test(path)) {
        throw new ApiException(HttpStatus.FORBIDDEN, "password_change_required", "troque a senha temporaria antes de continuar");
      }
    }
    // Politica do tenant "2FA obrigatorio para dono e admin": sem 2FA ligado, so configura o 2FA, ve a si mesmo e sai.
    if (s.user.twoFactorSetupRequired && !/\/auth\/(me|password|logout|2fa\/setup|2fa\/enable)$/.test(path)) {
      throw new ApiException(HttpStatus.FORBIDDEN, "2fa_setup_required", "a politica da empresa exige verificacao em duas etapas: ative o 2FA para continuar");
    }
    const perms = this.reflector.getAllAndOverride<ApiPermission[]>(REQUIRED_PERMS, handlers) ?? [];
    for (const p of perms) if (!(s.user.permissions as ApiPermission[]).includes(p)) throw forbidden(`permissao necessaria: ${p}`);
    // V15-8: financeiro, folha e RH completo nao tem filtro por casa: administrador limitado a algumas casas nao entra.
    if (perms.some((p) => TENANT_WIDE_PERMS.includes(p)) && !hasAllBrands(s.user)) throw forbidden("este modulo exige acesso a todas as casas");
    return true;
  }
}
