import { sql } from "drizzle-orm";
import { one, type Tx } from "../db/db.service.js";
import { now as clockNow } from "../common/clock.js";

export type BalanceEventResult = "applied" | "unknown_channel" | "currency_mismatch" | "stale";

/**
 * Evento opcional `saldo_canal`: a plataforma informa o saldo atual de um canal. Vira a nova ancora da estimativa
 * (saldo informado + recargas - saques pagos). Casa pelo nome do canal ou por um dos metodos/gateways dele.
 * Evento mais antigo que a ancora atual e ignorado (chegada fora de ordem).
 */
export async function applySaldoCanal(
  tx: Tx,
  brandId: string,
  ev: { channel: string; balance: string; currency?: string; occurred_at: string },
): Promise<BalanceEventResult> {
  const key = ev.channel.trim().toLowerCase();
  const at = new Date(Math.min(new Date(ev.occurred_at).getTime(), clockNow().getTime()));
  const balance = Number(ev.balance);
  const ch = await one(tx, sql`
    select id, currency, balance_at from payout_channels
    where brand_id = ${brandId} and (lower(name) = ${key} or ${key} = any(match_methods)) order by active desc, created_at limit 1`);
  if (!ch) return "unknown_channel";
  if (ev.currency && ev.currency !== ch.currency) return "currency_mismatch";
  if (!Number.isFinite(balance) || balance < 0) return "currency_mismatch";
  if (ch.balance_at && new Date(ch.balance_at).getTime() > at.getTime()) return "stale";
  await tx.execute(sql`update payout_channels set balance = ${balance.toFixed(2)}::numeric, balance_at = ${at}, balance_source = 'evento', updated_at = now() where id = ${ch.id}`);
  return "applied";
}
