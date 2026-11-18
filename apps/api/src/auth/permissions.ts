import { SetMetadata, createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { Permission, Role, SessionUser } from "@crm/shared";
import { PERMISSIONS } from "@crm/shared";

/** Papel -> permissoes. Exportar e ver celular completo: so owner/admin. */
export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: [...PERMISSIONS],
  admin: [...PERMISSIONS],
  manager: ["players.read", "players.write", "dashboard.read", "settings.manage"],
  agent: ["players.read", "players.write"],
  influencer_manager: ["players.read", "dashboard.read"],
  viewer: ["players.read", "dashboard.read"],
};

export const IS_PUBLIC = "crm:isPublic";
export const REQUIRED_PERMS = "crm:perms";

/** Rota sem cookie de sessao (login, ingestao, saude). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Exige todas as permissoes listadas. */
export const RequirePermission = (...perms: Permission[]) => SetMetadata(REQUIRED_PERMS, perms);

export interface AuthedRequest {
  user: SessionUser;
  sessionId: string;
  ip?: string;
}

export const CurrentUser = createParamDecorator((_d: unknown, ctx: ExecutionContext): SessionUser => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().user;
});

export function can(user: SessionUser, perm: Permission): boolean {
  return user.permissions.includes(perm);
}

/** Casas que o usuario pode ver: lista explicita ou "all". */
export function allowedBrand(user: SessionUser, brandId: string): boolean {
  return user.brandIds === "all" || user.brandIds.includes(brandId);
}
