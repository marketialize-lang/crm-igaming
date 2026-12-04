import { Injectable } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@crm/shared";
import { DbService, arr, one, rows } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { allowedBrand } from "../auth/permissions.js";
import { badRequest, notFound } from "../common/http.js";
import { config } from "../config.js";
import { validateEvent } from "../ingest/ingest.service.js";

const sha = (v: string) => createHash("sha256").update(v).digest();
const uuid = /^[0-9a-f-]{36}$/i;
const missing = () => notFound("convite de conexão");

/** Allowlist usada pela clonagem T53: valores reutilizáveis, sem credenciais nem dados próprios da casa. */
export function cloneableSettings(source: Record<string, any>, input: { name: string; currency: string; country: string; domain?: string }) {
  return {
    currency: input.currency,
    timezone: source.timezone,
    defaultLocale: source.defaultLocale,
    temperatureRules: source.temperatureRules,
    chineseMetricsMode: source.chineseMetricsMode,
    valueTiers: source.valueTiers,
    automation: source.automation ? { quietHours: source.automation.quietHours } : undefined,
    responsibleGaming: source.responsibleGaming ? { holdDaysOnWithdrawalCancel: source.responsibleGaming.holdDaysOnWithdrawalCancel } : undefined,
    teams: source.teams ? { autoAssign: source.teams.autoAssign } : undefined,
    countries: [input.country],
    whiteLabel: { displayName: input.name, primaryColor: source.whiteLabel?.primaryColor, accentColor: source.whiteLabel?.accentColor },
    ...(input.domain ? { influencers: { siteUrl: `https://${input.domain}` } } : {}),
  };
}

export function withoutSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecrets);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !/(secret|token|password|credential|api.?key|private.?key)/i.test(key))
    .map(([key, item]) => [key, withoutSecrets(item)]));
}
export function remapBonusReferences(value: unknown, ids: Map<string,string>, key = ""): unknown {
  if (Array.isArray(value)) return value.map(item=>remapBonusReferences(item,ids,key));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Record<string,unknown>).map(([k,item])=>[k,remapBonusReferences(item,ids,k)]));
  return typeof value === "string" && /bonus.?id/i.test(key) ? ids.get(value) ?? value : value;
}

@Injectable()
export class HouseSetupService {
  constructor(private readonly db: DbService, private readonly crypto: CryptoService, private readonly audit: AuditService, private readonly brands: BrandsService) {}

  private async ensureRadarChannel(tx: import("../db/db.service.js").Tx, tenantId:string, brandId:string, account: {id:string;name:string;provider:string;currency:string;methods:Record<string,unknown>}) {
    const b=await one(tx,sql`select settings from brands where id=${brandId}`); if(!b) return;
    const settings=b.settings as {countries?:string[]};
    const methods=Object.keys(account.methods ?? {}).map(x=>x.toLowerCase());
    await tx.execute(sql`insert into payout_channels (tenant_id,brand_id,name,match_methods,country,currency,account_id)
      values (${tenantId},${brandId},${`${account.name} (${account.id.slice(0,6)})`},${arr(methods)}::text[],${settings.countries?.[0] ?? null},${account.currency},${account.id})
      on conflict (brand_id,name) do nothing`);
  }

