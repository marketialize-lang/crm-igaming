import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { readFileSync, existsSync } from "node:fs";
import type { KeyObject } from "node:crypto";
import type { SessionUser } from "@crm/shared";
import { DbService, one, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { ApiException } from "../common/http.js";
import { config } from "../config.js";
import { now as clockNow } from "../common/clock.js";
import { PREMIUM_MODULES, loadPublicKey, verifyLicense, type LicensePayload, type Plan, type PremiumModule } from "./license-format.js";
import { VENDOR_PUBLIC_KEY_PEM } from "./public-key.js";

const DAY = 86_400_000;

export interface Entitlement {
  mode: "self_hosted" | "hosted_trial";
  /** demo = sem licenca (so dados de demonstracao). */
  plan: Plan | "demo";
  licensed: boolean;
  /** Sem licenca: so casas de demonstracao, limite de jogadores, sem WhatsApp real. */
  demoOnly: boolean;
  /** Teste/licenca vencidos: somente leitura + exportacao. */
  readOnly: boolean;
  expiresAt: string | null;
  daysLeft: number | null;
  /** Hospedado: quando os dados serao apagados (fim da carencia). */
  purgeAt: string | null;
  maxBrands: number | null;
  modules: PremiumModule[];
  customer: string | null;
  licenseId: string | null;
  /** Motivo quando a licenca instalada nao vale (assinatura, outra instalacao...). */
  licenseError: string | null;
}

export const PLAN_ERRORS = {
  readOnly: "plan_read_only",
  brandLimit: "plan_brand_limit",
  module: "module_not_licensed",
  demo: "plan_demo_only",
} as const;

/**
 * Licenca offline (Ed25519) e plano do tenant.
 *  - self_hosted: a licenca da INSTALACAO vale para todos os tenants dela.
 *  - hosted_trial: cada tenant do cadastro publico tem um prazo de teste configurável, depois somente leitura e exclusao automatica.
 */
@Injectable()
export class LicenseService {
  private readonly log = new Logger("License");
  private publicKey: KeyObject;
  private cache: { at: number; installationId: string; text: string | null; check: ReturnType<typeof verifyLicense> | null } | null = null;

  constructor(private readonly db: DbService, private readonly audit: AuditService) {
    this.publicKey = loadPublicKey(config.licensePublicKeyOverride || VENDOR_PUBLIC_KEY_PEM);
  }

  /** So testes: troca a chave publica. */
  setPublicKeyForTests(pem: string) {
    if (config.isProd) throw new Error("bloqueado em producao");
    this.publicKey = loadPublicKey(pem);
    this.cache = null;
  }

  invalidate() {
    this.cache = null;
  }

  async installationId(): Promise<string> {
    const [r] = await this.db.rawRows<{ id: string }>(sql`select id from installation limit 1`);
    if (!r) throw new Error("instalacao sem ID (rode as migracoes)");
    return r.id;
  }

  private async load() {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.cache;
    const installationId = await this.installationId();
    let text: string | null = null;
    const [row] = await this.db.rawRows<{ key: string }>(sql`select key from license limit 1`);
    if (row?.key) text = row.key;
    else if (config.licenseKey) text = config.licenseKey;
    else if (config.licenseFile && existsSync(config.licenseFile)) text = readFileSync(config.licenseFile, "utf8");
    const check = text ? verifyLicense(text, this.publicKey, installationId, { allowWildcard: !config.isProd }) : null;
    if (check && !check.ok) this.log.warn(`licenca instalada invalida: ${check.reason}`);
    this.cache = { at: Date.now(), installationId, text, check };
    return this.cache;
  }

  private fromLicense(p: LicensePayload | null, err: string | null): Entitlement {
    const now = clockNow().getTime();
    if (!p) {
      return {
        mode: "self_hosted", plan: "demo", licensed: false, demoOnly: true, readOnly: false, expiresAt: null, daysLeft: null, purgeAt: null,
        maxBrands: null, modules: [...PREMIUM_MODULES], customer: null, licenseId: null, licenseError: err,
      };
    }
    const exp = p.expiresAt ? new Date(p.expiresAt).getTime() : null;
    const expired = exp !== null && exp <= now;
    return {
      mode: "self_hosted",
      plan: p.plan,
      licensed: true,
      demoOnly: false,
      readOnly: expired,
      expiresAt: p.expiresAt,
      daysLeft: exp === null ? null : Math.max(0, Math.ceil((exp - now) / DAY)),
      purgeAt: null,
      maxBrands: p.maxBrands,
      modules: p.modules,
      customer: p.customer.name,
      licenseId: p.licenseId,
      licenseError: null,
    };
  }

  async entitlement(tenantId: string): Promise<Entitlement> {
    if (config.deploymentMode === "hosted_trial") {
      const [t] = await this.db.rawRows<{ plan: string; trial_ends_at: Date | null; purge_after: Date | null }>(sql`select * from tenant_plan(${tenantId})`);
      if (t?.plan === "trial") {
        const now = clockNow().getTime();
        const end = t.trial_ends_at?.getTime() ?? now;
        return {
          mode: "hosted_trial", plan: "trial", licensed: true, demoOnly: false, readOnly: end <= now,
          expiresAt: t.trial_ends_at?.toISOString() ?? null, daysLeft: Math.max(0, Math.ceil((end - now) / DAY)),
          purgeAt: t.purge_after?.toISOString() ?? null, maxBrands: 3, modules: [...PREMIUM_MODULES], customer: null, licenseId: null, licenseError: null,
        };
      }
      // Tenant convertido pelo vendedor na instancia hospedada: sem restricoes de teste.
      return {
        mode: "hosted_trial", plan: "unlimited", licensed: true, demoOnly: false, readOnly: false, expiresAt: null, daysLeft: null, purgeAt: null,
        maxBrands: null, modules: [...PREMIUM_MODULES], customer: null, licenseId: null, licenseError: null,
      };
    }
    const c = await this.load();
    if (c.check?.ok) return this.fromLicense(c.check.payload, null);
    return this.fromLicense(null, c.check && !c.check.ok ? c.check.reason : null);
  }

  /** Instala a licenca enviada pelo dono (self_hosted). Recusa licenca invalida ou de outra instalacao. */
  async install(user: SessionUser, text: string, ip?: string): Promise<Entitlement> {
    if (config.deploymentMode !== "self_hosted") throw new ApiException(HttpStatus.FORBIDDEN, "forbidden", "a licenca e gerenciada pelo fornecedor nesta instancia");
    if (user.role !== "owner") throw new ApiException(HttpStatus.FORBIDDEN, "forbidden", "so o dono instala a licenca");
    const installationId = await this.installationId();
    const r = verifyLicense(text, this.publicKey, installationId, { allowWildcard: !config.isProd });
    if (!r.ok) {
      const msg: Record<string, string> = {
        malformed: "texto da licenca invalido",
        bad_signature: "assinatura invalida (licenca alterada ou de outro fornecedor)",
        invalid_payload: "conteudo da licenca invalido",
        wrong_installation: "esta licenca e de outra instalacao",
      };
      throw new ApiException(HttpStatus.BAD_REQUEST, `license_${r.reason}`, msg[r.reason]!);
    }
    const clean = text.trim().replace(/\s+/g, "");
    await this.db.db.execute(sql`
      insert into license (singleton, key, uploaded_by, uploaded_at) values (true, ${clean}, ${user.id}, now())
      on conflict (singleton) do update set key = excluded.key, uploaded_by = excluded.uploaded_by, uploaded_at = now()`);
    await this.db.withTenant(user.tenantId, (tx) =>
      this.audit.log(tx, user.tenantId, user, "license.install", { type: "license", id: r.payload.licenseId }, {
        plan: r.payload.plan, expiresAt: r.payload.expiresAt, maxBrands: r.payload.maxBrands, modules: r.payload.modules,
      }, ip),
    );
    this.invalidate();
    return this.entitlement(user.tenantId);
  }

  // ------------------------------------------------------------------ aplicacao dos limites

  async assertWritable(tenantId: string): Promise<Entitlement> {
    const e = await this.entitlement(tenantId);
    if (e.readOnly) {
      throw new ApiException(HttpStatus.FORBIDDEN, PLAN_ERRORS.readOnly,
        e.mode === "hosted_trial" ? "o periodo de teste terminou: acesso somente leitura e exportacao" : "a licenca venceu: acesso somente leitura e exportacao");
    }
    return e;
  }

  /** Antes de criar/clonar casa: limite do plano (casas de demonstracao nao contam). Devolve se a nova casa sera de demonstracao. */
  async checkNewBrand(tx: Tx, tenantId: string): Promise<{ isDemo: boolean }> {
    const e = await this.assertWritable(tenantId);
    if (e.demoOnly) return { isDemo: true };
    if (e.maxBrands !== null) {
      const c = await one(tx, sql`select count(*)::int as n from brands where not is_demo`);
      if ((c?.n ?? 0) >= e.maxBrands) {
        throw new ApiException(HttpStatus.FORBIDDEN, PLAN_ERRORS.brandLimit, `o plano permite ${e.maxBrands} casa(s); fale com o fornecedor para ampliar`, { maxBrands: e.maxBrands });
      }
    }
    return { isDemo: false };
  }

  /** Modulo premium da licenca. Erro: 403 `module_not_licensed` com `details.module` (e `details.features`, se informado). */
  async assertModule(tenantId: string, module: PremiumModule, opts: { features?: string[]; message?: string } = {}): Promise<void> {
    const e = await this.entitlement(tenantId);
    if (!e.modules.includes(module)) {
      throw new ApiException(HttpStatus.FORBIDDEN, PLAN_ERRORS.module, opts.message ?? `modulo premium nao incluido na licenca: ${module}`,
        { module, ...(opts.features ? { features: opts.features } : {}) });
    }
  }
}
