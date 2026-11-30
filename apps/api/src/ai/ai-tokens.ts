import { sql } from "drizzle-orm";
import { z } from "zod";
import { one, type Row, type Tx } from "../db/db.service.js";

export const tokenAccountSchema = z.object({
  credit: z.number().int().min(0).max(1_000_000_000_000).optional(),
  warningPercent: z.number().int().min(2).max(100),
  criticalPercent: z.number().int().min(1).max(99),
}).refine((account) => account.criticalPercent < account.warningPercent, {
  path: ["criticalPercent"],
  message: "o limite crítico deve ser menor que o limite de aviso",
});

export async function tokenBalance(tx: Tx, account: Row) {
  const settings = await one(tx, sql`select provider_exhausted_at from ai_settings`);
  const consumption = await one(tx, sql`
    select coalesce(sum(input_tokens::bigint + output_tokens), 0) as used
    from ai_usage where created_at >= ${account.credit_at} and ok`);
  const initial = Number(account.initial_tokens);
  const remaining = Math.max(0, initial - Number(consumption?.used ?? 0));
  const warningPercent = Number(account.warning_pct);
  const criticalPercent = Number(account.critical_pct);
  const providerBlocked = settings?.provider_exhausted_at != null;
  const percent = initial > 0 ? remaining / initial * 100 : 0;
  const level = providerBlocked || remaining === 0 ? "exhausted"
    : percent <= criticalPercent ? "critical"
    : percent <= warningPercent ? "warning" : null;
  return {
    source: "estimate" as const,
    initial,
    remaining,
    warningPercent,
    criticalPercent,
    providerBlocked,
    level,
  };
}

export async function recordTokenAlert(tx: Tx, account: Row, balance: Awaited<ReturnType<typeof tokenBalance>>) {
  if (balance.level) {
    await tx.execute(sql`
      insert into ai_token_alerts (tenant_id, credit_at, level) values (${account.tenant_id}, ${account.credit_at}, ${balance.level})
      on conflict do nothing`);
  }
}
