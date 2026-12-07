import { Injectable, type OnModuleInit, type OnModuleDestroy } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows } from "../db/db.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { AuditService } from "../audit/audit.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { safeRequest } from "../common/safe-fetch.js";
import { ApiException, forbidden, notFound } from "../common/http.js";
import { config } from "../config.js";
import { LicenseService } from "../license/license.service.js";
import { IngestService, validateEvent } from "../ingest/ingest.service.js";
import { apiProfileSchema, importApiProfile, rowArray, leafPaths, readPath, suggestRules, mapApiRow, routeUrl, type ApiProfile, type ConnectionInput } from "./api-profile.js";

// A single replaceable transport for isolated tests; production always uses DNS pinning and TLS.
export const apiConnectionTransport = { request: safeRequest };
const problem = (code: string, status = 400) => new ApiException(status, code, code);
const safe = (fn: () => unknown) => { try { return fn(); } catch { throw problem("api_profile_invalid"); } };
interface Summary { fetched: number; accepted: number; duplicate: number; rejected: number; outsidePeriod: number; from: string; to: string; checkedAt: string; issues: Array<{ route: string; row: number; code: string }>; }
const blank = (from: string, to: string): Summary => ({ fetched: 0, accepted: 0, duplicate: 0, rejected: 0, outsidePeriod: 0, from, to, checkedAt: new Date().toISOString(), issues: [] });

