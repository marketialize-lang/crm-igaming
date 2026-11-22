/**
 * Vinculo jogador -> influenciador (spec fase 3 §2.3).
 *  - `cadastro.ref_id` (ou `coupon` igual a um codigo cadastrado) liga o jogador ao influenciador e ao sub-ID
 *    (`ref_sub`, formato `INF-0001.sub` ou `utm_content`).
 *  - PRIMEIRO VINCULO VALE. Troca so em `atualizacao_jogador`, sem 1o deposito E com "permitir troca antes do 1o deposito"
 *    ligado na casa; toda troca vai para a auditoria.
 *  - `ref_id` sem influenciador cadastrado fica no jogador (fila "influenciador nao cadastrado"); ao criar o cadastro,
 *    o vinculo e aplicado retroativamente.
 */
import { sql } from "drizzle-orm";
import { one, rows, type Tx } from "../db/db.service.js";
import { now as clockNow } from "../common/clock.js";
import type { BrandSettingsExt } from "../brands/brands.service.js";

export interface RefInput {
  ref: string | null;
  sub: string | null;
}

/** `INF-0001.stories` -> { ref: "INF-0001", sub: "stories" }; `ref_sub` explicito tem precedencia; `utm_content` e o ultimo recurso. */
export function parseRef(ev: { ref_id?: unknown; ref_sub?: unknown; utm_content?: unknown }): RefInput {
  const raw = typeof ev.ref_id === "string" ? ev.ref_id.trim() : "";
  if (!raw) return { ref: null, sub: null };
  const dot = raw.indexOf(".");
  const ref = dot > 0 ? raw.slice(0, dot) : raw;
  const fromRef = dot > 0 ? raw.slice(dot + 1) || null : null;
  const explicit = typeof ev.ref_sub === "string" && ev.ref_sub.trim() ? ev.ref_sub.trim() : null;
  const utm = typeof ev.utm_content === "string" && ev.utm_content.trim() ? ev.utm_content.trim().slice(0, 128) : null;
  return { ref, sub: explicit ?? fromRef ?? utm };
}

export interface InfluencerSettings {
  /** Permite trocar o vinculo por `atualizacao_jogador` enquanto o jogador nao tem 1o deposito. Padrao: nao. */
  allowSwitchBeforeFtd: boolean;
  /** Fechamento automatico no dia D+N apos o fim do mes. Padrao 5. */
  autoCloseDays: number;
  /** Valor minimo de deposito da casa (moeda da casa), para o sinal "FTD no minimo e nada mais em 30 dias". */
  minDeposit: string | null;
  /** URL padrao do site para links novos. */
  siteUrl: string | null;
}

export function influencerSettingsOf(s: BrandSettingsExt): InfluencerSettings {
  const x = (s as BrandSettingsExt & { influencers?: Partial<InfluencerSettings> }).influencers ?? {};
  return {
    allowSwitchBeforeFtd: x.allowSwitchBeforeFtd ?? false,
    autoCloseDays: x.autoCloseDays ?? 5,
    minDeposit: x.minDeposit ?? null,
    siteUrl: x.siteUrl ?? null,
  };
}

async function influencerByRef(tx: Tx, brandId: string, ref: string): Promise<{ id: string; ref_id: string } | undefined> {
  return one(tx, sql`select id, ref_id from influencers where brand_id = ${brandId} and lower(ref_id) = lower(${ref})`);
}

/**
 * Aplica o vinculo de um evento de perfil (cadastro/atualizacao_jogador). Chamado pelo processador, dentro da transacao do jogador.
 */
