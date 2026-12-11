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
import { SecurityService } from "../security/security.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { newRecoveryCodes, newTotpSecret, otpauthUrl, verifyTotp } from "./totp.js";

/** Usuario da sessao + estados que limitam o acesso (senha temporaria, 2FA exigido pela politica do tenant). */
/** `twoFactorSetupRequired` vem de SessionUser (@crm/shared); aqui ele e sempre preenchido. */
export type AuthUser = SessionUser & { mustChangePassword: boolean; twoFactorSetupRequired: boolean };

const DUMMY_HASH = "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$5bP0b0V0w7m7l2C3vS2Y8bZrJ8m6m1oK9b7y4h3n2qQ";

export async function hashPassword(pw: string): Promise<string> {
  return hash(pw, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly security: SecurityService,
    private readonly realtime: RealtimeService,
    private readonly crypto: CryptoService,
  ) {}

  async login(email: string, password: string, ip?: string, userAgent?: string, country?: string, totp?: string): Promise<{ token: string; user: AuthUser }> {
    // Bloqueio por conta (falhas de qualquer IP), alem do limite por IP do controller (A1 / M-6).
    await this.security.assertNotLocked(email);
    // F3-6: e-mail e unico POR TENANT; a senha decide qual conta (a mais antiga que confere).
    const cands = await this.db.rawRows<{ id: string; tenant_id: string; password_hash: string; active: boolean }>(
      sql`select * from auth_users_by_email(${email})`,
    );
    // A identidade da Central do Proprietário é reservada à conta global configurada.
    // Se algum registro duplicado tiver sido criado por uma versão antiga, falhe
    // fechado: não permita escolher entre contas de tenants pelo conhecimento da senha.
    const reservedOwnerEmail = !!config.productOwnerAdminEmail
      && email.trim().toLowerCase() === config.productOwnerAdminEmail;
    const ambiguousOwnerIdentity = reservedOwnerEmail && cands.length !== 1;
    let u: (typeof cands)[number] | undefined;
    // Sempre verifica ao menos um hash (mesmo inexistente) para nao vazar por tempo de resposta.
    for (const c of cands.length ? cands : [{ id: "", tenant_id: "", password_hash: DUMMY_HASH, active: false }]) {
      const match = await verify(c.password_hash, password).catch(() => false);
      if (match && c.active && !u && !ambiguousOwnerIdentity) u = c;
    }
    const ok = !!u;
    if (!u || !u.active || !ok) {
      await this.security.loginFailed(email, cands[0] ?? null, ip);
      throw new ApiException(HttpStatus.UNAUTHORIZED, "invalid_credentials", "e-mail ou senha invalidos");
    }
    // Duas etapas (A1 / M-5): com TOTP ligado, a senha sozinha nao basta.
    await this.checkSecondFactor(u.tenant_id, u.id, email, totp, ip);
    await this.security.loginSucceeded(email);
    const token = CryptoService.randomToken(32);
    const expires = new Date(Date.now() + config.sessionTtlHours * 3_600_000);
    return this.db.withTenant(u.tenant_id, async (tx) => {
      await tx.execute(sql`
        insert into sessions (tenant_id, user_id, token_hash, expires_at, ip, user_agent)
        values (${u.tenant_id}, ${u.id}, ${CryptoService.sha256(token)}, ${expires}, ${ip ?? null}, ${userAgent?.slice(0, 500) ?? null})`);
      const user = await this.loadUser(tx, u.id);
      await this.audit.log(tx, u.tenant_id, user, "auth.login", { type: "user", id: u.id }, { country: country ?? null }, ip);
      await this.security.recordLogin(tx, user, ip, country, userAgent);
      return { token, user };
    });
  }

  /** Sessao nova sem senha (so apos verificacao por e-mail no cadastro do teste gratis). */
  async createSession(tenantId: string, userId: string, ip?: string, userAgent?: string): Promise<string> {
    const token = CryptoService.randomToken(32);
    const expires = new Date(Date.now() + config.sessionTtlHours * 3_600_000);
    await this.db.withTenant(tenantId, async (tx) => {
      await tx.execute(sql`
        insert into sessions (tenant_id, user_id, token_hash, expires_at, ip, user_agent)
        values (${tenantId}, ${userId}, ${CryptoService.sha256(token)}, ${expires}, ${ip ?? null}, ${userAgent?.slice(0, 500) ?? null})`);
      await this.audit.log(tx, tenantId, { id: userId, name: "" }, "auth.login", { type: "user", id: userId }, { via: "trial_verify" }, ip);
    });
    return token;
  }

  /** Troca de senha: exige a atual, derruba as outras sessoes, audita (A1 / M-5). */
  async changePassword(user: SessionUser, sessionId: string, current: string, next: string, ip?: string): Promise<void> {
    if (next.length < 10) throw new ApiException(HttpStatus.BAD_REQUEST, "weak_password", "a nova senha precisa ter pelo menos 10 caracteres");
    if (next === current) throw new ApiException(HttpStatus.BAD_REQUEST, "same_password", "a nova senha deve ser diferente da atual");
    const u = await this.passwordHashOf(user);
    const ok = u ? await verify(u.password_hash, current).catch(() => false) : false;
    if (!ok) {
      await this.security.loginFailed(user.email, { id: user.id, tenant_id: user.tenantId }, ip);
      throw new ApiException(HttpStatus.UNAUTHORIZED, "invalid_credentials", "senha atual incorreta");
    }
    const hashed = await hashPassword(next);
    await this.db.withTenant(user.tenantId, async (tx) => {
      await tx.execute(sql`update users set password_hash = ${hashed}, must_change_password = false where id = ${user.id}`);
      await tx.execute(sql`delete from sessions where user_id = ${user.id} and id <> ${sessionId}`);
      await this.audit.log(tx, user.tenantId, user, "auth.password_changed", { type: "user", id: user.id }, {}, ip);
    });
    this.realtime.disconnectUser(user.id, sessionId);
  }

  /** Hash da senha do PROPRIO usuario (por id; o e-mail pode existir em outro tenant). */
  private async passwordHashOf(user: SessionUser): Promise<{ password_hash: string } | undefined> {
    return (await this.db.withTenant(user.tenantId, (tx) => one(tx, sql`select password_hash from users where id = ${user.id} and active`))) as { password_hash: string } | undefined;
  }

  /** Senha + codigo atual (2FA ligado): exigidos para trocar/desligar o 2FA (F3-8). */
  private async assertPasswordAndCode(user: SessionUser, password: string | undefined, code: string | undefined, ip?: string) {
    const u = await this.passwordHashOf(user);
    const ok = u && password ? await verify(u.password_hash, password).catch(() => false) : false;
    if (!ok) {
      await this.security.loginFailed(user.email, { id: user.id, tenant_id: user.tenantId }, ip);
      throw new ApiException(HttpStatus.UNAUTHORIZED, "invalid_credentials", "senha atual incorreta");
    }
    await this.checkSecondFactor(user.tenantId, user.id, user.email, code, ip);
  }

  private async checkSecondFactor(tenantId: string, userId: string, email: string, code: string | undefined, ip?: string): Promise<void> {
    const r = await this.db.withTenant(tenantId, (tx) =>
      one(tx, sql`select totp_secret_enc, totp_enabled_at, totp_last_step, totp_recovery from users where id = ${userId}`));
    if (!r?.totp_enabled_at) return;
    if (!code) throw new ApiException(HttpStatus.UNAUTHORIZED, "totp_required", "informe o codigo do aplicativo autenticador");
    const c = code.trim().toLowerCase();
    if (/^[a-z0-9]{4}-[a-z0-9]{4}$/.test(c)) {
      const h = CryptoService.sha256(c);
      // F3-12: consumo atomico (duas requisicoes paralelas com o mesmo codigo: so uma passa).
      const used = await this.db.withTenant(tenantId, (tx) => one(tx, sql`
        update users set totp_recovery = array_remove(totp_recovery, ${h}) where id = ${userId} and ${h} = any(totp_recovery) returning id`));
      if (used) {
        await this.db.withTenant(tenantId, (tx) => this.audit.log(tx, tenantId, null, "auth.2fa_recovery_used", { type: "user", id: userId }, {}, ip));
        return;
      }
    } else {
      const step = verifyTotp(this.crypto.decrypt(r.totp_secret_enc), c, { lastStep: r.totp_last_step === null ? null : Number(r.totp_last_step) });
      if (step !== null) {
        const fresh = await this.db.withTenant(tenantId, (tx) => one(tx, sql`
          update users set totp_last_step = ${step} where id = ${userId} and (totp_last_step is null or totp_last_step < ${step}) returning id`));
        if (fresh) return;
      }
    }
    await this.security.loginFailed(email, { id: userId, tenant_id: tenantId }, ip);
    throw new ApiException(HttpStatus.UNAUTHORIZED, "invalid_totp", "codigo de verificacao invalido");
  }

  /**
   * Passo 1 do 2FA: gera o segredo (pendente ate confirmar com um codigo).
   * F3-8: com 2FA JA ligado (troca de aparelho), exige a senha e o codigo atual — um cookie roubado nao troca o 2FA.
   */
  async setup2fa(user: SessionUser, b: { password?: string; code?: string } = {}, ip?: string): Promise<{ secret: string; otpauthUrl: string }> {
    const cur = await this.db.withTenant(user.tenantId, (tx) => one(tx, sql`select totp_enabled_at from users where id = ${user.id}`));
    if (cur?.totp_enabled_at) {
      if (!b.password || !b.code) throw new ApiException(HttpStatus.UNAUTHORIZED, "reauth_required", "2FA ja ligado: informe a senha e o codigo atual para trocar");
      await this.assertPasswordAndCode(user, b.password, b.code, ip);
    }
    const secret = newTotpSecret();
    await this.db.withTenant(user.tenantId, (tx) =>
      tx.execute(sql`update users set totp_pending_enc = ${this.crypto.encrypt(secret)} where id = ${user.id}`));
    return { secret, otpauthUrl: otpauthUrl(secret, user.email) };
  }

  /**
   * Passo 2: confirma com o codigo do aplicativo, liga e devolve os codigos de recuperacao (mostrados uma vez).
   * F3-8: com 2FA ja ligado exige tambem a senha; ao ligar/trocar, derruba as OUTRAS sessoes (HTTP e WebSocket).
   */
  async enable2fa(user: SessionUser, code: string, ip?: string, sessionId?: string, password?: string): Promise<{ recoveryCodes: string[] }> {
    const cur = await this.db.withTenant(user.tenantId, (tx) => one(tx, sql`select totp_enabled_at from users where id = ${user.id}`));
    const replacing = !!cur?.totp_enabled_at;
    if (replacing) {
      const u = await this.passwordHashOf(user);
      if (!password || !u || !(await verify(u.password_hash, password).catch(() => false))) {
        await this.security.loginFailed(user.email, { id: user.id, tenant_id: user.tenantId }, ip);
        throw new ApiException(HttpStatus.UNAUTHORIZED, "reauth_required", "2FA ja ligado: informe a senha para confirmar a troca");
      }
    }
    const res = await this.db.withTenant(user.tenantId, async (tx) => {
      const r = await one(tx, sql`select totp_pending_enc from users where id = ${user.id}`);
      if (!r?.totp_pending_enc) throw new ApiException(HttpStatus.BAD_REQUEST, "totp_setup_required", "comece pelo /auth/2fa/setup");
      const secret = this.crypto.decrypt(r.totp_pending_enc);
      const step = verifyTotp(secret, code.trim());
      if (step === null) throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_totp", "codigo de verificacao invalido");
      const codes = newRecoveryCodes();
      await tx.execute(sql`
        update users set totp_secret_enc = ${r.totp_pending_enc}, totp_pending_enc = null, totp_enabled_at = now(), totp_last_step = ${step},
               totp_recovery = ${sql.param(codes.map((c) => CryptoService.sha256(c)))}::text[]
        where id = ${user.id}`);
      await tx.execute(sql`delete from sessions where user_id = ${user.id} ${sessionId ? sql`and id <> ${sessionId}` : sql``}`);
      await this.audit.log(tx, user.tenantId, user, replacing ? "auth.2fa_reset" : "auth.2fa_enabled", { type: "user", id: user.id }, {}, ip);
      return { recoveryCodes: codes };
    });
    this.realtime.disconnectUser(user.id, sessionId);
    return res;
  }

  /** Desligar exige senha + codigo atual (ou de recuperacao). */
  async disable2fa(user: SessionUser, password: string, code: string, ip?: string): Promise<void> {
    if (user.role === "owner" || user.role === "admin") {
      const t = await this.db.withTenant(user.tenantId, (tx) =>
        one(tx, sql`select coalesce((settings->'security'->>'require2faForAdmins')::boolean, false) as req from tenants where id = ${user.tenantId}`));
      if (t?.req) throw new ApiException(HttpStatus.FORBIDDEN, "2fa_required_by_policy", "a politica da empresa exige 2FA para dono e admin");
    }
    const u = await this.passwordHashOf(user);
    const ok = u ? await verify(u.password_hash, password).catch(() => false) : false;
    if (!ok) {
      await this.security.loginFailed(user.email, { id: user.id, tenant_id: user.tenantId }, ip);
      throw new ApiException(HttpStatus.UNAUTHORIZED, "invalid_credentials", "senha atual incorreta");
    }
    await this.checkSecondFactor(user.tenantId, user.id, user.email, code, ip);
    await this.db.withTenant(user.tenantId, async (tx) => {
      await tx.execute(sql`update users set totp_secret_enc = null, totp_pending_enc = null, totp_enabled_at = null, totp_recovery = '{}' where id = ${user.id}`);
      await this.audit.log(tx, user.tenantId, user, "auth.2fa_disabled", { type: "user", id: user.id }, {}, ip);
    });
  }

  async resolveSession(token: string): Promise<{ user: AuthUser; sessionId: string } | null> {
    // B-5: alem das 12h absolutas, expira por inatividade (SESSION_IDLE_MINUTES, padrao 120; 0 = desligado).
    const [s] = await this.db.rawRows<{ session_id: string; user_id: string; tenant_id: string; last_seen_at: Date }>(
      sql`select * from auth_session_active(${CryptoService.sha256(token)}, ${config.sessionIdleMinutes})`,
    );
    if (!s) return null;
    const user = await this.db.withTenant(s.tenant_id, async (tx) => {
      if (Date.now() - new Date(s.last_seen_at).getTime() > 60_000) await tx.execute(sql`update sessions set last_seen_at = now() where id = ${s.session_id}`);
      return this.loadUser(tx, s.user_id);
    });
    if (config.productOwnerAdminEmail && user.role === "owner"
      && user.email.trim().toLowerCase() === config.productOwnerAdminEmail) {
      const principals = await this.db.rawRows<{ id: string }>(sql`select id from auth_users_by_email(${config.productOwnerAdminEmail})`);
      if (principals.length !== 1 || principals[0]?.id !== user.id) return null;
    }
    return { user, sessionId: s.session_id };
  }

  async logout(user: SessionUser, sessionId: string): Promise<void> {
    await this.db.withTenant(user.tenantId, async (tx) => {
      await tx.execute(sql`delete from sessions where id = ${sessionId}`);
      await this.audit.log(tx, user.tenantId, user, "auth.logout", { type: "user", id: user.id });
    });
    this.realtime.disconnectSession(sessionId);
  }

  async updateMe(user: SessionUser, patch: { locale?: Locale; name?: string }): Promise<SessionUser> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await tx.execute(sql`
        update users set locale = coalesce(${patch.locale ?? null}, locale), name = coalesce(${patch.name ?? null}, name)
        where id = ${user.id}`);
      return this.loadUser(tx, user.id);
    });
  }

  async loadUser(tx: Tx, userId: string): Promise<AuthUser> {
    const r = await one(tx, sql`
      select u.id, u.tenant_id, u.name, u.email, u.role, u.brand_ids, u.locale, u.timezone, u.must_change_password, u.totp_enabled_at, t.base_currency,
             coalesce((t.settings->'security'->>'require2faForAdmins')::boolean, false) as require_2fa
      from users u join tenants t on t.id = u.tenant_id where u.id = ${userId} and u.active`);
    if (!r) throw new ApiException(HttpStatus.UNAUTHORIZED, "unauthorized", "sessao invalida");
    return {
      id: r.id,
      tenantId: r.tenant_id,
      name: r.name,
      email: r.email,
      role: r.role as Role,
      // Inclui as permissoes da Fase 4 que ainda nao estao no tipo do shared (pedido ao shared).
      permissions: [...(ROLE_PERMISSIONS[r.role as Role] ?? [])] as SessionUser["permissions"],
      locale: r.locale as Locale,
      brandIds: r.brand_ids === null ? "all" : (r.brand_ids as string[]),
      timezone: r.timezone ?? undefined,
      baseCurrency: r.base_currency ?? "USD",
      mustChangePassword: !!r.must_change_password,
      twoFactorEnabled: !!r.totp_enabled_at,
      twoFactorSetupRequired: !r.totp_enabled_at && !!r.require_2fa && (r.role === "owner" || r.role === "admin"),
    } satisfies AuthUser;
  }
}
