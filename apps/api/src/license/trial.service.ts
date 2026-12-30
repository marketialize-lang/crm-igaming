import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { sql } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import type { Locale, SessionUser } from "@crm/shared";
import { DbService, arr, one, rows } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { MailService } from "../common/mail.service.js";
import { AuditService } from "../audit/audit.service.js";
import { ApiException } from "../common/http.js";
import { config } from "../config.js";
import { trialMail } from "./trial-mail.js";
import { BrandsService } from "../brands/brands.service.js";
import { IntegrationsService } from "../integrations/integrations.service.js";
import { IngestService } from "../ingest/ingest.service.js";
import { ROLE_PERMISSIONS } from "../auth/permissions.js";
import { hashPassword } from "../auth/auth.service.js";
import { buildSampleEvents } from "./sample-data.js";
import { now as clockNow } from "../common/clock.js";
import { COUNTRY_DEFAULTS } from "../common/countries.js";

const DAY = 86_400_000;
export const SAMPLE_KEY_NAME = "dados de exemplo";

interface TrialTenant { id: string; name: string; trial_ends_at: Date; purge_after: Date; created_at: Date }

export interface FeederBrand {
  brandId: string;
  tenantId: string;
  country: string | null;
  currency: string;
  timezone: string;
  seeded: boolean;
  expiresAt: string;
  ingest: { publicKey: string; secret: string };
}

export interface OwnerTrialInvite {
  id: string;
  tenantId: string | null;
  company: string | null;
  contactName: string | null;
  email: string;
  country: string | null;
  locale: string | null;
  starter: "sample" | "connect" | null;
  createdAt: string;
  activatedAt: string | null;
  inviteExpiresAt: string | null;
  trialEndsAt: string | null;
  status: "pending" | "invite_expired" | "active" | "expired";
  daysLeft: number;
  trialDays: number | null;
  extendedDays: number;
  realBrandConnected: boolean;
  players: number;
}

export interface CreateOwnerTrialInvite {
  email: string;
  company: string;
  country: string | null;
  locale: Locale;
  trialDays: number;
  starter: "sample" | "connect";
}

interface OwnerInviteData {
  companyName: string;
  name?: string;
  email: string;
  country: string | null;
  currency: string;
  timezone: string;
  locale: Locale;
  starter: "sample" | "connect";
  trialDays: number;
}

export interface JanitorSummary { reminders5: number; reminders6: number; expired: number; purged: number; errors: number }

/**
 * Operacao de avaliações hospedadas criadas pela Central do Proprietário (docs/OPERACAO-TRIAL.md):
 *  - lista para o trial-feeder (/internal/trial/*), com a chave de ingestao da casa de exemplo;
 *  - janitor de hora em hora (lembretes a 24 h e 3 h do fim, expiracao, exclusao);
 *  - listagem, extensao, aviso de prazo e exclusao dos tenants criados por convite.
 */
@Injectable()
export class TrialService {
  private readonly log = new Logger("Trial");

