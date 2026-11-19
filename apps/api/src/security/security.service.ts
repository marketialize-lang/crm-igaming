import { HttpStatus, Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { Redis } from "ioredis";
import { randomBytes } from "node:crypto";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { tenantSettings } from "../common/tenant-settings.js";
import { ApiException } from "../common/http.js";
import { config } from "../config.js";

const FIRST_NAMES = ["Lucas", "Mariana", "Rafael", "Camila", "Diego", "Larissa", "Thiago", "Juliana", "Bruno", "Patricia", "Arjun", "Mei", "Joy", "Kenji"];
const LAST_NAMES = ["Moreira", "Teixeira", "Barros", "Cardoso", "Rocha", "Pinto", "Freitas", "Reyes", "Santos", "Lim", "Sharma", "Chen"];

/**
 * Protecoes de seguranca (A1 rodadas 1 e 2):
 *  - bloqueio por conta apos falhas de login (alem do limite por IP)
 *  - alerta de login de IP/pais novo
 *  - alerta de chave de API usada a partir de IP novo
 *  - limite de celulares revelados por hora/dia por usuario
 *  - contatos-isca unicos em cada exportacao (rastreio de vazamento)
 */
@Injectable()
export class SecurityService implements OnModuleDestroy {
  private readonly log = new Logger("Security");
  private redis: Redis | null = null;
  private memFails = new Map<string, number[]>();
  private seenKeyIps = new Map<string, number>(); // key|ip -> ultima gravacao (ms)

  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly realtime: RealtimeService) {}

  async onModuleDestroy() {
    await this.redis?.quit().catch(() => undefined);
  }

  private r(): Redis | null {
    if (config.inlineQueue) return null;
    if (!this.redis) {
      this.redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2, enableOfflineQueue: true });
      this.redis.on("error", (e) => this.log.warn(`redis: ${e.message}`));
    }
    return this.redis;
  }

  // ------------------------------------------------------------- login
  readonly maxFailures = Number(process.env.LOGIN_MAX_FAILURES ?? 10);
  readonly lockMinutes = Number(process.env.LOGIN_LOCK_MINUTES ?? 15);

  private failKey(email: string) {
    return `crm:login-fail:${email.toLowerCase()}`;
  }

  /** Conta bloqueada? (10 falhas em 15 min por e-mail, de qualquer IP). */
  async assertNotLocked(email: string): Promise<void> {
    const n = await this.failureCount(email);
    if (n >= this.maxFailures) {
      throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "account_locked", `conta bloqueada por ${this.lockMinutes} min apos tentativas erradas`);
    }
  }

  private async failureCount(email: string): Promise<number> {
    const r = this.r();
    if (r) return Number((await r.get(this.failKey(email)).catch(() => "0")) ?? 0);
    const now = Date.now();
    const arr = (this.memFails.get(email.toLowerCase()) ?? []).filter((t) => now - t < this.lockMinutes * 60_000);
    this.memFails.set(email.toLowerCase(), arr);
    return arr.length;
  }

  /** Registra falha; ao atingir o limite, audita e alerta o dono (se a conta existir). */
  async loginFailed(email: string, user: { id: string; tenant_id: string } | null, ip?: string): Promise<void> {
    let n: number;
    const r = this.r();
    if (r) {
      n = await r.incr(this.failKey(email)).catch(() => 0);
      if (n === 1) await r.expire(this.failKey(email), this.lockMinutes * 60).catch(() => undefined);
    } else {
      const arr = this.memFails.get(email.toLowerCase()) ?? [];
      arr.push(Date.now());
      this.memFails.set(email.toLowerCase(), arr);
      n = arr.length;
    }
    if (n === this.maxFailures && user) {
      await this.db.withTenant(user.tenant_id, (tx) =>
        this.audit.log(tx, user.tenant_id, null, "security.account_locked", { type: "user", id: user.id }, { failures: n, ip }, ip),
      );
      this.realtime.emitAdmins(user.tenant_id, { type: "audit.alert", action: "security.account_locked", by: email, at: new Date().toISOString() });
    }
  }

  async loginSucceeded(email: string): Promise<void> {
    const r = this.r();
    if (r) await r.del(this.failKey(email)).catch(() => undefined);
    else this.memFails.delete(email.toLowerCase());
  }

  /** Alerta de login de IP ou pais novo (dentro da transacao do login). */
  async recordLogin(tx: Tx, user: SessionUser, ip?: string, country?: string, userAgent?: string): Promise<void> {
    const prev = await one(tx, sql`
      select count(*)::int as n,
             bool_or(ip = ${ip ?? ""}) as seen_ip,
             bool_or(country = ${country ?? ""}) as seen_country
      from user_logins where user_id = ${user.id}`);
    if (prev && prev.n > 0) {
      const alerts: string[] = [];
      if (ip && !prev.seen_ip) alerts.push("security.login_new_ip");
      if (country && !prev.seen_country) alerts.push("security.login_new_country");
      for (const a of alerts) {
        await this.audit.log(tx, user.tenantId, user, a, { type: "user", id: user.id }, { ip, country }, ip);
        this.realtime.emitAdmins(user.tenantId, { type: "audit.alert", action: a, by: user.name, at: new Date().toISOString() });
      }
    }
    await tx.execute(sql`
      insert into user_logins (tenant_id, user_id, ip, country, user_agent)
      values (${user.tenantId}, ${user.id}, ${ip ?? null}, ${country ?? null}, ${userAgent?.slice(0, 300) ?? null})`);
  }

  // ------------------------------------------------------------- chave de API usada de IP novo
  async onApiKeyUsed(tenantId: string, brandId: string, keyId: string, ip: string): Promise<void> {
    const k = `${keyId}|${ip}`;
    const last = this.seenKeyIps.get(k);
    if (last && Date.now() - last < 5 * 60_000) return; // ja visto ha pouco: nao grava de novo
    this.seenKeyIps.set(k, Date.now());
    if (this.seenKeyIps.size > 50_000) this.seenKeyIps.clear();
    await this.db.withTenant(tenantId, async (tx) => {
      const r = await one(tx, sql`
        insert into api_key_ips (tenant_id, key_id, ip) values (${tenantId}, ${keyId}, ${ip})
        on conflict (key_id, ip) do update set last_seen = now(), hits = api_key_ips.hits + 1
        returning (xmax = 0) as inserted`);
      if (r?.inserted) {
        const others = await one(tx, sql`select count(*)::int as n from api_key_ips where key_id = ${keyId} and ip <> ${ip}`);
        if ((others?.n ?? 0) > 0) {
          await this.audit.log(tx, tenantId, null, "security.apikey_new_ip", { type: "api_key", id: keyId }, { brandId, ip }, ip);
          this.realtime.emitAdmins(tenantId, { type: "audit.alert", action: "security.apikey_new_ip", by: ip, at: new Date().toISOString() });
        }
      }
    });
  }

  // ------------------------------------------------------------- limite de celulares revelados
  async assertPhoneRevealAllowed(tx: Tx, user: SessionUser, ip?: string): Promise<void> {
    const s = (await tenantSettings(tx, user.tenantId)).security;
    const c = await one(tx, sql`
      select count(*) filter (where at > now() - interval '1 hour')::int as h,
             count(*) filter (where at > now() - interval '1 day')::int as d
      from audit_log where user_id = ${user.id} and action = 'player.phone_revealed' and at > now() - interval '1 day'`);
    if ((c?.h ?? 0) >= s.phoneRevealPerHour || (c?.d ?? 0) >= s.phoneRevealPerDay) {
      // Transacao propria: o bloqueio fica registrado mesmo com o erro desfazendo a transacao da requisicao.
      await this.db.withTenant(user.tenantId, (t2) =>
        this.audit.log(t2, user.tenantId, user, "security.phone_reveal_blocked", { type: "user", id: user.id }, { lastHour: c?.h, lastDay: c?.d }, ip),
      );
      this.realtime.emitAdmins(user.tenantId, { type: "audit.alert", action: "security.phone_reveal_blocked", by: user.name, at: new Date().toISOString() });
      throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "phone_reveal_limit", "limite de celulares visualizados atingido; o dono foi avisado");
    }
  }

  // ------------------------------------------------------------- contatos-isca
  /** Cria o registro da exportacao e 3 contatos-isca unicos dela. */
  async createExportDecoys(
    tx: Tx,
    user: SessionUser,
    rowCount: number,
    filters: unknown,
    ip?: string,
  ): Promise<{ exportId: string; decoys: { name: string; phone: string; email: string | null; externalId: string }[] }> {
    const s = (await tenantSettings(tx, user.tenantId)).security;
    const exp = await one(tx, sql`
      insert into exports (tenant_id, user_id, user_name, row_count, filters, ip)
      values (${user.tenantId}, ${user.id}, ${user.name}, ${rowCount}, ${JSON.stringify(filters ?? {})}::jsonb, ${ip ?? null})
      returning id`);
    const decoys = [];
    const pool = [...s.decoyPhones];
    for (let i = 0; i < 3; i++) {
      const tag = randomBytes(4).toString("hex");
      const name = `${FIRST_NAMES[randomBytes(1)[0]! % FIRST_NAMES.length]} ${LAST_NAMES[randomBytes(1)[0]! % LAST_NAMES.length]}`;
      // Numeros controlados pela casa (configurados) ou faixa ficticia reservada (+1 555-01xx).
      const phone = pool.length ? pool.splice(randomBytes(1)[0]! % pool.length, 1)[0]! : `+1555010${String(randomBytes(1)[0]! % 100).padStart(2, "0")}`;
      const email = s.decoyEmailDomain ? `contato+${tag}@${s.decoyEmailDomain}` : null;
      const externalId = `u${randomBytes(5).readUIntBE(0, 5)}`;
      await tx.execute(sql`
        insert into export_decoys (tenant_id, export_id, name, phone, email, external_id)
        values (${user.tenantId}, ${exp!.id}, ${name}, ${phone}, ${email}, ${externalId})`);
      decoys.push({ name, phone, email, externalId });
    }
    return { exportId: exp!.id, decoys };
  }

  /** Localiza de qual exportacao veio um contato-isca. */
  async lookupDecoy(user: SessionUser, q: { phone?: string; externalId?: string; email?: string; name?: string }) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const conds = [];
      if (q.phone) conds.push(sql`d.phone = ${q.phone}`);
      if (q.externalId) conds.push(sql`d.external_id = ${q.externalId}`);
      if (q.email) conds.push(sql`d.email = ${q.email.toLowerCase()}`);
      if (q.name) conds.push(sql`d.name ilike ${q.name}`);
      if (!conds.length) return [];
      const r = await rows(tx, sql`
        select d.name, d.phone, d.email, d.external_id, e.id as export_id, e.user_id, e.user_name, e.at, e.row_count, e.ip
        from export_decoys d join exports e on e.id = d.export_id
        where ${sql.join(conds, sql` or `)} order by e.at desc limit 50`);
      await this.audit.log(tx, user.tenantId, user, "security.decoy_lookup", { type: "export" }, { query: q, matches: r.length });
      return r.map((x) => ({
        exportId: x.export_id, exportedBy: { id: x.user_id, name: x.user_name }, exportedAt: x.at?.toISOString?.() ?? x.at,
        rowCount: x.row_count, ip: x.ip, decoy: { name: x.name, phone: x.phone, email: x.email, externalId: x.external_id },
      }));
    });
  }
}
