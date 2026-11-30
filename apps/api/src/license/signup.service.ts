import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { LOCALES, type SessionUser } from "@crm/shared";
import { DbService, one } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { AuditService } from "../audit/audit.service.js";
import { MailService } from "../common/mail.service.js";
import { ApiException } from "../common/http.js";
import { hashPassword } from "../auth/auth.service.js";
import { ROLE_PERMISSIONS } from "../auth/permissions.js";
import { BrandsService } from "../brands/brands.service.js";
import { IntegrationsService } from "../integrations/integrations.service.js";
import { IngestService } from "../ingest/ingest.service.js";
import { config } from "../config.js";
import { now as clockNow } from "../common/clock.js";
import { buildSampleEvents } from "./sample-data.js";
import { trialMail } from "./trial-mail.js";
import { SAMPLE_KEY_NAME } from "./trial.service.js";

import { COUNTRY_DEFAULTS } from "../common/countries.js";

export const signupSchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(10).max(200),
  country: z.string().length(2).transform((c) => c.toUpperCase()),
  currency: z.string().regex(/^[A-Z0-9]{3,10}$/),
  timezone: z.string().min(1).max(64).refine((tz) => {
    try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
  }, "fuso horario IANA invalido"),
  locale: z.enum(LOCALES),
  /** "sample" = comecar com dados de exemplo; "connect" = conectar minha casa (gera chave de API). */
  starter: z.enum(["sample", "connect"]),
  acceptTerms: z.literal(true),
  /** Ciente de que, no teste hospedado, os dados ficam no servidor do fornecedor. */
  acknowledgeHostedData: z.literal(true),
});
/**
 * Formato de docs/OPERACAO-TRIAL.md §8 para POST /trial/signup: `{ name, email, company, country, locale, acceptTerms, password }`.
 * Moeda/fuso saem do pais quando nao vierem; inicio padrao "sample"; o aceite dos termos inclui o aviso de dados hospedados.
 */
export const trialSignupSchema = z
  .object({
    company: z.string().trim().min(2).max(120).optional(),
    companyName: z.string().trim().min(2).max(120).optional(),
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().toLowerCase().email().max(254),
    password: z.string().min(10).max(200),
    country: z.string().length(2).transform((c) => c.toUpperCase()),
    currency: z.string().regex(/^[A-Z0-9]{3,10}$/).optional(),
    timezone: z.string().min(1).max(64).optional(),
    locale: z.enum(LOCALES),
    starter: z.enum(["sample", "connect"]).default("sample"),
    acceptTerms: z.literal(true),
    acknowledgeHostedData: z.literal(true).optional(),
  })
  .transform((b, ctx) => {
    const companyName = b.companyName ?? b.company;
    if (!companyName) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["company"], message: "informe a empresa" });
      return z.NEVER;
    }
    const d = COUNTRY_DEFAULTS[b.country] ?? { currency: "USD", timezone: "UTC" };
    return {
      companyName, name: b.name, email: b.email, password: b.password, country: b.country,
      currency: b.currency ?? d.currency, timezone: b.timezone ?? d.timezone, locale: b.locale, starter: b.starter,
      acceptTerms: true as const, acknowledgeHostedData: true as const,
    };
  })
  .pipe(signupSchema);

export const verifySchema = z.object({ email: z.string().trim().toLowerCase().email().max(254), code: z.string().regex(/^\d{6}$/) });

