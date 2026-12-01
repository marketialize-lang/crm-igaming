import { createHash, randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";
import type { SessionUser } from "@crm/shared";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { AuditService } from "../audit/audit.service.js";
import { allowedBrand } from "../auth/permissions.js";
import { iso, notFound } from "../common/http.js";
import { DbService, one, type Tx } from "../db/db.service.js";
import { DAY_MS, UUID } from "../money/common.js";
import { CommissionService } from "./commission.service.js";

const DEFAULT_DAYS = 90;
const TOKEN = /^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.[A-Za-z0-9_-]{43}$/;
const hash = (token: string) => createHash("sha256").update(token).digest();
const missingLink = () => notFound("link do extrato");

export const statementLinkCreate = z.object({ days: z.number().int().min(1).max(365).default(DEFAULT_DAYS) });
export const statementLinkRead = z.object({
  token: z.string().max(80),
  period: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/).optional(),
  offset: z.number().int().min(0).max(2_147_483_647).default(0),
});
export const statementLinkContest = z.object({
  token: z.string().max(80),
  period: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/),
  comment: z.string().trim().min(3).max(2000),
});

@Injectable()
export class StatementLinkService {
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly commission: CommissionService) {}

  private async checkInfluencer(tx: Tx, user: SessionUser, id: string, lock = false) {
    if (!UUID.test(id)) throw notFound("influenciador");
    const inf = await one(tx, sql`select brand_id from influencers where id = ${id} ${lock ? sql`for update` : sql``}`);
    if (!inf || !allowedBrand(user, inf.brand_id)) throw notFound("influenciador");
  }

  async status(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.checkInfluencer(tx, user, id);
      const link = await one(tx, sql`select expires_at from influencer_statement_links where influencer_id = ${id} and expires_at > now()`);
      return { expiresAt: iso(link?.expires_at) };
    });
  }

  async create(user: SessionUser, id: string, days: number, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.checkInfluencer(tx, user, id, true);
      await this.remove(tx, user, id, ip);
      // O identificador do tenant encaminha a consulta para a RLS. O segredo aleatório autentica o link.
      const token = `${user.tenantId}.${randomBytes(32).toString("base64url")}`;
      const expiresAt = new Date(Date.now() + days * DAY_MS).toISOString();
      await tx.execute(sql`
        insert into influencer_statement_links (tenant_id, influencer_id, token_hash, expires_at)
        values (${user.tenantId}, ${id}, ${hash(token)}, ${expiresAt})`);
      await this.audit.log(tx, user.tenantId, user, "influencer.statement_link_created", { type: "influencer", id }, { expiresAt }, ip);
      return { token, expiresAt };
    });
  }

  private async remove(tx: Tx, user: SessionUser, id: string, ip?: string) {
    const removed = await one(tx, sql`delete from influencer_statement_links where influencer_id = ${id} returning expires_at`);
    if (removed) {
      await this.audit.log(tx, user.tenantId, user, "influencer.statement_link_revoked", { type: "influencer", id }, { expiresAt: iso(removed.expires_at) }, ip);
    }
  }

  async revoke(user: SessionUser, id: string, ip?: string): Promise<void> {
    await this.db.withTenant(user.tenantId, async (tx) => {
      await this.checkInfluencer(tx, user, id, true);
      await this.remove(tx, user, id, ip);
    });
  }

  async read(body: z.infer<typeof statementLinkRead>) {
    const tenantId = TOKEN.exec(body.token)?.[1];
    if (!tenantId) throw missingLink();
    return this.db.withTenant(tenantId, async (tx) => {
      const inf = await one(tx, sql`
        select i.id, i.brand_id from influencer_statement_links l
        join influencers i on i.id = l.influencer_id and i.tenant_id = l.tenant_id
        where l.tenant_id = ${tenantId} and l.token_hash = ${hash(body.token)} and l.expires_at > now()`);
      if (!inf) throw missingLink();
      return this.commission.sharedStatement(tx, { tenantId, brandId: inf.brand_id, influencerId: inf.id, period: body.period, offset: body.offset });
    });
  }

  async contest(body: z.infer<typeof statementLinkContest>) {
    const tenantId = TOKEN.exec(body.token)?.[1];
    if (!tenantId) throw missingLink();
    return this.db.withTenant(tenantId, async (tx) => {
      const inf = await one(tx, sql`
        select i.id, i.brand_id from influencer_statement_links l
        join influencers i on i.id = l.influencer_id and i.tenant_id = l.tenant_id
        where l.tenant_id = ${tenantId} and l.token_hash = ${hash(body.token)} and l.expires_at > now()
        for update of l`);
      if (!inf) throw missingLink();
      return this.commission.contestFromStatementLink(tx, {
        tenantId, brandId: inf.brand_id, influencerId: inf.id, period: body.period, comment: body.comment,
      });
    });
  }
}
