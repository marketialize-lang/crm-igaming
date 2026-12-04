import { Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { arr, DbService, one } from "../db/db.service.js";
import { IngestService } from "../ingest/ingest.service.js";

export type ExternalEventSource = "spreadsheet" | "pixel" | "postback" | "database";
export type ExternalEntityType = "player" | "transaction" | "bet" | "bonus";
export interface ExternalEventCandidate {
  event: Record<string, unknown>;
  externalId: string;
  entityType: ExternalEntityType;
  /** Payload property used to detect a matching record already accepted by the unchanged v1 webhook. */
  externalField?: "player_id" | "transaction_id" | "bet_id" | "bonus_grant_id";
  /** v1 event types that represent the same business fact, for safe legacy-webhook lookup. */
  eventTypes?: string[];
}

export function hashExternalKey(brandId: string, entityType: ExternalEntityType, externalId: string) {
  return createHash("sha256").update(`${brandId}\0${entityType}\0${externalId.trim()}`).digest("hex");
}

@Injectable()
export class ExternalEventKeysService {
  constructor(private readonly db: DbService, private readonly ingest: IngestService) {}

  async ingestCandidates(tenantId: string, brandId: string, source: ExternalEventSource, candidates: ExternalEventCandidate[]) {
    const hashes = candidates.map((candidate) => hashExternalKey(brandId, candidate.entityType, candidate.externalId));
    const claims = await this.db.withTenant(tenantId, async (tx) => {
      const acquired: boolean[] = [];
      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i]!;
        const keyHash = hashes[i]!;
        const existsInV1 = candidate.externalField
          ? await one(tx, sql`
              select 1 from events_raw
              where brand_id = ${brandId} and status <> 'rejected'
                and payload->>${candidate.externalField} = ${candidate.externalId.trim()}
              and (${candidate.eventTypes?.length ? sql`type = any(${arr(candidate.eventTypes)}::text[])` : sql`true`})
              limit 1`)
          : undefined;
        if (existsInV1) {
          if (source !== "pixel" && candidate.entityType === "transaction" && candidate.event.type === "deposito") {
            await tx.execute(sql`update pixel_visits set confirmed_at = coalesce(confirmed_at, now()), confirmation_source = coalesce(confirmation_source, ${source})
              where brand_id=${brandId} and transaction_key_hash=${keyHash} and action='deposit_unconfirmed'`);
          }
          acquired.push(false);
          continue;
        }
        const claim = await one(tx, sql`
          insert into external_event_keys (tenant_id, brand_id, entity_type, key_hash, source, state, reserved_at)
          values (${tenantId}, ${brandId}, ${candidate.entityType}, ${keyHash}, ${source}, 'reserved', now())
          on conflict (brand_id, entity_type, key_hash) do update
            set source = excluded.source, state = 'reserved', reserved_at = now()
            where external_event_keys.state = 'reserved'
              and external_event_keys.reserved_at < now() - interval '10 minutes'
          returning key_hash`);
        acquired.push(Boolean(claim));
      }
      return acquired;
    });

    const eventIndexes = candidates.map((_, i) => i).filter((i) => claims[i]);
    const eventCandidates = eventIndexes.map((i) => candidates[i]!);
    const outcomes: Array<{ eventId: string | null; status: "accepted" | "duplicate" | "rejected"; reason?: string }> = [];
    for (let i = 0; i < candidates.length; i++) {
      if (!claims[i]) outcomes[i] = { eventId: String(candidates[i]!.event.event_id ?? ""), status: "duplicate" };
    }
    try {
      const ingested = eventCandidates.length ? await this.ingest.ingestInternalDetailed(tenantId, brandId, eventCandidates.map((candidate) => candidate.event)) : [];
      eventIndexes.forEach((index, i) => { outcomes[index] = ingested[i]!; });
      await this.db.withTenant(tenantId, async (tx) => {
        for (const index of eventIndexes) {
          const candidate = candidates[index]!;
          const hash = hashExternalKey(brandId, candidate.entityType, candidate.externalId);
          const outcome = outcomes[index]!;
          if (outcome.status === "rejected") {
            await tx.execute(sql`delete from external_event_keys where brand_id = ${brandId} and entity_type = ${candidate.entityType} and key_hash = ${hash} and state = 'reserved'`);
          } else {
            await tx.execute(sql`update external_event_keys set state = 'accepted' where brand_id = ${brandId} and entity_type = ${candidate.entityType} and key_hash = ${hash}`);
            if (source !== "pixel" && candidate.entityType === "transaction" && candidate.event.type === "deposito") {
              await tx.execute(sql`update pixel_visits set confirmed_at = coalesce(confirmed_at, now()), confirmation_source = coalesce(confirmation_source, ${source})
                where brand_id=${brandId} and transaction_key_hash=${hash} and action='deposit_unconfirmed'`);
            }
          }
        }
      });
    } catch (error) {
      await this.db.withTenant(tenantId, async (tx) => {
        for (const index of eventIndexes) {
          const candidate = candidates[index]!;
          const hash = hashExternalKey(brandId, candidate.entityType, candidate.externalId);
          await tx.execute(sql`delete from external_event_keys where brand_id = ${brandId} and entity_type = ${candidate.entityType} and key_hash = ${hash} and state = 'reserved'`);
        }
      });
      throw error;
    }

    return outcomes;
  }
}