/** Avisos exibidos no cadastro (o painel mostra; a API devolve para ficar registrado no aceite). */
export function hostedTrialNotice() {
  const { trialDays, trialGraceDays } = config;
  return {
    "pt-BR": `No teste hospedado os dados ficam no servidor do fornecedor. Para dados reais de jogadores, recomendamos o teste no seu proprio servidor (licenca de teste instalada la). O teste dura ${trialDays} dias; depois o acesso fica somente leitura por mais ${trialGraceDays} dias para exportar seus dados e entao tudo e apagado automaticamente.`,
    en: `In the hosted trial your data is stored on the vendor's server. For real player data we recommend the trial on your own server (trial license installed there). The trial lasts ${trialDays} days; afterwards access is read-only for ${trialGraceDays} more days so you can export your data, then everything is deleted automatically.`,
    es: `En la prueba alojada los datos quedan en el servidor del proveedor. Para datos reales de jugadores, recomendamos hacer la prueba en su propio servidor (licencia de prueba instalada allí). La prueba dura ${trialDays} días; después el acceso queda en solo lectura por otros ${trialGraceDays} días para exportar sus datos y luego se borra todo automáticamente.`,
    "zh-CN": `托管试用期间，数据存放在供应商的服务器上。如需使用真实会员数据，建议在您自己的服务器上试用（在本地安装试用许可证）。试用期 ${trialDays} 天；到期后再保留 ${trialGraceDays} 天只读权限供您导出数据，之后全部数据将自动删除。`,
  };
}

/** Provedores gratuitos: o limite por dominio nao se aplica (so por e-mail e IP). */
const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "proton.me", "protonmail.com", "qq.com", "163.com", "126.com", "foxmail.com", "uol.com.br", "bol.com.br", "yandex.com", "mail.ru"]);
/** Descartaveis: recusados. */
const DISPOSABLE = new Set(["mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com", "temp-mail.org", "yopmail.com", "trashmail.com", "sharklasers.com", "getnada.com", "maildrop.cc", "dispostable.com", "throwawaymail.com"]);

const CODE_TTL_MIN = 15;
const MAX_ATTEMPTS = 5;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");


/** Cadastro publico do teste gratis (somente DEPLOYMENT_MODE=hosted_trial). */
@Injectable()
export class SignupService {
  private readonly log = new Logger("Signup");

  constructor(
    private readonly db: DbService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly brands: BrandsService,
    private readonly integrations: IntegrationsService,
    private readonly ingest: IngestService,
  ) {}