  constructor(
    private readonly db: DbService,
    private readonly crypto: CryptoService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private tenants(ownerInvitesOnly = false): Promise<TrialTenant[]> {
    return ownerInvitesOnly
      ? this.db.rawRows<TrialTenant>(sql`select t.* from trial_tenants() t where exists (select 1 from signups s where s.tenant_id = t.id and s.origin = 'owner_invite')`)
      : this.db.rawRows<TrialTenant>(sql`select * from trial_tenants()`);
  }

  // ------------------------------------------------------------------ alimentador

  async feederBrands(now = new Date()): Promise<FeederBrand[]> {
    const out: FeederBrand[] = [];
    for (const t of await this.tenants()) {
      if (t.trial_ends_at.getTime() <= now.getTime()) continue;
      const list = await this.db.withTenant(t.id, (tx) =>
        rows(tx, sql`
          select b.id, b.settings, b.sample_seeded, k.public_key, k.secret_enc
          from brands b join lateral (
            select public_key, secret_enc from api_keys
            where brand_id = b.id and name = ${SAMPLE_KEY_NAME} and revoked_at is null order by created_at desc limit 1
          ) k on true
          where b.sample_data`));
      for (const b of list) {
        out.push({
          brandId: b.id, tenantId: t.id,
          country: b.settings?.countries?.[0] ?? null, currency: b.settings?.currency ?? "USD", timezone: b.settings?.timezone ?? "UTC",
          seeded: !!b.sample_seeded, expiresAt: t.trial_ends_at.toISOString(),
          ingest: { publicKey: b.public_key, secret: this.crypto.decrypt(b.secret_enc) },
        });
      }
    }
    return out;
  }

  async markSeeded(brandId: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/i.test(brandId)) return false;
    for (const t of await this.tenants()) {
      const r = await this.db.withTenant(t.id, (tx) => one(tx, sql`update brands set sample_seeded = true where id = ${brandId} and sample_data returning id`));
      if (r) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ janitor

  async runJanitor(now = new Date()): Promise<JanitorSummary> {
    const s: JanitorSummary = { reminders5: 0, reminders6: 0, expired: 0, purged: 0, errors: 0 };
    for (const t of await this.tenants(true)) {
      try {
        const [lead] = await this.db.rawRows(sql`select * from signups where tenant_id = ${t.id} and verified_at is not null order by verified_at desc limit 1`);
        const end = t.trial_ends_at.getTime();
        const left = end - now.getTime();
        const vars = { endsAt: t.trial_ends_at.toISOString().slice(0, 10), purgeAt: t.purge_after.toISOString().slice(0, 10) };
        // Os campos reminder_d5_at e reminder_d6_at guardam os envios anteriores à mudança de prazos.
        if (left <= 0) {
          if (!lead?.expired_at) {
            await this.expire(t.id);
            if (lead) await this.mail.send(trialMail("expired", lead.email, lead.locale, vars));
            s.expired++;
          }
        } else if (left <= DAY / 8) {
          if (lead && !lead.reminder_d6_at) {
            await this.mail.send(trialMail("reminder_3h", lead.email, lead.locale, vars));
            await this.db.db.execute(sql`update signups set reminder_d6_at = now(), reminder_d5_at = coalesce(reminder_d5_at, now()) where id = ${lead.id}`);
            s.reminders6++;
          }
        } else if (left <= DAY) {
          if (lead && !lead.reminder_d5_at) {
            await this.mail.send(trialMail("reminder_24h", lead.email, lead.locale, vars));
            await this.db.db.execute(sql`update signups set reminder_d5_at = now() where id = ${lead.id}`);
            s.reminders5++;
          }
        }
      } catch (e) {
        s.errors++;
        this.log.error(`janitor: tenant ${t.id}: ${(e as Error).message}`);
      }
    }
    const purged = await this.db.rawRows(sql`select * from purge_expired_owner_trials()`);
    s.purged = purged.length;
    this.log.log(`janitor: lembretes 24 h=${s.reminders5} 3 h=${s.reminders6}, expirados=${s.expired}, apagados=${s.purged}, erros=${s.errors}`);
    return s;
  }

  /** Fim do teste: revoga as chaves (alimentador e casa real param), pausa a automacao e cancela mensagens na fila. */
  private async expire(tenantId: string) {
    const revoked = await this.db.withTenant(tenantId, async (tx) => {
      const keys = await rows(tx, sql`update api_keys set revoked_at = now() where revoked_at is null returning id`);
      await tx.execute(sql`
        update brands set settings = jsonb_set(settings, '{automation}',
          coalesce(settings->'automation', '{}'::jsonb) || jsonb_build_object('paused', true, 'pausedAt', now(), 'pausedBy', 'trial-janitor'))
        where coalesce((settings->'automation'->>'paused')::boolean, false) = false`);
      await tx.execute(sql`update outbound_messages set status = 'cancelada', suppression_reason = 'teste_encerrado' where status = 'na_fila'`);
      await this.audit.log(tx, tenantId, null, "trial.expired", { type: "tenant", id: tenantId }, { revokedKeys: keys.length });
      return keys.map((k) => k.id as string);
    });
    await this.db.db.execute(sql`
      update signups set expired_at = now(), revoked_key_ids = revoked_key_ids || ${arr(revoked)}::uuid[] where tenant_id = ${tenantId}`);
  }

  // ------------------------------------------------------------------ Central do Proprietario

  private assertProductOwner(user: SessionUser): void {
    if (!config.productOwnerAdminEmail || user.role !== "owner" || user.email.trim().toLowerCase() !== config.productOwnerAdminEmail) {
      throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "recurso indisponivel");
    }
  }

  private inviteMailReady(): boolean {
    // O link de ativacao nunca pode ser gravado em logs do servidor.
    return config.mailTransport !== "log"
      && !(config.isProd && config.mailTransport !== "smtp")
      && !(config.mailTransport === "smtp" && !config.smtpUrl);
  }

  private inviteMessage(locale: Locale, company: string, link: string): { subject: string; text: string } {
    const messages: Record<Locale, { subject: string; text: string }> = {
      "pt-BR": { subject: "Seu acesso de avaliação ao CAIYUAN", text: `Olá!\n\nO CAIYUAN liberou seu acesso de avaliação para ${company}. Abra o link individual abaixo para criar sua senha e ativar a conta:\n\n${link}\n\nO link expira em 7 dias e pode ser usado uma única vez. Durante a avaliação, os dados ficam nesta instalação hospedada do CAIYUAN.\n\nSe você não esperava este convite, ignore esta mensagem.` },
      en: { subject: "Your CAIYUAN evaluation access", text: `Hello,\n\nCAIYUAN has prepared evaluation access for ${company}. Open this personal link to create your password and activate your account:\n\n${link}\n\nThe link expires in 7 days and can only be used once. During the evaluation, data is stored on this hosted CAIYUAN installation.\n\nIf you were not expecting this invitation, you can ignore this message.` },
      es: { subject: "Su acceso de evaluación a CAIYUAN", text: `Hola:\n\nCAIYUAN habilitó su acceso de evaluación para ${company}. Abra este enlace personal para crear su contraseña y activar la cuenta:\n\n${link}\n\nEl enlace vence en 7 días y solo se puede usar una vez. Durante la evaluación, los datos se almacenan en esta instalación alojada de CAIYUAN.\n\nSi no esperaba esta invitación, puede ignorar este mensaje.` },
      "zh-CN": { subject: "您的 CAIYUAN 评估访问邀请", text: `您好！\n\nCAIYUAN 已为 ${company} 开通评估访问权限。请打开此专属链接创建密码并激活账户：\n\n${link}\n\n链接将在 7 天后失效且只能使用一次。评估期间，数据存储在此 CAIYUAN 托管实例中。\n\n如果您没有预期收到此邀请，请忽略此邮件。` },
    };
    return messages[locale];
  }

  private inviteLink(token: string): string {
    try {
      const base = new URL(config.publicBaseUrl);
      if (base.protocol !== "https:" && config.isProd) throw new Error("https required");
      return `${base.origin}/signup#${token}`;
    } catch {
      throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "invite_url_unavailable", "Configure PUBLIC_BASE_URL com o endereço HTTPS do CRM.");
    }
  }

