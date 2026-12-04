import { Injectable } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { badRequest, forbidden, notFound } from "../common/http.js";
import { arr, DbService, one, rows } from "../db/db.service.js";
import { config as appConfig } from "../config.js";
import { ExternalEventKeysService, hashExternalKey } from "./external-event-keys.service.js";

const originListSchema = z.array(z.string().url().max(500)).max(30).transform((items) => [...new Set(items.map((v) => {
  const u = new URL(v);
  if (u.protocol !== "https:" && u.hostname !== "localhost") throw new Error("origin HTTPS obrigatória");
  if (u.pathname !== "/" || u.search || u.hash || u.username || u.password) throw new Error("informe somente a origem, sem caminho ou credenciais");
  return u.origin;
}))]);
const publicEventSchema = z.object({
  key: z.string().min(24).max(80),
  eventId: z.string().min(8).max(100),
  action: z.enum(["page_view","signup","login","deposit","record_hint"]),
  path: z.string().max(500).startsWith("/").refine((v) => !v.includes("?") && !v.includes("#")),
  playerId: z.string().min(1).max(128).optional(),
  transactionId: z.string().min(1).max(128).optional(),
  amount: z.string().regex(/^\d{1,12}(?:\.\d{1,6})?$/).optional(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  selectorHint: z.object({ tag: z.enum(["form","button","a","div"]), marker: z.enum(["signup","login","deposit"]).optional(), fieldNames: z.array(z.string().max(100)).max(30) }).strict().optional(),
}).strict();

@Injectable()
export class PixelConnectService {
  constructor(private readonly db: DbService, private readonly brands: BrandsService, private readonly audit: AuditService, private readonly externalKeys: ExternalEventKeysService) {}

  async setup(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const config = await one(tx, sql`select public_key, allowed_origins, recording_until from pixel_configs where brand_id = ${brandId}`);
      const counts = await one(tx, sql`select count(*) filter (where action='page_view')::int as views,
        count(*) filter (where action='signup')::int as signups, count(*) filter (where action='login')::int as logins,
        count(*) filter (where action='deposit_unconfirmed' and confirmed_at is null)::int as unconfirmed_deposits,
        count(*) filter (where action='deposit_unconfirmed' and confirmed_at is not null)::int as confirmed_deposits
        from pixel_visits where brand_id=${brandId} and occurred_at >= now() - interval '30 days'`);
      const hints = await rows(tx, sql`select event_id, page_path, selector_hint, occurred_at from pixel_visits
        where brand_id=${brandId} and action='record_hint' order by occurred_at desc limit 20`);
      return { configured: Boolean(config), publicKey: config?.public_key ?? null, origins: config?.allowed_origins ?? [], recordingUntil: config?.recording_until ?? null,
        snippet: config?.public_key ? `<script async src="${new URL("/api/v1/public/pixel.js", appConfig.publicBaseUrl)}" data-key="${config.public_key}"></script>` : null,
        funnel: counts ?? { views: 0, signups: 0, logins: 0, unconfirmed_deposits: 0, confirmed_deposits: 0 }, recordingHints: hints };
    });
  }

  async configure(user: SessionUser, brandId: string, rawOrigins: unknown, recordMinutes = 0, ip?: string) {
    let origins: string[];
    try { origins = originListSchema.parse(rawOrigins); }
    catch (error) { throw badRequest(error instanceof Error ? error.message : "origens inválidas"); }
    if (!origins.length) throw badRequest("informe ao menos a origem HTTPS do site da casa");
    if (recordMinutes !== 0 && (recordMinutes < 1 || recordMinutes > 60)) throw badRequest("a gravação pode durar de 1 a 60 minutos");
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const existing = await one(tx, sql`select public_key from pixel_configs where brand_id=${brandId}`);
      const publicKey = existing?.public_key ?? randomBytes(24).toString("base64url");
      const recordingUntil = recordMinutes ? new Date(Date.now() + recordMinutes * 60_000).toISOString() : null;
      await tx.execute(sql`insert into pixel_configs (tenant_id, brand_id, public_key, allowed_origins, recording_until)
        values (${user.tenantId}, ${brandId}, ${publicKey}, ${arr(origins)}::text[], ${recordingUntil})
        on conflict (brand_id) do update set allowed_origins=excluded.allowed_origins, recording_until=excluded.recording_until, updated_at=now()`);
      await this.audit.log(tx, user.tenantId, user, "pixel.configured", { type: "brand", id: brandId }, { origins, recordingMinutes: recordMinutes }, ip);
      return { configured: true, publicKey, origins, recordingUntil, snippet: `<script async src="${new URL("/api/v1/public/pixel.js", appConfig.publicBaseUrl)}" data-key="${publicKey}"></script>` };
    });
  }

  async publicConfig(key: string) {
    const result = await this.db.rawRows(sql`select tenant_id, brand_id, allowed_origins, recording_until from pixel_config_by_key(${key})`);
    return result[0] ?? null;
  }

  async publicRecording(key: string, origin: string | undefined) {
    const config = await this.publicConfig(key);
    if (!config || !origin || !(config.allowed_origins as string[]).includes(origin)) return { recording: false };
    return { recording: Boolean(config.recording_until && Date.parse(String(config.recording_until)) > Date.now()) };
  }

  async publicEvent(raw: unknown, origin: string | undefined) {
    const parsed = publicEventSchema.safeParse(raw);
    if (!parsed.success) throw badRequest("evento de pixel inválido");
    const body = parsed.data;
    const config = await this.publicConfig(body.key);
    if (!config) throw notFound("pixel");
    const origins = config.allowed_origins as string[];
    if (!origin || !origins.includes(origin)) throw forbidden("origem não autorizada para este pixel");
    const tenantId = String(config.tenant_id), brandId = String(config.brand_id);
    const path = body.path.replace(/[\u0000-\u001f\u007f]/g, "").split("/").map((part) => /@|\d{7,}|[0-9a-f]{8}-[0-9a-f-]{27,}/i.test(part) ? "[redacted]" : part).join("/").slice(0, 500);
    if (body.action === "record_hint") {
      if (!config.recording_until || Date.parse(String(config.recording_until)) <= Date.now() || !body.selectorHint) return { accepted: false, recording: false };
      const safeFields = body.selectorHint.fieldNames.filter((name) => !/pass|senha|phone|email|token|secret|card|cvv|otp|document|cpf|address|birth|密码|电话|手机|邮箱|身份证|证件|地址|出生|卡号|验证码/i.test(name)).slice(0, 30);
      await this.saveVisit(tenantId, brandId, body, "record_hint", path, null, null, { tag: body.selectorHint.tag, marker: body.selectorHint.marker ?? null, fieldNames: safeFields });
      return { accepted: true, recording: true };
    }
    if (body.action === "page_view") {
      await this.saveVisit(tenantId, brandId, body, "page_view", path);
      return { accepted: true, action: "page_view" };
    }
    if (body.action === "deposit") {
      const amount = body.amount, currency = body.currency;
      if (!amount || !currency) throw badRequest("depósito do pixel precisa de valor e moeda para entrar no funil");
      const keyHash = body.transactionId ? hashExternalKey(brandId, "transaction", body.transactionId) : null;
      const saved = await this.db.withTenant(tenantId, async (tx) => one(tx, sql`
        insert into pixel_visits (tenant_id, brand_id, event_id, action, page_path, transaction_key_hash, amount, currency)
        values (${tenantId}, ${brandId}, ${body.eventId}, 'deposit_unconfirmed', ${path}, ${keyHash}, ${amount}, ${currency.toUpperCase()})
        on conflict do nothing returning id`));
      return { accepted: Boolean(saved), action: "deposit_unconfirmed", confirmed: false, countsTowardProfit: false };
    }
    if (!body.playerId) throw badRequest("marque o identificador do jogador para cadastro/login do pixel");
    const isSignup = body.action === "signup";
    const event = { event_id: body.eventId, type: isSignup ? "cadastro" : "login", occurred_at: new Date().toISOString(), player_id: body.playerId };
    const externalId = isSignup ? body.playerId : body.eventId;
    const outcome = (await this.externalKeys.ingestCandidates(tenantId, brandId, "pixel", [{ event, externalId, entityType: "player", ...(isSignup ? { externalField: "player_id" as const, eventTypes: ["cadastro"] } : {}) }]))[0]!;
    const playerHash = createHash("sha256").update(`${brandId}\0player\0${body.playerId}`).digest("hex");
    await this.saveVisit(tenantId, brandId, body, isSignup ? "signup" : "login", path, playerHash);
    return { accepted: outcome.status !== "rejected", eventStatus: outcome.status, action: body.action };
  }

  private async saveVisit(tenantId: string, brandId: string, body: z.infer<typeof publicEventSchema>, action: "page_view" | "signup" | "login" | "record_hint", path: string, playerHash: string | null = null, transactionHash: string | null = null, hint?: unknown) {
    await this.db.withTenant(tenantId, (tx) => tx.execute(sql`
      insert into pixel_visits (tenant_id, brand_id, event_id, action, page_path, player_hash, transaction_key_hash, selector_hint)
      values (${tenantId}, ${brandId}, ${body.eventId}, ${action}, ${path}, ${playerHash}, ${transactionHash}, ${hint ? JSON.stringify(hint) : null}::jsonb)
      on conflict (brand_id, event_id) do nothing`));
  }

  script() {
    return `(()=>{const s=document.currentScript,k=s&&s.dataset.key;if(!k)return;const e=new URL('event',s.src.replace(/pixel\\.js(?:\\?.*)?$/,'')),c=new URL('config',s.src.replace(/pixel\\.js(?:\\?.*)?$/,''));const send=(action,x={})=>{const body=JSON.stringify({key:k,eventId:crypto.randomUUID(),action,path:location.pathname.slice(0,500),...x});try{navigator.sendBeacon(e,new Blob([body],{type:'application/json'}))}catch{fetch(e,{method:'POST',headers:{'content-type':'application/json'},body,mode:'cors',keepalive:true})}};send('page_view');document.addEventListener('submit',ev=>{const f=ev.target;if(!(f instanceof HTMLFormElement))return;const a=f.dataset.caiyuanEvent;if(a==='signup'||a==='login')send(a,{playerId:f.dataset.caiyuanPlayerId||''});if(a==='deposit')send('deposit',{transactionId:f.dataset.caiyuanTransactionId,amount:f.dataset.caiyuanAmount,currency:f.dataset.caiyuanCurrency})},true);document.addEventListener('click',ev=>{const el=ev.target instanceof Element?ev.target.closest('[data-caiyuan-event]'):null;if(!el||el instanceof HTMLFormElement)return;const a=el.getAttribute('data-caiyuan-event');if(a==='signup'||a==='login')send(a,{playerId:el.getAttribute('data-caiyuan-player-id')||''});if(a==='deposit')send('deposit',{transactionId:el.getAttribute('data-caiyuan-transaction-id')||undefined,amount:el.getAttribute('data-caiyuan-amount')||undefined,currency:el.getAttribute('data-caiyuan-currency')||undefined})},true);fetch(c+'?key='+encodeURIComponent(k)).then(r=>r.json()).then(v=>{if(!v.recording)return;const seen=new WeakSet();document.addEventListener('focusin',ev=>{const el=ev.target;if(!(el instanceof Element))return;const f=el.closest('form');if(!f||seen.has(f))return;seen.add(f);const blocked=/pass|senha|phone|email|token|secret|card|cvv|otp|document|cpf|address|birth|密码|电话|手机|邮箱|身份证|证件|地址|出生|卡号|验证码/i;const fields=[...f.elements].filter(x=>(x instanceof HTMLInputElement&&x.type!=='password')||x instanceof HTMLSelectElement).map(x=>x.name||x.id).filter(x=>x&&!blocked.test(x)).slice(0,30);send('record_hint',{selectorHint:{tag:f.tagName.toLowerCase(),marker:f.getAttribute('data-caiyuan-event')||undefined,fieldNames:fields}})},true)})})})();`;
  }
}
