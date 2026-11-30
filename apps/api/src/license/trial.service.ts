import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@crm/shared";
import { DbService, arr, one, rows } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { MailService } from "../common/mail.service.js";
import { AuditService } from "../audit/audit.service.js";
import { ApiException } from "../common/http.js";
import { config } from "../config.js";
import { trialMail } from "./trial-mail.js";

const DAY = 86_400_000;
export const SAMPLE_KEY_NAME = "dados de exemplo";

interface TrialTenant { id: string; name: string; trial_ends_at: Date; purge_after: Date; created_at: Date }

export interface FeederBrand {
  brandId: string;
  tenantId: string;
  country: string;
  currency: string;
  timezone: string;
  seeded: boolean;
  expiresAt: string;
  ingest: { publicKey: string; secret: string };
}

export interface TrialRow {
  tenantId: string;
  company: string | null;
  contactName: string | null;
  email: string | null;
  country: string | null;
  locale: string | null;
  starter: string | null;
  createdAt: string;
  trialEndsAt: string;
  purgeAfter: string;
  status: "active" | "expired";
  daysLeft: number;
  extendedDays: number;
  /** Casa real conectada (chave de API que nao e a de dados de exemplo ja recebeu evento). */
  realBrandConnected: boolean;
  players: number;
}

export interface JanitorSummary { reminders5: number; reminders6: number; expired: number; purged: number; errors: number }

/**
 * Operacao do teste gratis na instancia hospedada (docs/OPERACAO-TRIAL.md §8):
 *  - lista para o trial-feeder (/internal/trial/*), com a chave de ingestao da casa de exemplo;
 *  - janitor de hora em hora (lembretes a 24 h e 3 h do fim, expiracao, exclusao);
 *  - painel do vendedor (lista, +N dias, apagar agora, leads CSV).
 */
@Injectable()
export class TrialService {
  private readonly log = new Logger("Trial");

  constructor(private readonly db: DbService, private readonly crypto: CryptoService, private readonly mail: MailService, private readonly audit: AuditService) {}