  async createOwnerInvite(user: SessionUser, input: CreateOwnerTrialInvite, ip?: string): Promise<{ id: string; status: "sent" | "manual"; expiresAt: string; activationUrl?: string }> {
    this.assertProductOwner(user);
    if (!Number.isInteger(input.trialDays) || input.trialDays < 1 || input.trialDays > 60) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "trial_days_invalid", "A duração precisa estar entre 1 e 60 dias.");
    }
    const email = input.email.trim().toLowerCase();
    const domain = email.split("@")[1] ?? "";
    if (!domain) throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_email", "E-mail inválido.");
    const [existing] = await this.db.rawRows(sql`select 1 from auth_users_by_email(${email}) limit 1`);
    if (existing) throw new ApiException(HttpStatus.CONFLICT, "invite_email_in_use", "Este e-mail já tem acesso ao CAIYUAN.");
    const [duplicate] = await this.db.rawRows(sql`
      select 1 from signups where lower(email) = ${email} and origin = 'owner_invite'
        and verified_at is null and expires_at > now() limit 1`);
    if (duplicate) throw new ApiException(HttpStatus.CONFLICT, "invite_already_pending", "Já existe um convite válido para este e-mail.");

    const defaults = (input.country ? COUNTRY_DEFAULTS[input.country] : undefined) ?? { currency: "USD", timezone: "UTC" };
    const data: OwnerInviteData = {
      companyName: input.company.trim(), email, country: input.country,
      currency: defaults.currency, timezone: defaults.timezone, locale: input.locale,
      starter: input.starter, trialDays: input.trialDays,
    };
    const token = randomBytes(32).toString("base64url");
    const activationUrl = this.inviteLink(token);
    const expiresAt = new Date(Date.now() + 7 * DAY);
    const [invite] = await this.db.rawRows<{ id: string }>(sql`
      insert into signups (email, email_domain, ip, data_enc, code_hash, attempts, expires_at, company, country, locale, starter, origin, trial_days)
      values (${email}, ${domain}, ${ip ?? null}, ${this.crypto.encrypt(JSON.stringify(data))}, ${CryptoService.sha256(token)}, 0,
              ${expiresAt}, ${data.companyName}, ${data.country}, ${data.locale}, ${data.starter}, 'owner_invite', ${data.trialDays})
      returning id`);
    let status: "sent" | "manual" = "manual";
    if (this.inviteMailReady()) {
      try {
        await this.mail.send({ to: email, ...this.inviteMessage(data.locale, data.companyName, activationUrl) });
        status = "sent";
      } catch {
        // Preserve o convite: o proprietário ainda pode entregar o link por um canal privado.
        this.log.warn(`Nao foi possivel enviar convite de teste ${invite!.id}; link disponivel para entrega manual`);
      }
    }
    await this.db.withTenant(user.tenantId, (tx) => this.audit.log(tx, user.tenantId, user, "product_owner.trial_invite_created", { type: "signup", id: invite!.id }, {
      company: data.companyName, emailHash: createHash("sha256").update(email).digest("hex"), country: data.country, trialDays: data.trialDays, delivery: status,
    }, ip));
    return { id: invite!.id, status, expiresAt: expiresAt.toISOString(), ...(status === "manual" ? { activationUrl } : {}) };
  }

  async resendOwnerInvite(user: SessionUser, inviteId: string, ip?: string): Promise<{ status: "sent" | "manual"; expiresAt: string; activationUrl?: string }> {
    this.assertProductOwner(user);
    const token = randomBytes(32).toString("base64url");
    const activationUrl = this.inviteLink(token);
    const expiresAt = new Date(Date.now() + 7 * DAY);
    const [invite] = await this.db.rawRows<{ id: string; email: string; data_enc: string }>(sql`
      update signups set code_hash = ${CryptoService.sha256(token)}, attempts = 0, expires_at = ${expiresAt}
      where id = ${inviteId} and origin = 'owner_invite' and verified_at is null returning id, email, data_enc`);
    if (!invite) throw new ApiException(HttpStatus.NOT_FOUND, "invite_not_found", "Convite não encontrado ou já ativado.");
    const data = JSON.parse(this.crypto.decrypt(invite.data_enc)) as OwnerInviteData;
    let status: "sent" | "manual" = "manual";
    if (this.inviteMailReady()) {
      try {
        await this.mail.send({ to: invite.email, ...this.inviteMessage(data.locale, data.companyName, activationUrl) });
        status = "sent";
      } catch {
        this.log.warn(`Nao foi possivel reenviar convite de teste ${invite.id}; link disponivel para entrega manual`);
      }
    }
    await this.db.withTenant(user.tenantId, (tx) => this.audit.log(tx, user.tenantId, user, "product_owner.trial_invite_resent", { type: "signup", id: invite.id }, { delivery: status }, ip));
    return { status, expiresAt: expiresAt.toISOString(), ...(status === "manual" ? { activationUrl } : {}) };
  }

  async ownerInvites(user: SessionUser, now = new Date()): Promise<OwnerTrialInvite[]> {
    this.assertProductOwner(user);
    const invites = await this.db.rawRows<{
      id: string; tenant_id: string | null; company: string | null; contact_name: string | null; email: string; country: string | null;
      locale: string | null; starter: "sample" | "connect" | null; created_at: Date; expires_at: Date; trial_ends_at: Date | null;
      verified_at: Date | null;
      trial_days: number | null; extended_days: number;
    }>(sql`
      select s.id, s.tenant_id, s.company, s.contact_name, s.email, s.country, s.locale, s.starter, s.created_at,
        s.expires_at, s.trial_days, s.extended_days, s.verified_at, t.trial_ends_at
      from signups s left join trial_tenants() t on t.id = s.tenant_id
      where s.origin = 'owner_invite' order by s.created_at desc limit 500`);
    const out: OwnerTrialInvite[] = [];
    for (const invite of invites) {
      const pending = !invite.verified_at;
      const end = pending ? invite.expires_at : invite.trial_ends_at;
      const left = end ? end.getTime() - now.getTime() : 0;
      const status: OwnerTrialInvite["status"] = pending
        ? (left > 0 ? "pending" : "invite_expired")
        : (invite.trial_ends_at && left > 0 ? "active" : "expired");
      let players = 0;
      let realBrandConnected = false;
      if (invite.tenant_id && invite.trial_ends_at) {
        const stats = await this.db.withTenant(invite.tenant_id, (tx) => one(tx, sql`
          select (select count(*)::int from players) as players,
            exists(select 1 from api_keys where name <> ${SAMPLE_KEY_NAME} and last_used_at is not null) as real`));
        players = stats?.players ?? 0;
        realBrandConnected = !!stats?.real;
      }
      out.push({
        id: invite.id, tenantId: invite.tenant_id, company: invite.company, contactName: invite.contact_name,
        email: invite.email, country: invite.country, locale: invite.locale, starter: invite.starter,
        createdAt: invite.created_at.toISOString(), activatedAt: invite.verified_at?.toISOString() ?? null,
        inviteExpiresAt: pending ? invite.expires_at.toISOString() : null,
        trialEndsAt: invite.trial_ends_at?.toISOString() ?? null, status,
        daysLeft: Math.max(0, Math.ceil(left / DAY)), trialDays: invite.trial_days,
        extendedDays: invite.extended_days, realBrandConnected, players,
      });
    }
    return out;
  }

  async extendOwnerTrial(user: SessionUser, tenantId: string, days: number, ip?: string): Promise<{ trialEndsAt: string }> {
    this.assertProductOwner(user);
    if (!Number.isInteger(days) || days < 1 || days > 60) throw new ApiException(HttpStatus.BAD_REQUEST, "trial_days_invalid", "A extensão precisa estar entre 1 e 60 dias.");
    const [lead] = await this.db.rawRows(sql`select revoked_key_ids, expired_at from signups where tenant_id = ${tenantId} and origin = 'owner_invite' order by created_at desc limit 1`);
    if (!lead) throw new ApiException(HttpStatus.NOT_FOUND, "trial_not_found", "Avaliação não encontrada.");
    const [result] = await this.db.rawRows<{ t: Date | null }>(sql`select extend_trial(${tenantId}, ${days}) as t`);
    if (!result?.t) throw new ApiException(HttpStatus.NOT_FOUND, "trial_not_found", "Teste ativo não encontrado.");
    if (lead?.expired_at) {
      await this.db.withTenant(tenantId, async (tx) => {
        await tx.execute(sql`update api_keys set revoked_at = null where id = any(${arr(lead.revoked_key_ids ?? [])}::uuid[])`);
        await tx.execute(sql`update brands set settings = jsonb_set(settings, '{automation}', (settings->'automation') || '{"paused":false,"pausedAt":null,"pausedBy":null}'::jsonb) where settings->'automation'->>'pausedBy' = 'trial-janitor'`);
      });
      await this.db.db.execute(sql`update signups set revoked_key_ids = '{}' where tenant_id = ${tenantId} and origin = 'owner_invite'`);
    }
    await this.db.withTenant(user.tenantId, (tx) => this.audit.log(tx, user.tenantId, user, "product_owner.trial_extended", { type: "tenant", id: tenantId }, { days }, ip));
    return { trialEndsAt: result.t.toISOString() };
  }

  async acceptOwnerInvite(token: string, name: string, password: string, ip?: string): Promise<{ tenantId: string; userId: string; apiKey?: { publicKey: string; secret: string; webhookUrl: string } }> {
    const tokenHash = CryptoService.sha256(token);
    const [claim] = await this.db.rawRows<{ id: string; data_enc: string }>(sql`
      update signups set code_hash = 'claiming'
      where origin = 'owner_invite' and code_hash = ${tokenHash} and verified_at is null and expires_at > now()
      returning id, data_enc`);
    if (!claim) throw new ApiException(HttpStatus.BAD_REQUEST, "invite_invalid", "Este link de convite é inválido, expirou ou já foi usado.");

    let tenantId: string | undefined;
    try {
      const invite = JSON.parse(this.crypto.decrypt(claim.data_enc)) as OwnerInviteData;
      const [existing] = await this.db.rawRows(sql`select 1 from auth_users_by_email(${invite.email}) limit 1`);
      if (existing) throw new ApiException(HttpStatus.CONFLICT, "invite_email_in_use", "Este e-mail já tem acesso ao CAIYUAN.");
      const passwordHash = await hashPassword(password);
      const [createdTenant] = await this.db.rawRows<{ id: string }>(sql`
        select create_owner_trial_tenant(${invite.companyName}, ${invite.currency}, ${invite.trialDays}, ${config.trialGraceDays}) as id`);
      tenantId = createdTenant!.id;
      const created = await this.db.withTenant(tenantId, async (tx) => {
        const user = await one(tx, sql`
          insert into users (tenant_id, name, email, password_hash, role, brand_ids, locale)
          values (${tenantId}, ${name.trim()}, ${invite.email}, ${passwordHash}, 'owner', null, ${invite.locale}) returning id`);
        const owner: SessionUser = {
          id: user!.id, tenantId: tenantId!, name: name.trim(), email: invite.email, role: "owner",
          permissions: ROLE_PERMISSIONS.owner as SessionUser["permissions"], locale: invite.locale, brandIds: "all", baseCurrency: invite.currency,
        };
        const brands = this.moduleRef.get(BrandsService, { strict: false });
        const brand = await brands.createTx(tx, owner, invite.companyName, {
          currency: invite.currency, timezone: invite.timezone, defaultLocale: invite.locale, countries: invite.country ? [invite.country] : [],
          chineseMetricsMode: invite.locale === "zh-CN",
        });
        await this.audit.log(tx, tenantId!, owner, "trial.owner_invite_accepted", { type: "tenant", id: tenantId! }, {
          trialDays: invite.trialDays, starter: invite.starter,
        }, ip);
        return { owner, brandId: brand.id };
      });
      let apiKey: { publicKey: string; secret: string; webhookUrl: string } | undefined;
      if (invite.starter === "sample") {
        const integrations = this.moduleRef.get(IntegrationsService, { strict: false });
        const ingest = this.moduleRef.get(IngestService, { strict: false });
        await integrations.createKey(created.owner, created.brandId, SAMPLE_KEY_NAME);
        await this.db.withTenant(tenantId, (tx) => tx.execute(sql`update brands set sample_data = true, sample_seeded = true where id = ${created.brandId}`));
        const events = buildSampleEvents({ players: 150, currency: invite.currency, country: invite.country, now: clockNow() });
        await ingest.ingestInternal(tenantId, created.brandId, events);
      } else {
        const integrations = this.moduleRef.get(IntegrationsService, { strict: false });
        const key = await integrations.createKey(created.owner, created.brandId, "Minha plataforma");
        apiKey = { publicKey: key.publicKey, secret: key.secret, webhookUrl: key.webhookUrl };
      }
      await this.db.db.execute(sql`update signups set verified_at = now(), tenant_id = ${tenantId}, contact_name = ${name.trim()}, purged_at = null where id = ${claim.id} and code_hash = 'claiming'`);
      return { tenantId, userId: created.owner.id, ...(apiKey ? { apiKey } : {}) };
    } catch (error) {
      if (tenantId) await this.db.rawRows(sql`select purge_trial(${tenantId})`).catch(() => undefined);
      await this.db.db.execute(sql`update signups set code_hash = ${tokenHash} where id = ${claim.id} and code_hash = 'claiming'`).catch(() => undefined);
      throw error;
    }
  }

}
