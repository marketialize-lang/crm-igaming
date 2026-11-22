/**
 * Sinais de fraude por jogador ligado a influenciador (spec fase 3 §5.3). Sinal != culpa: abre caso "em revisao"
 * (o CPA do jogador fica parado) ate o gestor confirmar ou descartar (auditado).
 *
 * `opened_at` = momento da 1a deteccao pelo CRM: o snapshot de um periodo so enxerga casos abertos ate o fechamento,
 * entao recalcular um periodo fechado chega ao mesmo resultado (hash igual).
 */
import { sql } from "drizzle-orm";
import { rows, type Tx } from "../db/db.service.js";

export const FRAUD_SIGNALS = ["aparelho_ou_documento_repetido", "ip_em_3_contas_24h", "ftd_minimo_sem_recarga", "saque_rapido_sem_aposta", "rajada_de_ftd", "chargeback"] as const;
export type FraudSignal = (typeof FRAUD_SIGNALS)[number];

/** Recalcula os sinais dos jogadores ligados (com FTD) da casa e abre/atualiza os casos. Devolve quantos casos novos. */
export async function refreshFraudSignals(tx: Tx, p: { tenantId: string; brandId: string; now: Date; minDeposit: string | null }): Promise<number> {
  const found = await rows<{ player_id: string; influencer_id: string; signals: string[] }>(tx, sql`
    with lp as (
      select p.id, p.influencer_id, p.device_id, p.document_hash, p.ip, p.registered_at, p.first_deposit_at, p.chargebacks,
             p.deposit_count
      from players p where p.brand_id = ${p.brandId} and p.influencer_id is not null and p.first_deposit_at is not null
    ),
    ftd as (
      select distinct on (t.player_id) t.player_id, t.amount, t.occurred_at
      from transactions t join lp on lp.id = t.player_id
      where t.kind = 'deposit' and t.status = 'confirmado' order by t.player_id, t.occurred_at
    ),
    s as (
      select lp.id, lp.influencer_id, array_remove(array[
        case when exists (select 1 from players o where o.brand_id = ${p.brandId} and o.id <> lp.id
                            and ((lp.device_id is not null and o.device_id = lp.device_id)
                              or (lp.document_hash is not null and o.document_hash = lp.document_hash)))
             then 'aparelho_ou_documento_repetido' end,
        case when lp.ip is not null and lp.registered_at is not null and (
               select count(*) from players o where o.brand_id = ${p.brandId} and o.ip = lp.ip and o.registered_at is not null
                 and abs(extract(epoch from (o.registered_at - lp.registered_at))) <= 86400) >= 3
             then 'ip_em_3_contas_24h' end,
        case when ${p.minDeposit}::numeric is not null and ftd.amount <= ${p.minDeposit}::numeric
                  and ftd.occurred_at <= ${p.now}::timestamptz - interval '30 days'
                  and not exists (select 1 from transactions d where d.player_id = lp.id and d.kind = 'deposit' and d.status = 'confirmado'
                                    and d.occurred_at > ftd.occurred_at and d.occurred_at <= ftd.occurred_at + interval '30 days')
             then 'ftd_minimo_sem_recarga' end,
        case when exists (select 1 from transactions w where w.player_id = lp.id and w.kind = 'withdrawal' and w.status in ('solicitado','pago')
                            and w.occurred_at >= ftd.occurred_at and w.occurred_at <= ftd.occurred_at + interval '24 hours'
                            and w.amount >= 0.8 * ftd.amount)
                  and coalesce((select sum(coalesce(b.valid_stake, b.stake)) from bet_daily b where b.player_id = lp.id
                                and b.date between (ftd.occurred_at)::date and (ftd.occurred_at + interval '1 day')::date), 0) < ftd.amount
             then 'saque_rapido_sem_aposta' end,
        case when lp.registered_at is not null and lp.first_deposit_at - lp.registered_at < interval '2 minutes'
                  and (select count(*) from lp o where o.influencer_id = lp.influencer_id and o.id <> lp.id and o.registered_at is not null
                         and o.first_deposit_at - o.registered_at < interval '2 minutes'
                         and abs(extract(epoch from (o.first_deposit_at - lp.first_deposit_at))) <= 3600) >= 2
             then 'rajada_de_ftd' end,
        case when lp.chargebacks > 0 or exists (select 1 from transactions c where c.player_id = lp.id and c.kind = 'chargeback')
             then 'chargeback' end
      ], null) as signals
      from lp left join ftd on ftd.player_id = lp.id
    )
    select id as player_id, influencer_id, signals from s where cardinality(signals) > 0`);
  let opened = 0;
  for (const f of found) {
    const r = await rows(tx, sql`
      insert into influencer_fraud_cases (player_id, tenant_id, brand_id, influencer_id, signals, opened_at)
      values (${f.player_id}, ${p.tenantId}, ${p.brandId}, ${f.influencer_id}, ${sql.param(f.signals)}::text[], ${p.now})
      on conflict (player_id) do update set
        signals = (select array(select distinct unnest(influencer_fraud_cases.signals || excluded.signals) order by 1)),
        influencer_id = excluded.influencer_id,
        updated_at = case when influencer_fraud_cases.signals @> excluded.signals then influencer_fraud_cases.updated_at else now() end
      returning (xmax = 0) as inserted`);
    if (r[0]?.inserted) opened++;
  }
  return opened;
}
