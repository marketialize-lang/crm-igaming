import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { LicenseService } from "./license.service.js";

/** Rotas que continuam liberadas em somente leitura (sair, trocar senha/idioma, instalar licenca nova). */
const ALLOWED_WHEN_READ_ONLY = [/\/auth\/(login|logout|password|me|2fa\/[a-z]+)$/, /\/license$/, /\/signup(\/|$)/, /\/trial\//, /\/vendor\/trials/];
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Guard global depois do AuthGuard: plano vencido (teste hospedado ou licenca) = somente leitura.
 * Leitura e exportacao (GET) continuam liberadas durante a carencia.
 */
@Injectable()
export class PlanGuard implements CanActivate {
  constructor(private readonly license: LicenseService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== "http") return true;
    const req = ctx.switchToHttp().getRequest();
    if (!req.user || !MUTATING.has(req.method)) return true;
    const path: string = (req.path ?? req.url ?? "").split("?")[0];
    if (ALLOWED_WHEN_READ_ONLY.some((re) => re.test(path))) return true;
    await this.license.assertWritable(req.user.tenantId);
    return true;
  }
}