export async function applyAttribution(
  tx: Tx,
  p: { tenantId: string; brandId: string; playerId: string; ev: Record<string, any>; settings: BrandSettingsExt; isRegistration: boolean },
): Promise<void> {
  let { ref, sub } = parseRef(p.ev);
  const cur = await one(tx, sql`select ref_id, ref_sub, influencer_id from players where id = ${p.playerId}`);
  if (!cur) return;
  let viaCoupon = false;
  if (!ref && typeof p.ev.coupon === "string" && p.ev.coupon && !cur.ref_id) {
    const l = await one(tx, sql`
      select l.sub_id, i.ref_id from influencer_links l join influencers i on i.id = l.influencer_id
      where l.brand_id = ${p.brandId} and lower(l.coupon) = lower(${p.ev.coupon})`);
    if (l) {
      ref = l.ref_id;
      sub = l.sub_id;
      viaCoupon = true;
    }
  }
  if (!ref) return;
  const at = clockNow();

  if (!cur.ref_id) {
    const inf = await influencerByRef(tx, p.brandId, ref);
    await tx.execute(sql`
      update players set ref_id = ${inf?.ref_id ?? ref}, ref_sub = ${sub}, influencer_id = ${inf?.id ?? null},
             influencer_linked_at = ${inf ? at : null}, source_type = 'influencer', source_label = ${inf?.ref_id ?? ref}, updated_at = now()
      where id = ${p.playerId}`);
    return;
  }
  if (String(cur.ref_id).toLowerCase() === ref.toLowerCase()) {
    if (!cur.influencer_id || (!cur.ref_sub && sub)) {
      const inf = cur.influencer_id ? null : await influencerByRef(tx, p.brandId, ref);
      await tx.execute(sql`
        update players set ref_sub = coalesce(ref_sub, ${sub}),
               influencer_id = coalesce(influencer_id, ${inf?.id ?? null}),
               influencer_linked_at = case when influencer_id is null and ${inf?.id ?? null}::uuid is not null then ${at} else influencer_linked_at end
        where id = ${p.playerId}`);
    }
    return;
  }
  // Tentativa de troca: o primeiro vinculo vale, salvo a opcao da casa (antes do 1o deposito, so por atualizacao).
  if (p.isRegistration || viaCoupon || !influencerSettingsOf(p.settings).allowSwitchBeforeFtd) return;
  const dep = await one(tx, sql`select 1 from transactions where player_id = ${p.playerId} and kind = 'deposit' and status = 'confirmado' limit 1`);
  if (dep) return;
  const inf = await influencerByRef(tx, p.brandId, ref);
  await tx.execute(sql`
    update players set ref_id = ${inf?.ref_id ?? ref}, ref_sub = ${sub}, influencer_id = ${inf?.id ?? null},
           influencer_linked_at = ${inf ? at : null}, source_type = 'influencer', source_label = ${inf?.ref_id ?? ref}, updated_at = now()
    where id = ${p.playerId}`);
  await tx.execute(sql`
    insert into audit_log (tenant_id, user_id, user_name, action, target_type, target_id, details)
    values (${p.tenantId}, null, 'sistema', 'influencer.player_switch', 'player', ${p.playerId},
            ${JSON.stringify({ from: cur.ref_id, to: inf?.ref_id ?? ref, via: "atualizacao_jogador", eventId: p.ev.event_id ?? null })}::jsonb)`);
}

/** Cadastro novo (ou ref_id editado): liga retroativamente os jogadores que chegaram com esse ref_id. Devolve quantos. */
export async function linkRetroactive(tx: Tx, brandId: string, influencerId: string, refId: string): Promise<number> {
  const r = await rows(tx, sql`
    update players set influencer_id = ${influencerId}, influencer_linked_at = ${clockNow()}, ref_id = ${refId},
           source_type = 'influencer', source_label = ${refId}, updated_at = now()
    where brand_id = ${brandId} and influencer_id is null and lower(ref_id) = lower(${refId})
    returning id`);
  return r.length;
}

/** Cupom novo: liga jogadores sem indicacao que usaram esse codigo. */
export async function linkRetroactiveCoupon(tx: Tx, brandId: string, influencerId: string, refId: string, subId: string, coupon: string): Promise<number> {
  const r = await rows(tx, sql`
    update players set influencer_id = ${influencerId}, influencer_linked_at = ${clockNow()}, ref_id = ${refId}, ref_sub = ${subId},
           source_type = 'influencer', source_label = ${refId}, updated_at = now()
    where brand_id = ${brandId} and influencer_id is null and ref_id is null and lower(coupon) = lower(${coupon})
    returning id`);
  return r.length;
}
