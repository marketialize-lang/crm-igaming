import { Body, Controller, Get, Injectable, Param, Patch, Post, Req } from "@nestjs/common";
import { arr } from "../db/db.service.js";
import { sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { LOCALES, ROLES, type Role, type SessionUser } from "@crm/shared";
import { DbService, one, rows } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { hashPassword } from "../auth/auth.service.js";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { badRequest, forbidden, iso, notFound, parseBody } from "../common/http.js";

export interface UserView {
  id: string;
  name: string;
  email: string;
  role: Role;
  brandIds: string[] | "all";
  locale: string;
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

@Injectable()
export class UsersService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  list(user: SessionUser): Promise<UserView[]> {
    return this.db.withTenant(user.tenantId, async (tx) =>
      (await rows(tx, sql`select * from users order by created_at`)).map(toView),
    );
  }

  /** Cria usuario com senha temporaria devolvida UMA vez. So o owner cria outro owner. */
  async create(user: SessionUser, b: z.infer<typeof createSchema>, ip?: string): Promise<UserView & { temporaryPassword: string }> {
    if (b.role === "owner" && user.role !== "owner") throw forbidden("so o dono pode criar outro dono");
    const temp = randomBytes(12).toString("base64url");
    const hash = await hashPassword(temp);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const exists = await this.db.rawRows(sql`select 1 from auth_user_by_email(${b.email})`);
      if (exists.length) throw badRequest("e-mail ja cadastrado");
      const r = await one(tx, sql`
        insert into users (tenant_id, name, email, password_hash, role, brand_ids, locale)
        values (${user.tenantId}, ${b.name}, ${b.email.toLowerCase()}, ${hash}, ${b.role},
                ${b.brandIds === "all" ? null : arr(b.brandIds)}::uuid[], ${b.locale ?? "pt-BR"})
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
      const r = await one(tx, sql`
        update users set
          name = coalesce(${b.name ?? null}, name),
          role = coalesce(${b.role ?? null}, role),
          brand_ids = case when ${b.brandIds !== undefined} then ${b.brandIds === "all" || b.brandIds === undefined ? null : arr(b.brandIds)}::uuid[] else brand_ids end,
          active = coalesce(${b.active ?? null}, active),
          locale = coalesce(${b.locale ?? null}, locale)
        where id = ${id} returning *`);
      if (b.active === false) await tx.execute(sql`delete from sessions where user_id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "user.update", { type: "user", id }, { fields: Object.keys(b) }, ip);
      return toView(r!);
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
