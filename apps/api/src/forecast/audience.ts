/** Publico de uma campanha (filtros do editor). Fonte unica: a campanha e o simulador de lucro usam esta mesma funcao. */
import { sql, type SQL } from "drizzle-orm";
import type { z } from "zod";
import type { PlayerFilters, SessionUser } from "@crm/shared";
import { buildWhere } from "../players/players.service.js";
import { now as clockNow } from "../common/clock.js";
import type { campaignFiltersSchema } from "../automation/campaigns.service.js";

export function campaignWhere(user: SessionUser, brandId: string, f: z.infer<typeof campaignFiltersSchema>, extra: SQL[] = []): SQL {
  const now = clockNow();
  const conds: SQL[] = [...extra];
  if (f.minDeposits !== undefined) conds.push(sql`p.deposit_count >= ${f.minDeposits}`);
  if (f.maxDeposits !== undefined) conds.push(sql`p.deposit_count <= ${f.maxDeposits}`);
  if (f.daysSinceLastDepositMin !== undefined) conds.push(sql`p.last_deposit_at <= ${new Date(now.getTime() - f.daysSinceLastDepositMin * 86_400_000)}`);
  if (f.daysSinceLastDepositMax !== undefined) conds.push(sql`p.last_deposit_at >= ${new Date(now.getTime() - f.daysSinceLastDepositMax * 86_400_000)}`);
  const pf: PlayerFilters = { ...f, brandId } as PlayerFilters;
  return buildWhere(user, pf, conds);
}
