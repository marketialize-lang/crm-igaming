import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { DbService, type Tx } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { now as clockNow } from "../common/clock.js";
import { config } from "../config.js";
import { badRequest } from "../common/http.js";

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

/** Links curtos rastreados: /r/<codigo> registra o clique e redireciona. */
@Injectable()
export class LinksService {
  constructor(private readonly db: DbService) {}

  publicUrl(code: string): string {
    return `${config.publicBaseUrl.replace(/\/$/, "")}/r/${code}`;
  }

  async create(
    tx: Tx,
    p: { tenantId: string; brandId: string; target: string; playerId?: string | null; messageId?: string | null; campaignId?: string | null; runId?: string | null; code?: string },
  ): Promise<{ id: string; code: string; url: string }> {
    const target = assertHttpUrl(p.target);
    const code = p.code ?? newLinkCode();
    const r = await tx.execute(sql`
      insert into tracked_links (tenant_id, brand_id, code, target_url, player_id, message_id, campaign_id, run_id, created_at)
      values (${p.tenantId}, ${p.brandId}, ${code}, ${target}, ${p.playerId ?? null}, ${p.messageId ?? null}, ${p.campaignId ?? null},
              ${p.runId ?? null}, ${clockNow()})
      returning id`);
    return { id: (r.rows[0] as any).id, code, url: this.publicUrl(code) };
  }

  /** Clique publico: devolve o destino (ou null) e registra o clique no tenant certo. */
  async click(code: string, ip?: string, userAgent?: string, country?: string): Promise<string | null> {
    if (!/^[A-Za-z0-9]{4,32}$/.test(code)) return null;
    const [l] = await this.db.rawRows<{ id: string; tenant_id: string; target_url: string }>(sql`select * from link_by_code(${code})`);
    if (!l) return null;
    const at = clockNow();
    await this.db.withTenant(l.tenant_id, async (tx) => {
      await tx.execute(sql`
        insert into link_clicks (tenant_id, link_id, at, ip_hash, user_agent, country)
        values (${l.tenant_id}, ${l.id}, ${at}, ${ip ? CryptoService.sha256(ip).slice(0, 32) : null}, ${userAgent?.slice(0, 300) ?? null},
                ${country && /^[A-Z]{2}$/.test(country) ? country : null})`);
      await tx.execute(sql`
        update tracked_links set clicks = clicks + 1, first_clicked_at = coalesce(first_clicked_at, ${at}), last_clicked_at = ${at}
        where id = ${l.id}`);
    });
    return l.target_url;
  }
}
