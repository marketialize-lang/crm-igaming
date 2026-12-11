import { Body, Controller, Get, Injectable, Param, Patch, Post, Req } from "@nestjs/common";
import { arr } from "../db/db.service.js";
import { sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { LOCALES, ROLES, type Role, type SessionUser } from "@crm/shared";
import { DbService, one, rows } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { hashPassword } from "../auth/auth.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { ApiException, badRequest, forbidden, iso, notFound, parseBody } from "../common/http.js";
import { HttpStatus } from "@nestjs/common";
import { config } from "../config.js";

export interface UserView {
  id: string;
  name: string;
  email: string;
  role: Role;
  brandIds: string[] | "all";
  locale: string;
  timezone: string | null;
  active: boolean;
  createdAt: string;
}

const toView = (r: Record<string, any>): UserView => ({
  id: r.id,
  name: r.name,
  email: r.email,
  role: r.role,
  brandIds: r.brand_ids === null ? "all" : r.brand_ids,
  locale: r.locale,
  timezone: r.timezone ?? null,
  active: r.active,
  createdAt: iso(r.created_at)!,
});

const createSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.string().email().max(254),
  role: z.enum(ROLES),
  brandIds: z.union([z.literal("all"), z.array(z.string().uuid()).max(500)]),
  locale: z.enum(LOCALES).optional(),
});
const patchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  role: z.enum(ROLES).optional(),
  brandIds: z.union([z.literal("all"), z.array(z.string().uuid()).max(500)]).optional(),
  active: z.boolean().optional(),
  locale: z.enum(LOCALES).optional(),
});

/**
 * Escopo (A1 / A-3): ninguem concede mais do que tem.
 *  - "todas as casas" so o dono concede;
 *  - quem e restrito so concede um subconjunto das proprias casas e so gerencia usuarios dentro do seu escopo;
 *  - ninguem altera o proprio papel ou as proprias casas.
 */
export function canGrant(actor: SessionUser, requested: "all" | string[]): boolean {
  if (requested === "all") return actor.role === "owner";
  if (actor.brandIds === "all") return true;
  return requested.every((b) => (actor.brandIds as string[]).includes(b));
}
export function targetInScope(actor: SessionUser, targetBrandIds: string[] | null): boolean {
  if (actor.brandIds === "all") return true;
  if (targetBrandIds === null) return false;
  return targetBrandIds.every((b) => (actor.brandIds as string[]).includes(b));
}

