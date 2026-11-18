import { HttpStatus, Injectable } from "@nestjs/common";
import { hash, verify } from "@node-rs/argon2";
import { sql } from "drizzle-orm";
import type { Locale, Role, SessionUser } from "@crm/shared";
import { DbService, one, type Tx } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { ApiException } from "../common/http.js";
import { AuditService } from "../audit/audit.service.js";
import { ROLE_PERMISSIONS } from "./permissions.js";
import { config } from "../config.js";

const DUMMY_HASH = "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$5bP0b0V0w7m7l2C3vS2Y8bZrJ8m6m1oK9b7y4h3n2qQ";

export async function hashPassword(pw: string): Promise<string> {
  return hash(pw, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

@Injectable()
export class AuthService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  async login(email: string, password: string, ip?: string, userAgent?: string): Promise<{ token: string; user: SessionUser }> {
    const [u] = await this.db.rawRows<{ id: string; tenant_id: string; password_hash: string; active: boolean }>(
      sql`select * from auth_user_by_email(${email})`,
    );
    // Sempre verifica um hash (mesmo inexistente) para nao vazar por tempo de resposta.
    const ok = await verify(u?.password_hash ?? DUMMY_HASH, password).catch(() => false);
    if (!u || !u.active || !ok) {
      throw new ApiException(HttpStatus.UNAUTHORIZED, "invalid_credentials", "e-mail ou senha invalidos");
    }
    const token = CryptoService.randomToken(32);
    const expires = new Date(Date.now() + config.sessionTtlHours * 3_600_000);
    return this.db.withTenant(u.tenant_id, async (tx) => {
      await tx.execute(sql`
        insert into sessions (tenant_id, user_id, token_hash, expires_at, ip, user_agent)
        values (${u.tenant_id}, ${u.id}, ${CryptoService.sha256(token)}, ${expires}, ${ip ?? null}, ${userAgent?.slice(0, 500) ?? null})`);
      const user = await this.loadUser(tx, u.id);
      await this.audit.log(tx, u.tenant_id, user, "auth.login", { type: "user", id: u.id }, {}, ip);
      return { token, user };
    });
  }

  async resolveSession(token: string): Promise<{ user: SessionUser; sessionId: string } | null> {
    const [s] = await this.db.rawRows<{ session_id: string; user_id: string; tenant_id: string }>(
      sql`select * from auth_session(${CryptoService.sha256(token)})`,
    );
    if (!s) return null;
    const user = await this.db.withTenant(s.tenant_id, (tx) => this.loadUser(tx, s.user_id));
    return { user, sessionId: s.session_id };
  }

  async logout(user: SessionUser, sessionId: string): Promise<void> {
    await this.db.withTenant(user.tenantId, async (tx) => {
      await tx.execute(sql`delete from sessions where id = ${sessionId}`);
      await this.audit.log(tx, user.tenantId, user, "auth.logout", { type: "user", id: user.id });
    });
  }

  async updateMe(user: SessionUser, patch: { locale?: Locale; name?: string }): Promise<SessionUser> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await tx.execute(sql`
        update users set locale = coalesce(${patch.locale ?? null}, locale), name = coalesce(${patch.name ?? null}, name)
        where id = ${user.id}`);
      return this.loadUser(tx, user.id);
    });
  }

  async loadUser(tx: Tx, userId: string): Promise<SessionUser> {
    const r = await one(tx, sql`select id, tenant_id, name, email, role, brand_ids, locale from users where id = ${userId} and active`);
    if (!r) throw new ApiException(HttpStatus.UNAUTHORIZED, "unauthorized", "sessao invalida");
    return {
      id: r.id,
      tenantId: r.tenant_id,
      name: r.name,
      email: r.email,
      role: r.role as Role,
      permissions: ROLE_PERMISSIONS[r.role as Role] ?? [],
      locale: r.locale as Locale,
      brandIds: r.brand_ids === null ? "all" : (r.brand_ids as string[]),
    };
  }
}
