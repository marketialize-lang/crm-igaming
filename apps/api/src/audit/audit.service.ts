import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@crm/shared";
import type { Tx } from "../db/db.service.js";

/** Log de auditoria imutavel (crm_app so tem INSERT/SELECT na tabela). */
@Injectable()
export class AuditService {
  async log(
    tx: Tx,
    tenantId: string,
    user: Pick<SessionUser, "id" | "name"> | null,
    action: string,
    target: { type?: string; id?: string } = {},
    details: Record<string, unknown> = {},
    ip?: string,
  ): Promise<void> {
    await tx.execute(sql`
      insert into audit_log (tenant_id, user_id, user_name, action, target_type, target_id, details, ip)
      values (${tenantId}, ${user?.id ?? null}, ${user?.name ?? null}, ${action}, ${target.type ?? null},
              ${target.id ?? null}, ${JSON.stringify(details)}::jsonb, ${ip ?? null})`);
  }
}