  async cloneTemplate(user: SessionUser, sourceId: string, input: { name: string; currency: string; country: string; domain?: string }) {
    if (!allowedBrand(user, sourceId)) throw notFound("casa");
    return this.db.withTenant(user.tenantId, async tx => {
      const src = await this.brands.getBrand(tx, sourceId, user);
      // Allowlist avoids copying unknown credentials or house-specific URLs from future settings.
      const safe = cloneableSettings(src.settings as Record<string, any>, input);
      const created = await this.brands.createTx(tx, user, input.name, safe as never);
      const fm = await one(tx, sql`select rules from field_mappings where brand_id = ${sourceId}`);
      if (fm) await tx.execute(sql`update field_mappings set rules = ${JSON.stringify(fm.rules)}::jsonb where brand_id = ${created.id}`);
      // Reusable content starts inert in the new house: no scheduled campaign or live automation is activated.
      await tx.execute(sql`insert into message_templates (tenant_id,brand_id,name,category,body,media,meta,active,created_by)
        select tenant_id,${created.id},name,category,body,media,meta,false,created_by from message_templates where brand_id=${sourceId}`);
      await tx.execute(sql`insert into email_templates (tenant_id,brand_id,name,content,active,created_by)
        select tenant_id,${created.id},name,content,false,created_by from email_templates where brand_id=${sourceId}`);
      const bonusIds=new Map<string,string>();
      const bonuses=await rows(tx,sql`select id,name,type,value,rules_text from bonus_catalog where brand_id=${sourceId}`);
      for(const bonus of bonuses){
        const copy=await one(tx,sql`insert into bonus_catalog (tenant_id,brand_id,name,type,value,code,valid_until,rules_text,active,created_by)
          values (${user.tenantId},${created.id},${bonus.name},${bonus.type},${bonus.value},null,null,${bonus.rules_text},false,${user.id}) returning id`);
        bonusIds.set(String(bonus.id),String(copy!.id));
      }
      const campaignIds=new Map<string,string>();
      const sourceCampaigns=await rows(tx,sql`select id,name,filters,message,control_pct from campaigns where brand_id=${sourceId}`);
      for(const campaign of sourceCampaigns){
        const copy=await one(tx,sql`insert into campaigns (tenant_id,brand_id,name,status,filters,message,control_pct,created_by)
          values (${user.tenantId},${created.id},${campaign.name},'rascunho',${JSON.stringify(withoutSecrets(campaign.filters))}::jsonb,${JSON.stringify(remapBonusReferences(withoutSecrets(campaign.message),bonusIds))}::jsonb,${campaign.control_pct},${user.id}) returning id`);
        campaignIds.set(String(campaign.id),String(copy!.id));
      }
      const variants=await rows(tx,sql`select campaign_id,bonus_id,weight,cap_pct from offer_variants where campaign_id in (select id from campaigns where brand_id=${sourceId})`);
      for(const variant of variants){
        const campaignId=campaignIds.get(String(variant.campaign_id)),bonusId=bonusIds.get(String(variant.bonus_id));
        if(campaignId&&bonusId) await tx.execute(sql`insert into offer_variants (tenant_id,campaign_id,bonus_id,weight,cap_pct,active) values (${user.tenantId},${campaignId},${bonusId},${variant.weight},${variant.cap_pct},false)`);
      }
      const journeys=await rows(tx,sql`select id,name,library_key,trigger_type,created_by from journeys where brand_id=${sourceId}`);
      for(const journey of journeys){
        const copy=await one(tx,sql`insert into journeys (tenant_id,brand_id,name,library_key,status,trigger_type,created_by)
          values (${user.tenantId},${created.id},${journey.name},${journey.library_key},'rascunho',${journey.trigger_type},${user.id}) returning id`);
        const versions=await rows(tx,sql`select version,definition from journey_versions where journey_id=${journey.id} order by version`);
        for(const version of versions) await tx.execute(sql`insert into journey_versions (tenant_id,journey_id,version,definition,created_by)
          values (${user.tenantId},${copy!.id},${version.version},${JSON.stringify(remapBonusReferences(withoutSecrets(version.definition),bonusIds))}::jsonb,${user.id})`);
      }
      const channels=await one(tx,sql`select email,push,popup from brand_channels where brand_id=${sourceId}`);
      if(channels){
        const email=channels.email&&typeof channels.email==="object"?channels.email as Record<string,unknown>:{};
        const safeEmail={...Object.fromEntries(Object.entries(email).filter(([key])=>["fromName","fromEmail","replyTo"].includes(key))),enabled:false,mode:"instance"};
        await tx.execute(sql`insert into brand_channels (brand_id,tenant_id,email,push,popup) values (${created.id},${user.tenantId},${JSON.stringify(safeEmail)}::jsonb,${JSON.stringify(withoutSecrets(channels.push ?? {}))}::jsonb,${JSON.stringify(withoutSecrets(channels.popup ?? {}))}::jsonb)`);
      }
      const pixel=await one(tx,sql`select pixel_id,api_version,exigir_consentimento_ads,base_legal_aceite,frescor_minutos,website_url,event_map from meta_pixel_config where brand_id=${sourceId}`);
      if(pixel) await tx.execute(sql`insert into meta_pixel_config (brand_id,tenant_id,enabled,provider,pixel_id,api_version,modo_teste,exigir_consentimento_ads,base_legal_aceite,frescor_minutos,website_url,event_map)
        values (${created.id},${user.tenantId},false,'graph',${pixel.pixel_id},${pixel.api_version},true,${pixel.exigir_consentimento_ads},${pixel.base_legal_aceite ? JSON.stringify(pixel.base_legal_aceite) : null}::jsonb,${pixel.frescor_minutos},${pixel.website_url},${JSON.stringify(pixel.event_map)}::jsonb)`);
      // Attach only reusable payment account references. No player, token, event, or credential is cloned.
      await tx.execute(sql`insert into payment_account_brands (tenant_id, account_id, brand_id)
        select tenant_id, account_id, ${created.id} from payment_account_brands where brand_id = ${sourceId} on conflict do nothing`);
      const shared=await rows(tx,sql`select a.id,a.name,a.provider,a.currency,a.methods from payment_accounts a join payment_account_brands l on l.account_id=a.id and l.tenant_id=a.tenant_id where l.brand_id=${created.id}`);
      for(const a of shared) await this.ensureRadarChannel(tx,user.tenantId,created.id,{id:String(a.id),name:String(a.name),provider:String(a.provider),currency:String(a.currency),methods:(a.methods ?? {}) as Record<string,unknown>});
      await this.audit.log(tx, user.tenantId, user, "brand.clone_template", { type: "brand", id: created.id }, { from: sourceId });
      return created;
    });
  }