  private tenants(): Promise<TrialTenant[]> {
    return this.db.rawRows<TrialTenant>(sql`select * from trial_tenants()`);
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
          country: b.settings?.countries?.[0] ?? "US", currency: b.settings?.currency ?? "USD", timezone: b.settings?.timezone ?? "UTC",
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
    for (const t of await this.tenants()) {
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
    const purged = await this.db.rawRows(sql`select * from purge_expired_trials()`);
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

  // ------------------------------------------------------------------ painel do vendedor

  private async assertVendor(user: SessionUser) {
    if (config.deploymentMode !== "hosted_trial") throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "disponivel so na instancia de teste hospedada");
    // F3-1: falha fechada — sem TRIAL_VENDOR_TENANT_ID o painel do vendedor fica desligado para todos.
    if (!config.trialVendorTenantId) throw new ApiException(HttpStatus.NOT_FOUND, "vendor_panel_disabled", "painel do vendedor desligado (configure TRIAL_VENDOR_TENANT_ID)");
    if (config.trialVendorTenantId !== user.tenantId) throw new ApiException(HttpStatus.FORBIDDEN, "forbidden", "so o tenant do fornecedor");
    if (user.role !== "owner") throw new ApiException(HttpStatus.FORBIDDEN, "forbidden", "so o dono da instancia");
    const [p] = await this.db.rawRows<{ plan: string }>(sql`select * from tenant_plan(${user.tenantId})`);
    if (p?.plan !== "licensed") throw new ApiException(HttpStatus.FORBIDDEN, "forbidden", "so o tenant do fornecedor");
  }

  async list(user: SessionUser, now = new Date()): Promise<TrialRow[]> {
    await this.assertVendor(user);
    const out: TrialRow[] = [];
    for (const t of await this.tenants()) {
      const [lead] = await this.db.rawRows(sql`select * from signups where tenant_id = ${t.id} and verified_at is not null order by verified_at desc limit 1`);
      const st = await this.db.withTenant(t.id, (tx) => one(tx, sql`
        select (select count(*)::int from players) as players,
               exists(select 1 from api_keys where name <> ${SAMPLE_KEY_NAME} and last_used_at is not null) as real`));
      const left = t.trial_ends_at.getTime() - now.getTime();
      out.push({
        tenantId: t.id, company: lead?.company ?? t.name, contactName: lead?.contact_name ?? null, email: lead?.email ?? null,
        country: lead?.country ?? null, locale: lead?.locale ?? null, starter: lead?.starter ?? null,
        createdAt: t.created_at.toISOString(), trialEndsAt: t.trial_ends_at.toISOString(), purgeAfter: t.purge_after.toISOString(),
        status: left > 0 ? "active" : "expired", daysLeft: Math.max(0, Math.ceil(left / DAY)), extendedDays: lead?.extended_days ?? 0,
        realBrandConnected: !!st?.real, players: st?.players ?? 0,
      });
    }
    return out;
  }

  async extend(user: SessionUser, tenantId: string, days: number, ip?: string): Promise<{ trialEndsAt: string }> {
    await this.assertVendor(user);
    if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "teste nao encontrado");
    const [lead] = await this.db.rawRows(sql`select revoked_key_ids, expired_at from signups where tenant_id = ${tenantId} order by created_at desc limit 1`);
    const [r] = await this.db.rawRows<{ t: Date | null }>(sql`select extend_trial(${tenantId}, ${days}) as t`);
    if (!r?.t) throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "teste nao encontrado");
    // Se ja tinha expirado: devolve as chaves revogadas pelo janitor e retoma a automacao pausada por ele.
    if (lead?.expired_at) {
      await this.db.withTenant(tenantId, async (tx) => {
        await tx.execute(sql`update api_keys set revoked_at = null where id = any(${arr(lead.revoked_key_ids ?? [])}::uuid[])`);
        await tx.execute(sql`
          update brands set settings = jsonb_set(settings, '{automation}', (settings->'automation') || '{"paused": false, "pausedAt": null, "pausedBy": null}'::jsonb)
          where settings->'automation'->>'pausedBy' = 'trial-janitor'`);
      });
      await this.db.db.execute(sql`update signups set revoked_key_ids = '{}' where tenant_id = ${tenantId}`);
    }
    await this.db.withTenant(user.tenantId, (tx) => this.audit.log(tx, user.tenantId, user, "trial.extend", { type: "tenant", id: tenantId }, { days }, ip));
    return { trialEndsAt: r.t.toISOString() };
  }

  async purgeNow(user: SessionUser, tenantId: string, ip?: string): Promise<void> {
    await this.assertVendor(user);
    if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "teste nao encontrado");
    const [r] = await this.db.rawRows<{ ok: boolean }>(sql`select purge_trial(${tenantId}) as ok`);
    if (!r?.ok) throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "teste nao encontrado");
    await this.db.withTenant(user.tenantId, (tx) => this.audit.log(tx, user.tenantId, user, "trial.purge", { type: "tenant", id: tenantId }, {}, ip));
  }

  /** Leads (registro minimo que fica depois da exclusao): CSV com BOM, protecao contra formulas. */
  async leadsCsv(user: SessionUser, ip?: string): Promise<string> {
    await this.assertVendor(user);
    const r = await this.db.rawRows(sql`
      select email, company, contact_name, country, locale, starter, created_at, verified_at, extended_days, expired_at, purged_at, tenant_id
      from signups where verified_at is not null order by verified_at desc`);
    const cell = (v: unknown) => {
      let s = v instanceof Date ? v.toISOString() : v === null || v === undefined ? "" : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const head = ["email", "empresa", "contato", "pais", "idioma", "inicio", "criado_em", "verificado_em", "dias_extras", "expirou_em", "apagado_em", "tenant_id"];
    const lines = r.map((x) => [x.email, x.company, x.contact_name, x.country, x.locale, x.starter, x.created_at, x.verified_at, x.extended_days, x.expired_at, x.purged_at, x.tenant_id].map(cell).join(","));
    await this.db.withTenant(user.tenantId, (tx) => this.audit.log(tx, user.tenantId, user, "trial.leads_export", {}, { rows: r.length }, ip));
    return "﻿" + [head.join(","), ...lines].join("\n") + "\n";
  }
}
