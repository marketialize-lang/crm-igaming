import { sql } from "drizzle-orm";
import { bmTemplateStatus, tierDailyLimit, type GatewayEvent } from "@crm/shared";
import { arr, one, rows, type Row, type Tx } from "../db/db.service.js";
import type { AuditService } from "../audit/audit.service.js";
import type { RealtimeService } from "../realtime/realtime.service.js";
import type { WaBusService } from "./wa-bus.service.js";
import { accountConfigFromRow } from "./account-config.js";

type Ev<T extends GatewayEvent["type"]> = Extract<GatewayEvent, { type: T }>;
export interface BmEventDeps {
  audit: AuditService;
  realtime: RealtimeService;
  bus: WaBusService;
}

/**
 * Pausa as campanhas de BM em andamento que usam o numero (ou o modelo) com problema. Nao troca de BM nem de numero:
 * so para e avisa; quem retoma e uma pessoa (POST campaigns/:id/resume).
 */
export async function pauseBmCampaigns(
  tx: Tx, deps: BmEventDeps, o: { tenantId: string; brandId: string; accountId?: string; templateId?: string; reason: string; code: string }, after: (() => void)[],
): Promise<string[]> {
  const where = o.accountId ? sql`${o.accountId}::uuid = any(bm_account_ids)` : sql`bm_template_id = ${o.templateId ?? null}`;
  const paused = await rows(tx, sql`
    update campaigns set status = 'pausada', pause_reason = ${o.reason.slice(0, 300)}, paused_at = now()
    where brand_id = ${o.brandId} and bm_id is not null and status = 'enviando' and ${where} returning id, name`);
  for (const c of paused) {
    await deps.audit.log(tx, o.tenantId, null, "campaign.auto_pause", { type: "campaign", id: c.id }, { code: o.code, reason: o.reason.slice(0, 300), accountId: o.accountId ?? null });
    after.push(() => deps.realtime.emitManagers(o.tenantId, o.brandId, { type: "wa.bm_alert", brandId: o.brandId, level: "critical", code: "campaign_paused", campaignId: c.id, campaignName: c.name, reason: o.reason }));
  }
  if (paused.length) after.push(() => deps.realtime.emitAdmins(o.tenantId, { type: "audit.alert", action: "campaign.auto_pause", by: "gateway", at: new Date().toISOString() }));
  return paused.map((c) => c.id as string);
}

/** Numero com problema: qualidade vermelha ou conta restringida/banida (desconectado e tratado no ritmo, sem pausar a campanha). */
export function numberIsBlocking(status: string | undefined | null, quality: string | undefined | null): "red" | "restricted" | "banned" | null {
  if (status === "banned") return "banned";
  if (status === "restricted") return "restricted";
  if (quality === "RED") return "red";
  return null;
}

export async function guardAccount(tx: Tx, deps: BmEventDeps, tenantId: string, brandId: string, accountId: string, status: string | undefined | null, quality: string | undefined | null, after: (() => void)[]) {
  const problem = numberIsBlocking(status, quality);
  if (!problem) return;
  const acc = await one(tx, sql`select label, phone_number from wa_accounts where id = ${accountId}`);
  const what = problem === "red" ? "qualidade VERMELHA" : problem === "banned" ? "conta banida pela Meta" : "conta restringida pela Meta";
  await pauseBmCampaigns(tx, deps, { tenantId, brandId, accountId, reason: `numero ${acc?.phone_number ?? acc?.label ?? accountId}: ${what}`, code: `number_${problem}` }, after);
}