@Injectable()
export class ApiConnectionsService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(private readonly db: DbService, private readonly brands: BrandsService, private readonly audit: AuditService,
    private readonly crypto: CryptoService, private readonly ingest: IngestService, private readonly license: LicenseService) {}
  onModuleInit() { if (config.runWorkers) { this.timer = setInterval(() => { void this.runDue().catch(() => undefined); }, 60_000); this.timer.unref(); } }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  private localOnly() { if (config.deploymentMode !== "self_hosted") throw problem("api_requires_own_installation", 403); }
  private owner(u: SessionUser) { this.localOnly(); if (u.role !== "owner" && u.role !== "admin") throw forbidden(); }
  private async brand(u: SessionUser, id: string) { this.owner(u); return this.db.withTenant(u.tenantId, (tx) => this.brands.getBrand(tx, id, u)); }
  private async canIngest(tenantId: string) { const e = await this.license.assertWritable(tenantId); if (e.demoOnly) throw problem("api_trial_license_required", 403); }
  async importProfile(u: SessionUser, brandId: string, input: unknown) { await this.brand(u, brandId); return safe(() => importApiProfile(input)); }
  async period(u: SessionUser, brandId: string, body: { preset: string; from?: string; to?: string }) {
    const b = await this.brand(u, brandId);
    const tz = String(b.settings?.timezone ?? "UTC");
    if (body.preset === "now") return { startAt: new Date().toISOString(), endAt: null, timezone: tz };
    const result = await this.db.withTenant(u.tenantId, (tx) => one(tx, sql`select
      case when ${body.preset}='custom' then ${body.from ?? null}::date::timestamp at time zone ${tz}
           when ${body.preset}='today' then date_trunc('day',now() at time zone ${tz}) at time zone ${tz}
           when ${body.preset}='week' then date_trunc('week',now() at time zone ${tz}) at time zone ${tz}
           when ${body.preset}='month' then date_trunc('month',now() at time zone ${tz}) at time zone ${tz}
           else (date_trunc('day',now() at time zone ${tz}) - interval '29 days') at time zone ${tz} end as start_at,
      case when ${body.preset}='custom' then (${body.to ?? null}::date + 1)::timestamp at time zone ${tz} else now() end as end_at`));
    return { startAt: new Date(result!.start_at).toISOString(), endAt: new Date(result!.end_at).toISOString(), timezone: tz };
  }
  private auth(p: ApiProfile, key?: string): Record<string, string> {
    if (p.auth !== "none" && !key) throw problem("api_credential_required");
    return { accept: "application/json", ...(p.auth === "bearer" ? { Authorization: `Bearer ${key}` } : p.auth === "header" ? { [p.authHeader]: key! } : {}) };
  }
  private async fetch(p: ApiProfile, index: number, key: string | undefined, from: string, to: string, page: number, cursor?: string) {
    const route = p.routes[index]!;
    try {
      const res = await apiConnectionTransport.request(routeUrl(p, route, from, to, page, cursor), {
        method: "GET", headers: this.auth(p, key), timeoutMs: 10_000, maxBytes: 2_000_001, ports: [443, 8443],
      });
      if (res.status === 401 || res.status === 403) throw problem("api_auth_failed");
      if (res.status === 429) throw problem("api_rate_limited");
      if (res.status < 200 || res.status >= 300 || res.body.length > 2_000_000) throw problem("api_fetch_failed");
      const body = JSON.parse(res.text) as unknown;
      const next = route.cursorPath ? readPath(body, route.cursorPath) : undefined;
      if (route.pageMode === "cursor" && next !== undefined && next !== null && (typeof next !== "string" && typeof next !== "number" || String(next).length > 500 || /[\r\n]/.test(String(next)))) throw problem("api_fetch_failed");
      return { rows: rowArray(body, route.rowsPath), nextCursor: next === undefined || next === null || next === "" ? undefined : String(next) };
    } catch (e) { if (e instanceof ApiException) throw e; throw problem("api_fetch_failed"); }
  }
  async preview(u: SessionUser, brandId: string, input: ConnectionInput) {
    await this.brand(u, brandId);
    this.auth(input.profile, input.credential);
    const until = input.endAt ?? new Date().toISOString();
    const results = [];
    for (let i = 0; i < input.profile.routes.length; i++) {
      const route = input.profile.routes[i]!;
      try {
        const { rows: data } = await this.fetch(input.profile, i, input.credential, input.startAt, until, 1);
        const fields = [...new Set(data.slice(0, 20).flatMap((r) => leafPaths(r)))].slice(0, 150);
        const suggested = suggestRules(fields, route.type);
        const rules = route.rules.length ? route.rules : suggested;
        const tested = data.slice(0, 20).map((r, row) => {
          try { const e = mapApiRow(r, { ...route, rules }); const v = validateEvent(e); return { row: row + 1, valid: v.ok,
            type: v.ok ? v.event.type : null, occurredAt: v.ok ? v.event.occurred_at : null,
            amount: v.ok ? v.event.amount ?? null : null, currency: v.ok ? v.event.currency ?? null : null,
            fields: v.ok ? [] : ((v.details as Array<{ path: string[] }> | undefined) ?? []).map((x) => x.path.join(".")).slice(0, 8) }; }
          catch { return { row: row + 1, valid: false, fields: ["mapping"] }; }
        });
        results.push({ route: i, fields, rules, tested, rows: data.length, dateFilteredByApi: !!route.sinceParam && !!route.untilParam, error: null });
      } catch (e) { results.push({ route: i, fields: [], rules: route.rules, tested: [], rows: 0, dateFilteredByApi: !!route.sinceParam && !!route.untilParam, error: e instanceof ApiException ? (e.getResponse() as any).error.code : "api_fetch_failed" }); }
    }
    return { checkedAt: new Date().toISOString(), from: input.startAt, to: until, results };
  }
  async create(u: SessionUser, brandId: string, input: ConnectionInput, ip?: string) {
    await this.brand(u, brandId); await this.canIngest(u.tenantId); this.auth(input.profile, input.credential);
    if (input.profile.routes.some((r) => !r.rules.length)) throw problem("api_mapping_required");
    const id = randomUUID();
    await this.db.withTenant(u.tenantId, async (tx) => {
      const n = await one(tx, sql`select count(*)::int as n from api_connections where brand_id=${brandId}`);
      if ((n?.n ?? 0) >= 10) throw problem("api_connection_limit");
      await tx.execute(sql`insert into api_connections(id,tenant_id,brand_id,name,config_enc,credential_enc,start_at,end_at,interval_seconds,live_after,follow_live)
        values(${id},${u.tenantId},${brandId},${input.profile.name},${this.crypto.encrypt(JSON.stringify(input.profile), u.tenantId + ":api:" + id)},
        ${input.credential ? this.crypto.encrypt(input.credential, u.tenantId + ":credential:" + id) : null},${input.startAt}::timestamptz,${input.endAt}::timestamptz,${input.intervalSeconds},${input.enableAutomations ? new Date().toISOString() : null}::timestamptz,${input.followLive})`);
      await this.audit.log(tx, u.tenantId, u, "api_connection.create", { type: "api_connection", id }, { brandId, routes: input.profile.routes.length, startAt: input.startAt, endAt: input.endAt }, ip);
    });
    return { id };
  }
  async list(u: SessionUser, brandId: string) {
    const b = await this.brand(u, brandId);
    return this.db.withTenant(u.tenantId, async (tx) => {
      const list = await rows(tx, sql`select id,name,start_at,end_at,synced_until,live_after,active,interval_seconds,last_run_at,last_status,last_result,lease_until,created_at from api_connections where brand_id=${brandId} order by created_at desc`);
      const out = [];
      for (const c of list) {
        const states = await rows(tx, sql`select e.status,count(*)::int as count,min(e.occurred_at) as first_event,max(e.occurred_at) as last_event,max(e.received_at) as last_received
          from api_connection_events x join events_raw e on e.brand_id=x.brand_id and e.event_id=x.event_id and e.status<>'rejected'
          where x.connection_id=${c.id} and x.brand_id=${brandId} group by e.status`);
        out.push({ ...c, timezone: b.settings?.timezone ?? "UTC", states });
      }
      return out;
    });
  }
  async export(u: SessionUser, brandId: string, id: string) {
    await this.brand(u, brandId);
    const row = await this.db.withTenant(u.tenantId, (tx) => one(tx, sql`select config_enc from api_connections where id=${id} and brand_id=${brandId}`));
    if (!row) throw notFound();
    return apiProfileSchema.parse(JSON.parse(this.crypto.decrypt(row.config_enc, u.tenantId + ":api:" + id)));
  }
  async toggle(u: SessionUser, brandId: string, id: string, active: boolean, ip?: string) {
    await this.brand(u, brandId); if (active) await this.canIngest(u.tenantId);
    await this.db.withTenant(u.tenantId, async (tx) => {
      const c = await one(tx, sql`update api_connections set active=${active},next_run_at=now(),updated_at=now() where id=${id} and brand_id=${brandId} returning id`);
      if (!c) throw notFound();
      await this.audit.log(tx,u.tenantId,u,"api_connection.toggle",{type:"api_connection",id},{active},ip);
    });
    return { active };
  }
  async remove(u: SessionUser, brandId: string, id: string) {
    await this.brand(u, brandId);
    await this.db.withTenant(u.tenantId, async (tx) => {
      const c = await one(tx, sql`delete from api_connections where id=${id} and brand_id=${brandId} and (lease_until is null or lease_until<now()) returning id`);
      if (!c) throw problem("api_busy_or_missing", 409);
      await this.audit.log(tx,u.tenantId,u,"api_connection.remove",{type:"api_connection",id},{});
    });
    return { ok: true };
  }
  async run(u: SessionUser, brandId: string, id: string) { await this.brand(u,brandId); await this.canIngest(u.tenantId); return this.sync(u.tenantId,brandId,id); }
  private async runDue() {
    this.localOnly();
    for (const c of await this.db.rawRows(sql`select * from due_api_connections()`)) {
      try { await this.canIngest(c.tenant_id); await this.sync(c.tenant_id,c.brand_id,c.id); } catch { /* no provider data in logs */ }
    }
  }
  private async sync(tenantId: string, brandId: string, id: string) {
    const token = randomUUID();
    const row = await this.db.withTenant(tenantId, (tx) => one(tx, sql`update api_connections set lease_token=${token},lease_until=now()+interval '3 minutes',last_run_at=now(),last_status='running'
      where id=${id} and brand_id=${brandId} and (lease_until is null or lease_until<now()) returning *`));
    if (!row) throw problem("api_busy_or_missing",409);
    const profile = apiProfileSchema.parse(JSON.parse(this.crypto.decrypt(row.config_enc,tenantId+":api:"+id)));
    const key = row.credential_enc ? this.crypto.decrypt(row.credential_enc,tenantId+":credential:"+id) : undefined;
    const resume = row.continuation as { route: number; page: number; from: string; to: string; summary: Summary; previousPageHash?: string; cursorEnc?: string } | null;
    const from = resume?.from ?? new Date(Math.max(new Date(row.start_at).getTime(), row.synced_until ? new Date(row.synced_until).getTime() - 60_000 : 0)).toISOString();
    const to = resume?.to ?? new Date(Math.min(Date.now(), row.end_at ? new Date(row.end_at).getTime() : Infinity)).toISOString();
    const summary = resume?.summary ?? blank(from,to);
    let routeIndex = resume?.route ?? 0, page = resume?.page ?? 1, previousPageHash = resume?.previousPageHash;
    let cursor = resume?.cursorEnc ? this.crypto.decrypt(resume.cursorEnc, tenantId + ":api-page:" + id) : undefined;
    let status = "ok", continuation: unknown = null;
    const deadline = Date.now()+40_000;
    try {
      if (Date.parse(to) < Date.parse(from)) throw problem("api_period_not_started");
      let requests = 0;
      while (routeIndex < profile.routes.length) {
        const route = profile.routes[routeIndex]!;
        if (++requests > 10 || Date.now()>deadline) { status="partial"; continuation={route:routeIndex,page,from,to,summary,previousPageHash,...(cursor?{cursorEnc:this.crypto.encrypt(cursor,tenantId+":api-page:"+id)}:{})}; break; }
        await this.canIngest(tenantId);
        const response = await this.fetch(profile,routeIndex,key,from,to,page,cursor);
        const records = response.rows;
        summary.fetched += records.length;
        const pageHash = records.length ? createHash("sha256").update(JSON.stringify(records)).digest("hex") : undefined;
        if (route.pageParam && page > 1 && records.length >= route.pageSize && pageHash === previousPageHash) throw problem("api_pagination_not_advancing");
        const valid: Record<string,unknown>[] = [];
        for (let i=0;i<records.length;i++) {
          let event: Record<string,unknown>;
          try { event=mapApiRow(records[i]!,route); } catch { summary.rejected++; if(summary.issues.length<20)summary.issues.push({route:route.name,row:(page-1)*route.pageSize+i+1,code:"mapping"}); continue; }
          const v=validateEvent(event);
          if (!v.ok) { summary.rejected++; if(summary.issues.length<20)summary.issues.push({route:route.name,row:(page-1)*route.pageSize+i+1,code:"invalid_event"}); continue; }
          const at=Date.parse(v.event.occurred_at);
          if(at<Date.parse(from)||at>=Date.parse(to)){summary.outsidePeriod++;continue;}
          valid.push(v.event);
        }
        const lease = await this.db.withTenant(tenantId,(tx)=>one(tx,sql`update api_connections set lease_until=now()+interval '3 minutes'
          where id=${id} and lease_token=${token} returning id`));
        if(!lease)throw problem("api_busy_or_missing",409);
        const outcomes=await this.ingest.ingestInternalDetailed(tenantId,brandId,valid, { liveAfter: row.live_after ? new Date(row.live_after) : undefined });
        for(const o of outcomes)summary[o.status === "accepted" ? "accepted" : o.status === "duplicate" ? "duplicate" : "rejected"]++;
        await this.db.withTenant(tenantId,async(tx)=>{
          for(const o of outcomes)if(o.status!=="rejected"&&o.eventId)await tx.execute(sql`insert into api_connection_events(tenant_id,brand_id,connection_id,event_id,route_name)
            values(${tenantId},${brandId},${id},${o.eventId},${route.name}) on conflict do nothing`);
        });
        if (route.pageMode === "cursor") {
          if (response.nextCursor && response.nextCursor === cursor) throw problem("api_pagination_not_advancing");
          if (response.nextCursor) { cursor=response.nextCursor; page++; }
          else { routeIndex++; page=1; cursor=undefined; }
          previousPageHash=undefined;
        } else if(route.pageParam && records.length>=route.pageSize){page++;previousPageHash=pageHash;}else{routeIndex++;page=1;previousPageHash=undefined;}
        // Durable continuation lets large imports resume after a crash; accepted rows deduplicate on replay.
        continuation={route:routeIndex,page,from,to,summary,previousPageHash,...(cursor?{cursorEnc:this.crypto.encrypt(cursor,tenantId+":api-page:"+id)}:{})};
        await this.db.withTenant(tenantId,(tx)=>tx.execute(sql`update api_connections set continuation=${JSON.stringify(continuation)}::jsonb where id=${id} and lease_token=${token}`));
      }
      if(routeIndex>=profile.routes.length){continuation=null;if(summary.rejected)status="invalid_data";}
    } catch(e) { status=e instanceof ApiException?(e.getResponse() as any).error.code:"api_fetch_failed"; }
    summary.checkedAt=new Date().toISOString();
    await this.db.withTenant(tenantId,(tx)=>tx.execute(sql`update api_connections set lease_token=null,lease_until=null,last_status=${status},last_result=${JSON.stringify(summary)}::jsonb,
      continuation=${JSON.stringify(continuation)}::jsonb, synced_until=case when ${status}='ok' then ${to}::timestamptz else synced_until end,
      end_at=case when ${status}='ok' and end_at is not null and end_at<=${to}::timestamptz and follow_live then null else end_at end,
      active=case when ${status}='ok' and end_at is not null and end_at<=${to}::timestamptz and not follow_live then false else active end,
      next_run_at=now()+make_interval(secs=>interval_seconds),updated_at=now() where id=${id} and lease_token=${token}`));
    return { status,...summary };
  }
}
