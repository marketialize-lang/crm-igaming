import { SetMetadata, createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { Permission, Role, SessionUser } from "@crm/shared";
import { PERMISSIONS } from "@crm/shared";

/** Permissoes: todas vem de @crm/shared (as da Fase 3 — influenciadores e Pixel — ja estao em PERMISSIONS). */
export type ApiPermission = Permission;
export const ALL_PERMISSIONS: ApiPermission[] = [...PERMISSIONS];

/** Papel -> permissoes. Exportar e ver celular completo: so owner/admin. Aprovar/pagar comissao e Pixel: so owner/admin. */
export const ROLE_PERMISSIONS: Record<Role, ApiPermission[]> = {
  owner: [...ALL_PERMISSIONS],
  admin: [...ALL_PERMISSIONS],
  manager: ["players.read", "players.write", "dashboard.read", "settings.manage", "influencers.read", "influencers.manage"],
  agent: ["players.read", "players.write"],
  influencer_manager: ["players.read", "dashboard.read", "influencers.read", "influencers.manage"],
  viewer: ["players.read", "dashboard.read", "influencers.read"],
};

export const IS_PUBLIC = "crm:isPublic";
export const REQUIRED_PERMS = "crm:perms";

/** Rota sem cookie de sessao (login, ingestao, saude). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Exige todas as permissoes listadas. */
export const RequirePermission = (...perms: ApiPermission[]) => SetMetadata(REQUIRED_PERMS, perms);

export interface AuthedRequest {
  user: SessionUser;
  sessionId: string;
  ip?: string;
}

export const CurrentUser = createParamDecorator((_d: unknown, ctx: ExecutionContext): SessionUser => {
  return ctx.switchToHttp().getRequest<AuthedRequest>().user;
});

export function can(user: SessionUser, perm: ApiPermission): boolean {
  return (user.permissions as ApiPermission[]).includes(perm);
}

/** Casas que o usuario pode ver: lista explicita ou "all". */
export function allowedBrand(user: SessionUser, brandId: string): boolean {
  return user.brandIds === "all" || user.brandIds.includes(brandId);
}