/** Eventos da BM de disparo (gateway -> API). */
export async function applyBmEvent(tx: Tx, ev: GatewayEvent, deps: BmEventDeps, after: (() => void)[]): Promise<boolean> {
  const { tenantId, brandId } = ev;
  switch (ev.type) {
    case "bm.synced":
      await onBmSynced(tx, ev, deps, after);
      return true;
    case "bm.template_submitted": {
      const t = await one(tx, sql`select id, name from wa_bm_templates where id = ${ev.templateId}::uuid and bm_id = ${ev.bmId}::uuid and brand_id = ${brandId}`);
      if (!t) return true;
      if (ev.ok) {
        await tx.execute(sql`update wa_bm_templates set status = 'pending', reason = null, meta_template_id = ${ev.metaTemplateId ?? null}, submitted_at = now(), status_at = now(), updated_at = now() where id = ${t.id}`);
      } else {
        await tx.execute(sql`update wa_bm_templates set status = 'rejected', reason = ${(ev.error ?? "recusado pela Meta no envio").slice(0, 500)}, status_at = now(), updated_at = now() where id = ${t.id}`);
        after.push(() => deps.realtime.emitManagers(tenantId, brandId, { type: "wa.bm_alert", brandId, level: "warning", code: "template_rejected", bmId: ev.bmId, templateId: t.id, templateName: t.name, reason: ev.error ?? null }));
      }
      await deps.audit.log(tx, tenantId, null, ev.ok ? "wa.bm_template_submitted" : "wa.bm_template_submit_failed", { type: "wa_bm_template", id: t.id }, { ok: ev.ok, errorCode: ev.errorCode ?? null });
      return true;
    }
    case "bm.template_status": {
      const bm = await one(tx, sql`select id from wa_business_accounts where waba_id = ${ev.wabaId} and brand_id = ${brandId} and removed_at is null`);
      if (!bm) return true;
      const status = bmTemplateStatus(ev.status);
      const flagged = String(ev.status).toUpperCase() === "FLAGGED";
      const reason = ev.reason ?? (flagged ? "qualidade baixa (FLAGGED): a Meta pode pausar este modelo" : null);
      const t = await one(tx, sql`
        update wa_bm_templates set status = ${status}, reason = ${status === "approved" && !flagged ? null : reason}, status_at = now(), updated_at = now(),
               meta_template_id = coalesce(${ev.metaTemplateId}, meta_template_id)
        where bm_id = ${bm.id} and name = ${ev.name} and language = ${ev.language} returning id, name, status`);
      if (!t) return true;
      await deps.audit.log(tx, tenantId, null, "wa.bm_template_status", { type: "wa_bm_template", id: t.id }, { status, metaStatus: ev.status });
      if (status === "rejected" || status === "paused" || status === "disabled" || flagged) {
        after.push(() => deps.realtime.emitManagers(tenantId, brandId, { type: "wa.bm_alert", brandId, level: flagged ? "warning" : "critical", code: `template_${status}`, bmId: bm.id, templateId: t.id, templateName: t.name, reason }));
      }
      if (status === "paused" || status === "disabled" || status === "rejected") {
        await pauseBmCampaigns(tx, deps, { tenantId, brandId, templateId: t.id, reason: `modelo ${t.name} ${status === "paused" ? "pausado" : status === "disabled" ? "desativado" : "recusado"} pela Meta`, code: `template_${status}` }, after);
      }
      after.push(() => deps.realtime.emitManagers(tenantId, brandId, { type: "wa.bm_template", brandId, bmId: bm.id, templateId: t.id, status }));
      return true;
    }
    default:
      return false;
  }
}