  private assertHosted() {
    if (config.deploymentMode !== "hosted_trial") throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "cadastro de teste indisponivel nesta instalacao");
  }

  /** Passo 1: valida, aplica limites anti-abuso e envia o codigo. Resposta igual exista ou nao a conta (sem enumeracao). */
  async start(body: z.infer<typeof signupSchema>, ip?: string): Promise<{ status: "code_sent"; expiresInMinutes: number; notice: string }> {
    this.assertHosted();
    const domain = body.email.split("@")[1]!;
    if (DISPOSABLE.has(domain)) throw new ApiException(HttpStatus.BAD_REQUEST, "disposable_email", "use um e-mail permanente da empresa");
    const [c] = await this.db.rawRows<{ ip_n: number; email_n: number; domain_n: number }>(sql`
      select count(*) filter (where ip = ${ip ?? ""})::int as ip_n,
             count(*) filter (where email = ${body.email})::int as email_n,
             count(*) filter (where email_domain = ${domain} and verified_at is not null)::int as domain_n
      from signups where created_at > now() - interval '24 hours'`);
    if ((c?.ip_n ?? 0) >= config.signupPerIpPerDay) throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "signup_ip_limit", "muitos cadastros deste endereco hoje; tente amanha");
    if ((c?.email_n ?? 0) >= 3) throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "signup_email_limit", "muitos codigos para este e-mail; tente mais tarde");
    if (!FREE_MAIL.has(domain) && (c?.domain_n ?? 0) >= config.signupPerDomainPerDay) {
      throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "signup_domain_limit", "muitos testes para esta empresa hoje; fale com o fornecedor");
    }
    // Teto da instancia: testes novos (verificados) nas ultimas 24h.
    const [g] = await this.db.rawRows<{ n: number }>(sql`select count(*)::int as n from signups where verified_at > now() - interval '24 hours'`);
    if ((g?.n ?? 0) >= config.trialMaxSignupsPerDay) throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "signup_daily_limit", "limite de testes gratis de hoje atingido; tente amanha");
    // F3-6: um usuario com este e-mail em OUTRO tenant (ex.: criado por POST /users) nao bloqueia nem e revelado:
    // o e-mail e unico por tenant. Vale so "1 teste por e-mail" (cadastros verificados).
    const exists = false;
    // 1 teste por e-mail (inclusive depois de apagado): mesma resposta, o e-mail explica.
    const [used] = exists ? [] : await this.db.rawRows(sql`select 1 from signups where email = ${body.email} and verified_at is not null limit 1`);
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const data = { ...body, password: undefined, passwordHash: await hashPassword(body.password), ip: ip ?? null };
    const [row] = await this.db.rawRows<{ id: string }>(sql`
      insert into signups (email, email_domain, ip, data_enc, code_hash, expires_at, company, contact_name, country, locale, starter)
      values (${body.email}, ${domain}, ${ip ?? null}, ${this.crypto.encrypt(JSON.stringify(data))}, 'pendente',
              now() + make_interval(mins => ${CODE_TTL_MIN}), ${body.companyName}, ${body.name}, ${body.country}, ${body.locale}, ${body.starter})
      returning id`);
    await this.db.db.execute(sql`update signups set code_hash = ${sha(row!.id + ":" + code)} where id = ${row!.id}`);
    const lang = body.locale;
    if (exists) {
      // Ja existe conta: nao revela na resposta; avisa o dono por e-mail.
      await this.mail.send(trialMail("account_exists", body.email, lang));
    } else if (used) {
      await this.db.db.execute(sql`update signups set expires_at = now() where id = ${row!.id}`);
      await this.mail.send(trialMail("already_used", body.email, lang));
    } else {
      await this.mail.send(trialMail("code", body.email, lang, { code, minutes: CODE_TTL_MIN }));
    }
    return { status: "code_sent", expiresInMinutes: CODE_TTL_MIN, notice: hostedTrialNotice()[lang] };
  }

  /** Passo 2: confere o codigo e cria o tenant de teste, o dono e a casa inicial. */
  async verify(b: z.infer<typeof verifySchema>): Promise<{
    tenantId: string;
    userId: string;
    brandId: string;
    trialEndsAt: string;
    starter: "sample" | "connect";
    sampleEvents?: number;
    apiKey?: { publicKey: string; secret: string; webhookUrl: string };
  }> {
    this.assertHosted();
    const [s] = await this.db.rawRows<{ id: string; data_enc: string; code_hash: string; attempts: number; expires_at: Date; verified_at: Date | null }>(sql`
      select * from signups where email = ${b.email} and verified_at is null order by created_at desc limit 1`);
    const invalid = () => new ApiException(HttpStatus.BAD_REQUEST, "invalid_code", "codigo invalido ou expirado");
    if (!s || s.expires_at.getTime() < Date.now()) throw invalid();
    // F3-7: a tentativa e CONTADA (atomicamente, com teto) ANTES de comparar o codigo: corridas paralelas nao furam o limite.
    const [slot] = await this.db.rawRows<{ attempts: number }>(sql`
      update signups set attempts = attempts + 1 where id = ${s.id} and attempts < ${MAX_ATTEMPTS} returning attempts`);
    if (!slot) throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "too_many_attempts", "muitas tentativas; peca um novo codigo");
    const expected = Buffer.from(s.code_hash);
    const given = Buffer.from(sha(s.id + ":" + b.code));
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw invalid();
    // Codigo certo: consome o cadastro uma vez so (duas verificacoes paralelas com o codigo certo nao criam 2 tenants).
    const [claim] = await this.db.rawRows(sql`update signups set code_hash = 'usado' where id = ${s.id} and code_hash = ${s.code_hash} returning id`);
    if (!claim) throw invalid();
    const data = JSON.parse(this.crypto.decrypt(s.data_enc)) as Omit<z.infer<typeof signupSchema>, "password"> & { passwordHash: string; ip: string | null };
    const [exists] = await this.db.rawRows(sql`select 1 from signups where email = ${data.email} and verified_at is not null and id <> ${s.id} limit 1`);
    const [g] = await this.db.rawRows<{ n: number }>(sql`select count(*)::int as n from signups where verified_at > now() - interval '24 hours'`);
    if ((g?.n ?? 0) >= config.trialMaxSignupsPerDay) throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "signup_daily_limit", "limite de testes gratis de hoje atingido; tente amanha");
    if (exists) throw new ApiException(HttpStatus.CONFLICT, "email_taken", "este e-mail ja usou o teste gratis; faca login");

    const [t] = await this.db.rawRows<{ id: string }>(sql`
      select create_trial_tenant(${data.companyName}, ${data.currency}, ${config.trialDays}, ${config.trialGraceDays}) as id`);
    const tenantId = t!.id;
    const created = await this.db.withTenant(tenantId, async (tx) => {
      const u = await one(tx, sql`
        insert into users (tenant_id, name, email, password_hash, role, brand_ids, locale)
        values (${tenantId}, ${data.name}, ${data.email}, ${data.passwordHash}, 'owner', null, ${data.locale})
        returning id`);
      const owner: SessionUser = {
        id: u!.id, tenantId, name: data.name, email: data.email, role: "owner", permissions: ROLE_PERMISSIONS.owner as SessionUser["permissions"],
        locale: data.locale, brandIds: "all", baseCurrency: data.currency,
      };
      const brand = await this.brands.createTx(tx, owner, data.companyName, {
        currency: data.currency, timezone: data.timezone, defaultLocale: data.locale, countries: [data.country],
        chineseMetricsMode: data.locale === "zh-CN",
      });
      await this.audit.log(tx, tenantId, owner, "trial.signup", { type: "tenant", id: tenantId }, {
        starter: data.starter, acknowledgeHostedData: true, acceptTerms: true, ip: data.ip,
      }, data.ip ?? undefined);
      const plan = await one(tx, sql`select trial_ends_at from tenants where id = ${tenantId}`);
      return { owner, brandId: brand.id, trialEndsAt: (plan!.trial_ends_at as Date).toISOString() };
    });
    await this.db.db.execute(sql`update signups set verified_at = now(), tenant_id = ${tenantId} where id = ${s.id}`);

    const out: Awaited<ReturnType<SignupService["verify"]>> = { tenantId, userId: created.owner.id, brandId: created.brandId, trialEndsAt: created.trialEndsAt, starter: data.starter };
    if (data.starter === "sample") {
      // Chave de ingestao dedicada: o trial-feeder (se configurado) carrega o historico e mantem o fluxo ao vivo.
      await this.integrations.createKey(created.owner, created.brandId, SAMPLE_KEY_NAME);
      const feeder = !!config.trialFeederToken;
      await this.db.withTenant(tenantId, (tx) => tx.execute(sql`update brands set sample_data = true, sample_seeded = ${!feeder} where id = ${created.brandId}`));
      if (!feeder) {
        // Sem alimentador: historico de exemplo gerado aqui mesmo (o Kanban ja abre com jogadores).
        const events = buildSampleEvents({ players: 150, currency: data.currency, country: data.country, now: clockNow() });
        out.sampleEvents = await this.ingest.ingestInternal(tenantId, created.brandId, events);
      }
    } else {
      const k = await this.integrations.createKey(created.owner, created.brandId, "Minha plataforma");
      out.apiKey = { publicKey: k.publicKey, secret: k.secret, webhookUrl: k.webhookUrl };
    }
    this.log.log(`teste gratis criado: tenant ${tenantId} (${data.starter})`);
    return out;
  }
}