  async createInvite(user: SessionUser, brandId: string, locale: string, ip?: string) {
    if (!allowedBrand(user, brandId)) throw notFound("casa");
    return this.db.withTenant(user.tenantId, async tx => {
      const brand = await this.brands.getBrand(tx, brandId, user);
      const token = `${user.tenantId}.${randomBytes(32).toString("base64url")}`;
      const publicKey = "brk_live_" + randomBytes(18).toString("base64url").replace(/[-_]/g, "x").slice(0, 24);
      const secret = randomBytes(32).toString("base64url");
      const key = await one(tx, sql`insert into api_keys (tenant_id, brand_id, name, public_key, secret_enc, secret_hash, created_by)
        values (${user.tenantId}, ${brandId}, 'Convite técnico da plataforma', ${publicKey}, ${this.crypto.encrypt(secret)}, ${CryptoService.sha256(secret)}, ${user.id}) returning id`);
      const expires = new Date(Date.now() + 7 * 86400000);
      await tx.execute(sql`insert into platform_setup_invites (tenant_id, brand_id, token_hash, api_key_id, api_public_key, api_secret_enc, locale, expires_at)
        values (${user.tenantId}, ${brandId}, ${sha(token)}, ${key!.id}, ${publicKey}, ${this.crypto.encrypt(secret)}, ${locale}, ${expires.toISOString()})`);
      await this.audit.log(tx, user.tenantId, user, "platform.invite_created", { type: "brand", id: brandId }, { locale, expiresAt: expires.toISOString() }, ip);
      return { url: `${config.publicBaseUrl.replace(/\/$/, "")}/platform-setup/${encodeURIComponent(token)}`, expiresAt: expires.toISOString(), brand: brand.name };
    });
  }

  async inviteStatus(user: SessionUser, brandId: string) {
    if (!allowedBrand(user, brandId)) throw notFound("casa");
    return this.db.withTenant(user.tenantId, async tx => {
      await this.brands.getBrand(tx,brandId,user);
      const r=await one(tx,sql`select expires_at,completed_at from platform_setup_invites where brand_id=${brandId} order by created_at desc limit 1`);
      return r ? { expiresAt:new Date(r.expires_at).toISOString(), completed:!!r.completed_at, active:new Date(r.expires_at).getTime()>Date.now() } : null;
    });
  }

  private parseToken(token: string) {
    if (token.length > 100 || !/^([a-f0-9-]{36})\.[A-Za-z0-9_-]{43}$/i.test(token)) throw missing();
    return token.split(".")[0]!;
  }

  async publicInvite(token: string) {
    const tenantId = this.parseToken(token);
    return this.db.withTenant(tenantId, async tx => {
      const r = await one(tx, sql`select i.*, b.name from platform_setup_invites i join brands b on b.id = i.brand_id
        where i.tenant_id = ${tenantId} and i.token_hash = ${sha(token)} and i.expires_at > now()`);
      if (!r) throw missing();
      return { brand: r.name, locale: r.locale, expiresAt: new Date(r.expires_at).toISOString(), completed: !!r.completed_at,
        webhookUrl: `${config.publicBaseUrl.replace(/\/$/, "")}/api/v1/events`, publicKey: r.api_public_key,
        secret: this.crypto.decrypt(r.api_secret_enc), sample: { event_id: "replace-with-unique-id", type: "cadastro", player_id: "player-123", occurred_at: new Date().toISOString() } };
    });
  }