async function onBmSynced(tx: Tx, ev: Ev<"bm.synced">, deps: BmEventDeps, after: (() => void)[]) {
  const { tenantId, brandId } = ev;
  const bm = await one(tx, sql`select * from wa_business_accounts where id = ${ev.bmId}::uuid and brand_id = ${brandId} and removed_at is null`);
  if (!bm) return;
  if (!ev.ok) {
    await tx.execute(sql`update wa_business_accounts set status = 'error', last_error = ${(ev.error ?? "falha ao validar a BM").slice(0, 300)}, last_synced_at = now(), updated_at = now() where id = ${bm.id}`);
    await deps.audit.log(tx, tenantId, null, "wa.bm_sync_failed", { type: "wa_bm", id: bm.id }, { errorCode: ev.errorCode ?? null });
    after.push(() => deps.realtime.emitManagers(tenantId, brandId, { type: "wa.bm_alert", brandId, level: "critical", code: "bm_error", bmId: bm.id, reason: ev.error ?? null }));
    return;
  }
  const notes: string[] = [];
  const seen: string[] = [];
  const upserts: Row[] = [];
  for (const n of ev.phoneNumbers) {
    seen.push(n.phoneNumberId);
    const tierLimit = tierDailyLimit(n.messagingTier);
    const existing = await one(tx, sql`select * from wa_accounts where bm_id = ${bm.id} and bm_phone_id = ${n.phoneNumberId} order by removed_at nulls first limit 1`);
    if (existing?.removed_at) continue; // o dono removeu este numero: nao ressuscita
    let row: Row | undefined;
    if (existing) {
      row = await one(tx, sql`
        update wa_accounts set phone_number = ${n.phoneNumber}, status = ${n.status}, quality = ${n.quality}, messaging_tier = ${n.messagingTier}, last_error = null,
               cloud = case when cloud is null then null else cloud || jsonb_build_object('accessTokenEnc', ${bm.access_token_enc}::text, 'wabaId', ${bm.waba_id}::text, 'apiVersion', ${bm.api_version}::text) end,
               updated_at = now()
        where id = ${existing.id} returning *`);
    } else {
      const cloud = bm.simulated ? null : { phoneNumberId: n.phoneNumberId, wabaId: bm.waba_id, accessTokenEnc: bm.access_token_enc, apiVersion: bm.api_version };
      row = await one(tx, sql`
        insert into wa_accounts (tenant_id, brand_id, provider, label, phone_number, enabled, daily_limit, cloud, simulated, status, quality, messaging_tier, bm_id, bm_phone_id, created_by)
        values (${tenantId}, ${brandId}, ${bm.simulated ? "simulated" : "cloud"}, ${(n.verifiedName ?? n.phoneNumber).slice(0, 80)}, ${n.phoneNumber}, true,
                ${Math.min(tierLimit ?? 250, 100_000)}, ${cloud ? JSON.stringify(cloud) : null}::jsonb, ${bm.simulated ? "{}" : null}::jsonb,
                ${n.status}, ${n.quality}, ${n.messagingTier}, ${bm.id}, ${n.phoneNumberId}, ${bm.created_by ?? null})
        on conflict do nothing returning *`);
      if (!row) {
        notes.push(`${n.phoneNumber} ja esta cadastrado em outra conta`);
        continue;
      }
    }
    upserts.push(row!);
    await guardAccount(tx, deps, tenantId, brandId, row!.id, n.status, n.quality, after);
  }
  // Numero que saiu da WABA: marca desconectado (nao apaga historico).
  await tx.execute(sql`
    update wa_accounts set status = 'disconnected', last_error = 'numero nao esta mais na WABA', updated_at = now()
    where bm_id = ${bm.id} and removed_at is null and not (bm_phone_id = any(${arr(seen)}::text[]))`);

  if (ev.templates) {
    for (const t of ev.templates) {
      await tx.execute(sql`
        insert into wa_bm_templates (tenant_id, brand_id, bm_id, name, language, category, components, status, reason, meta_template_id, origin, status_at)
        values (${tenantId}, ${brandId}, ${bm.id}, ${t.name}, ${t.language}, ${String(t.category).toUpperCase()}, ${JSON.stringify(t.components ?? [])}::jsonb,
                ${bmTemplateStatus(t.status)}, ${t.reason}, ${t.id}, 'meta', now())
        on conflict (bm_id, name, language) do update set status = excluded.status, reason = excluded.reason, meta_template_id = coalesce(excluded.meta_template_id, wa_bm_templates.meta_template_id),
          category = excluded.category, components = case when wa_bm_templates.origin = 'crm' then wa_bm_templates.components else excluded.components end, status_at = now(), updated_at = now()`);
    }
  }
  await tx.execute(sql`
    update wa_business_accounts set status = 'connected', last_error = ${notes.length ? notes.join("; ").slice(0, 300) : null}, last_synced_at = now(),
           name = case when name = '' then ${ev.name ?? "BM"} else name end, updated_at = now() where id = ${bm.id}`);
  await deps.audit.log(tx, tenantId, null, "wa.bm_synced", { type: "wa_bm", id: bm.id }, { numbers: ev.phoneNumbers.length, templates: ev.templates?.length ?? null });
  const cmds = upserts.map((r) => accountConfigFromRow(r));
  after.push(() => {
    for (const account of cmds) deps.bus.control({ type: "account.upsert", account }).catch(() => undefined);
    deps.realtime.emitManagers(tenantId, brandId, { type: "wa.bm_synced", brandId, bmId: bm.id, numbers: ev.phoneNumbers.length });
  });
}

