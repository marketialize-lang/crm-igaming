import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { DbService, type Tx } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { now as clockNow } from "../common/clock.js";
import { config } from "../config.js";
import { HttpStatus } from "@nestjs/common";
import { ApiException, badRequest } from "../common/http.js";

const ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function newLinkCode(len = 8): string {
  const b = randomBytes(len);
  let s = "";
  for (let i = 0; i < len; i++) s += ALPHABET[b[i]! % ALPHABET.length];
  return s;
}

export function assertHttpUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw badRequest("link invalido");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw badRequest("o link deve comecar com http:// ou https://");
  return u.toString();
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const DOMAIN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export const isValidDomain = (d: string) => DOMAIN.test(d.toLowerCase());

/**
 * F3-5: dominios para onde os links da casa podem levar = settings.links.allowedDomains + dominio do site dos influenciadores
 * (settings.influencers.siteUrl) + site do Pixel (meta_pixel_config.website_url). Subdominios valem.
 */
export async function allowedLinkHosts(tx: Tx, brandId: string): Promise<string[]> {
  const b = (await tx.execute(sql`
    select b.settings->'links'->'allowedDomains' as allowed, b.settings->'influencers'->>'siteUrl' as site,
           (select website_url from meta_pixel_config m where m.brand_id = b.id) as pixel
    from brands b where b.id = ${brandId}`)).rows[0] as { allowed: unknown; site: string | null; pixel: string | null } | undefined;
  const out = new Set<string>();
  for (const d of Array.isArray(b?.allowed) ? (b!.allowed as unknown[]) : []) if (typeof d === "string" && isValidDomain(d)) out.add(d.toLowerCase());
  for (const u of [b?.site, b?.pixel]) {
    try {
      if (u) out.add(new URL(u).hostname.toLowerCase());
    } catch { /* ignora */ }
  }
  return [...out];
}

/**
 * Destino de link permitido: https (http so para localhost fora de producao), sem usuario/senha na URL, sem IP literal e
 * com host igual (ou subdominio) a um dominio permitido da casa. Sem lista: recusado (nunca dominio arbitrario).
 */
export function assertAllowedTarget(url: string, hosts: string[]): string {
  const target = assertHttpUrl(url);
  const u = new URL(target);
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  const local = host === "localhost" && !config.isProd;
  if (u.protocol !== "https:" && !local) throw new ApiException(HttpStatus.BAD_REQUEST, "link_domain_not_allowed", "o link precisa ser https://");
  if (u.username || u.password) throw new ApiException(HttpStatus.BAD_REQUEST, "link_domain_not_allowed", "o link nao pode ter usuario/senha");
  if (IPV4.test(host) || host.includes(":") || host.startsWith("[")) throw new ApiException(HttpStatus.BAD_REQUEST, "link_domain_not_allowed", "o link nao pode apontar para um IP");
  if (!local && !hosts.some((h) => host === h || host.endsWith("." + h))) {
    throw new ApiException(HttpStatus.BAD_REQUEST, "link_domain_not_allowed",
      hosts.length ? `dominio nao permitido para esta casa (permitidos: ${hosts.join(", ")})` : "configure os dominios permitidos da casa (settings.links.allowedDomains) antes de criar links",
      { allowedDomains: hosts });
  }
  return target;
}

/** Links curtos rastreados: /r/<codigo> registra o clique e redireciona. */
@Injectable()
export class LinksService {
  constructor(private readonly db: DbService, private readonly crypto: CryptoService) {}

  publicUrl(code: string): string {
    return `${config.publicBaseUrl.replace(/\/$/, "")}/r/${code}`;
  }

  async create(
    tx: Tx,
    p: { tenantId: string; brandId: string; target: string; playerId?: string | null; messageId?: string | null; campaignId?: string | null; runId?: string | null; code?: string; channelMessageId?: string | null },
  ): Promise<{ id: string; code: string; url: string }> {
    const target = assertAllowedTarget(p.target, await allowedLinkHosts(tx, p.brandId));
    const code = p.code ?? newLinkCode();
    const r = await tx.execute(sql`
      insert into tracked_links (tenant_id, brand_id, code, target_url, player_id, message_id, campaign_id, run_id, created_at, channel_message_id)
      values (${p.tenantId}, ${p.brandId}, ${code}, ${target}, ${p.playerId ?? null}, ${p.messageId ?? null}, ${p.campaignId ?? null},
              ${p.runId ?? null}, ${clockNow()}, ${p.channelMessageId ?? null})
      returning id`);
    return { id: (r.rows[0] as any).id, code, url: this.publicUrl(code) };
  }

  /** Clique publico: devolve o destino (ou null) e registra o clique no tenant certo. */
  async click(code: string, ip?: string, userAgent?: string, country?: string): Promise<string | null> {
    if (!/^[A-Za-z0-9]{4,32}$/.test(code)) return null;
    const [l] = await this.db.rawRows<{ id: string; tenant_id: string; target_url: string }>(sql`select * from link_by_code(${code})`);
    if (!l) return null;
    const at = clockNow();
    const ok = await this.db.withTenant(l.tenant_id, async (tx) => {
      // F3-5: confere de novo no clique (links antigos ou dominio removido da lista): fora da lista, nao redireciona.
      const brand = (await tx.execute(sql`select brand_id, channel_message_id from tracked_links where id = ${l.id}`)).rows[0] as { brand_id: string; channel_message_id: string | null } | undefined;
      try {
        assertAllowedTarget(l.target_url, brand ? await allowedLinkHosts(tx, brand.brand_id) : []);
      } catch {
        return false;
      }
      await tx.execute(sql`
        insert into link_clicks (tenant_id, link_id, at, ip_hash, user_agent, country)
        values (${l.tenant_id}, ${l.id}, ${at}, ${ip ? this.crypto.lookupHash("ip:" + ip).slice(0, 32) : null}, ${userAgent?.slice(0, 300) ?? null},
                ${country && /^[A-Z]{2}$/.test(country) ? country : null})`);
      await tx.execute(sql`
        update tracked_links set clicks = clicks + 1, first_clicked_at = coalesce(first_clicked_at, ${at}), last_clicked_at = ${at}
        where id = ${l.id}`);
      // Canais gratuitos (e-mail, Web Push, pop-up): o clique no link rastreado vira "clicado" da mensagem.
      if (brand?.channel_message_id) {
        await tx.execute(sql`
          update channel_messages set clicked_at = coalesce(clicked_at, ${at}), opened_at = coalesce(opened_at, ${at}) where id = ${brand.channel_message_id}`);
      }
      return true;
    });
    return ok ? l.target_url : null;
  }
}