  async testInvite(token: string, sample: unknown) {
    this.parseToken(token);
    const view = await this.publicInvite(token);
    const items = Array.isArray(sample) ? sample.slice(0, 3) : [sample];
    const results = items.map(item => item && typeof item === "object" && !Array.isArray(item) ? validateEvent(item as Record<string, unknown>) : { ok: false, reason: "evento deve ser um objeto" });
    const ok = results.every(r => r.ok);
    if (ok) {
      const tenantId = this.parseToken(token);
      await this.db.withTenant(tenantId, async tx => { await tx.execute(sql`update platform_setup_invites set completed_at = coalesce(completed_at, now()) where token_hash = ${sha(token)} and expires_at > now()`); });
    }
    // Validation deliberately does not persist a player/event or trigger automations.
    return { ok, results, brand: view.brand, persisted: false };
  }

  async createPaymentAccount(user: SessionUser, input: { brandId: string; name: string; provider: string; currency: string; settlementDays: number; methods: Record<string, number> }) {
    if (!allowedBrand(user, input.brandId)) throw notFound("casa");
    for (const fee of Object.values(input.methods)) if (!Number.isFinite(fee) || fee < 0 || fee > 100) throw badRequest("taxa deve estar entre 0 e 100% ");
    return this.db.withTenant(user.tenantId, async tx => {
      await this.brands.getBrand(tx, input.brandId, user);
      const a = await one(tx, sql`insert into payment_accounts (tenant_id,name,provider,currency,methods,settlement_days)
        values (${user.tenantId},${input.name},${input.provider},${input.currency},${JSON.stringify(input.methods)}::jsonb,${input.settlementDays}) returning id,name,provider,currency,methods,settlement_days`);
      await tx.execute(sql`insert into payment_account_brands (tenant_id,account_id,brand_id) values (${user.tenantId},${a!.id},${input.brandId})`);
      await this.ensureRadarChannel(tx,user.tenantId,input.brandId,{id:String(a!.id),name:String(a!.name),provider:String(a!.provider),currency:String(a!.currency),methods:input.methods});
      await this.audit.log(tx,user.tenantId,user,"payment_account.create",{type:"payment_account",id:a!.id},{brandId:input.brandId,name:input.name});
      return { id:a!.id,name:a!.name,provider:a!.provider,currency:a!.currency,methods:a!.methods,settlementDays:a!.settlement_days };
    });
  }

  async linkPaymentAccount(user: SessionUser, accountId: string, brandId: string) {
    if (!uuid.test(accountId) || !allowedBrand(user, brandId)) throw notFound("conta de pagamento");
    return this.db.withTenant(user.tenantId, async tx => {
      await this.brands.getBrand(tx,brandId,user);
      const a=await one(tx,sql`select id from payment_accounts where id=${accountId}`); if(!a) throw notFound("conta de pagamento");
      await tx.execute(sql`insert into payment_account_brands (tenant_id,account_id,brand_id) values (${user.tenantId},${accountId},${brandId}) on conflict do nothing`);
      const account=await one(tx,sql`select id,name,provider,currency,methods from payment_accounts where id=${accountId}`);
      await this.ensureRadarChannel(tx,user.tenantId,brandId,{id:String(account!.id),name:String(account!.name),provider:String(account!.provider),currency:String(account!.currency),methods:(account!.methods ?? {}) as Record<string,unknown>});
      return {ok:true,accountId,brandId};
    });
  }

  async paymentAccounts(user: SessionUser, brandId: string) {
    if (!allowedBrand(user, brandId)) throw notFound("casa");
    return this.db.withTenant(user.tenantId,async tx=>{
      await this.brands.getBrand(tx,brandId,user);
      return rows(tx,sql`select a.id,a.name,a.provider,a.currency,a.methods,a.settlement_days from payment_accounts a join payment_account_brands l on l.account_id=a.id and l.tenant_id=a.tenant_id where a.tenant_id=${user.tenantId} and l.brand_id=${brandId} order by a.name`);
    });
  }
}