@Injectable()
export class UsersService {
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly realtime: RealtimeService) {}

  list(user: SessionUser): Promise<UserView[]> {
    return this.db.withTenant(user.tenantId, async (tx) =>
      (await rows(tx, sql`select * from users order by created_at`)).filter((u) => u.id === user.id || targetInScope(user, u.brand_ids)).map(toView),
    );
  }

  /** Cria usuario com senha temporaria devolvida UMA vez. So o owner cria outro owner. */
  async create(user: SessionUser, b: z.infer<typeof createSchema>, ip?: string): Promise<UserView & { temporaryPassword: string }> {
    if (b.role === "owner" && user.role !== "owner") throw forbidden("so o dono pode criar outro dono");
    if (!canGrant(user, b.brandIds)) throw forbidden(b.brandIds === "all" ? "so o dono concede acesso a todas as casas" : "voce so pode conceder casas a que tem acesso");
    if (config.productOwnerAdminEmail && b.email.trim().toLowerCase() === config.productOwnerAdminEmail) {
      throw new ApiException(HttpStatus.CONFLICT, "email_unavailable", "nao foi possivel usar este e-mail nesta empresa");
    }
    const temp = randomBytes(12).toString("base64url");
    const hash = await hashPassword(temp);
    return this.db.withTenant(user.tenantId, async (tx) => {
      // F3-6: unicidade POR TENANT (indice users_tenant_email_uq). E-mail de outro tenant nunca e revelado nem reservado.
      if (await one(tx, sql`select 1 from users where lower(email) = lower(${b.email})`)) {
        throw new ApiException(HttpStatus.CONFLICT, "email_unavailable", "nao foi possivel usar este e-mail nesta empresa");
      }
      // Teste gratis hospedado: limite de usuarios por tenant (docs/OPERACAO-TRIAL.md §4).
      if (config.deploymentMode === "hosted_trial") {
        const [p] = await this.db.rawRows<{ plan: string }>(sql`select plan from tenant_plan(${user.tenantId})`);
        const c = await one(tx, sql`select count(*)::int as n from users where active`);
        if (p?.plan === "trial" && (c?.n ?? 0) >= config.trialMaxUsers) {
          throw new ApiException(HttpStatus.FORBIDDEN, "plan_user_limit", `o teste gratis permite ate ${config.trialMaxUsers} usuarios`, { maxUsers: config.trialMaxUsers });
        }
      }
      const r = await one(tx, sql`
        insert into users (tenant_id, name, email, password_hash, role, brand_ids, locale, must_change_password)
        values (${user.tenantId}, ${b.name}, ${b.email.toLowerCase()}, ${hash}, ${b.role},
                ${b.brandIds === "all" ? null : arr(b.brandIds)}::uuid[], ${b.locale ?? "pt-BR"}, true)
        returning *`);
      await this.audit.log(tx, user.tenantId, user, "user.create", { type: "user", id: r!.id }, { role: b.role }, ip);
      return { ...toView(r!), temporaryPassword: temp };
    });
  }

  async update(user: SessionUser, id: string, b: z.infer<typeof patchSchema>, ip?: string): Promise<UserView> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("usuario");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await one(tx, sql`select * from users where id = ${id}`);
      if (!cur) throw notFound("usuario");
      if ((cur.role === "owner" || b.role === "owner") && user.role !== "owner") throw forbidden("so o dono altera um dono");
      if (id === user.id && b.active === false) throw badRequest("voce nao pode desativar a si mesmo");
      if (id === user.id && (b.role !== undefined || b.brandIds !== undefined)) throw forbidden("voce nao pode alterar o proprio papel ou as proprias casas");
      if (!targetInScope(user, cur.brand_ids)) throw forbidden("usuario fora do seu escopo de casas");
      if (b.brandIds !== undefined && !canGrant(user, b.brandIds)) {
        throw forbidden(b.brandIds === "all" ? "so o dono concede acesso a todas as casas" : "voce so pode conceder casas a que tem acesso");
      }
      const r = await one(tx, sql`
        update users set
          name = coalesce(${b.name ?? null}, name),
          role = coalesce(${b.role ?? null}, role),
          brand_ids = case when ${b.brandIds !== undefined} then ${b.brandIds === "all" || b.brandIds === undefined ? null : arr(b.brandIds)}::uuid[] else brand_ids end,
          active = coalesce(${b.active ?? null}, active),
          locale = coalesce(${b.locale ?? null}, locale)
        where id = ${id} returning *`);
      if (b.active === false || b.brandIds !== undefined || b.role !== undefined) {
        await tx.execute(sql`delete from sessions where user_id = ${id}`);
      }
      await this.audit.log(tx, user.tenantId, user, "user.update", { type: "user", id }, { fields: Object.keys(b) }, ip);
      return toView(r!);
    }).then((v) => {
      if (b.active === false || b.brandIds !== undefined || b.role !== undefined) this.realtime.disconnectUser(id);
      return v;
    });
  }
}

@Controller("users")
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermission("users.manage")
  list(@CurrentUser() user: SessionUser): Promise<UserView[]> {
    return this.users.list(user);
  }

  @Post()
  @RequirePermission("users.manage")
  create(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.users.create(req.user, parseBody(createSchema, body), req.ip);
  }

  @Patch(":id")
  @RequirePermission("users.manage")
  update(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown): Promise<UserView> {
    return this.users.update(req.user, id, parseBody(patchSchema, body), req.ip);
  }
}
