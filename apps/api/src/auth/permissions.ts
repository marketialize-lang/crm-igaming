import { SetMetadata, createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { Permission, Role, SessionUser } from "@crm/shared";
import { PERMISSIONS } from "@crm/shared";

/**
 * Permissoes: as das Fases 1–3 vem de @crm/shared (PERMISSIONS). As da Fase 4 (spec fase4 §13.5) ficam aqui ate entrarem
 * no shared (PEDIDO AO SHARED) e voltam em SessionUser.permissions:
 *  profit.read (Motor 1 — Lucro real: ver; dono, admin e gestor), profit.manage (editar custos, recalcular, aplicar tag; so dono/admin),
 *  hr.manage (RH completo: dados pessoais, salario, folha, configuracao; dono/admin), hr.team (gestor: ponto e escalas da equipe, ajustes e ocorrencias, sem salario/documento),
 *  finance.read / finance.manage (modulo Financeiro: ver; alterar, baixar, fechar periodo; so dono/admin),
 *  queue.read (fila do dia), teams.manage (visao do gerente: filas de todos, redistribuir, 提成 de todos, regra da equipe),
 *  teamcommission.approve (reservada para o fechamento do 提成), rg.release (liberar risco de dano / cacador de bonus).
 */
export const PHASE4_PERMISSIONS = ["queue.read", "teams.manage", "teamcommission.approve", "rg.release", "profit.read", "profit.manage", "hr.manage", "hr.team", "finance.read", "finance.manage"] as const;
export type Phase4Permission = (typeof PHASE4_PERMISSIONS)[number];
export type ApiPermission = Permission | Phase4Permission;
export const ALL_PERMISSIONS: ApiPermission[] = [...PERMISSIONS, ...PHASE4_PERMISSIONS];

/** Papel -> permissoes. Exportar e ver celular completo: so owner/admin. Aprovar/pagar comissao e Pixel: so owner/admin. */
export const ROLE_PERMISSIONS: Record<Role, ApiPermission[]> = {
  owner: [...ALL_PERMISSIONS],
  admin: [...ALL_PERMISSIONS],
  manager: ["players.read", "players.write", "dashboard.read", "settings.manage", "influencers.read", "influencers.manage", "queue.read", "teams.manage", "profit.read", "hr.team"],
  agent: ["players.read", "players.write", "queue.read"],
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

/** V15-8: permissoes que enxergam/alteram dados do tenant inteiro (sem filtro por casa): exigem acesso a TODAS as casas. */
export const TENANT_WIDE_PERMS: ApiPermission[] = ["finance.read", "finance.manage", "hr.manage"];
export const hasAllBrands = (user: SessionUser): boolean => user.brandIds === "all";
