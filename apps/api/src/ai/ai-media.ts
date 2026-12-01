import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import sharp from "sharp";
import type { SessionUser } from "@crm/shared";
import { AuditService } from "../audit/audit.service.js";
import { allowedBrand } from "../auth/permissions.js";
import { ApiException, badRequest, notFound, iso } from "../common/http.js";
import { DbService, one, rows, arr, type Tx } from "../db/db.service.js";
import { safeRequest } from "../common/safe-fetch.js";
import { AiAgentsService } from "./ai-agents.js";
import { aiTransport } from "./ai-http.js";
import { AI_LANGS, AiService } from "./ai.service.js";
import { redactPii, rgViolations } from "./rg-guard.js";
import { isPngBytes, verifyMediaLink } from "./ai-media-links.js";
export { approvedMediaAsset, publicMediaUrl, signMediaLink, verifyMediaLink, MEDIA_LINK_TTL_SECONDS } from "./ai-media-links.js";

const ratios = {
  "1:1": { width: 800, height: 800, size: "1024x1024" },
  "4:5": { width: 720, height: 900, size: "1024x1536" },
  "9:16": { width: 540, height: 960, size: "1024x1536" },
  "16:9": { width: 960, height: 540, size: "1536x1024" },
} as const;
export const imageSchema = z.object({
  brandId: z.string().uuid(),
  language: z.enum(AI_LANGS),
  prompt: z.string().trim().min(4).max(600),
  ratio: z.enum(["1:1", "4:5", "9:16", "16:9"]),
  purpose: z.enum(["bonus", "campaign", "popup", "post"]),
  channels: z.array(z.enum(["email", "popup", "whatsapp", "bm"])).min(1).max(4).default(["email", "popup"]),
});
export const mediaDecisionSchema = z.object({
  approve: z.boolean(),
  checklist: z.object({ brandIdentity: z.boolean(), prohibitedText: z.boolean(), adultSafe: z.boolean() }).optional(),
});
const mediaChannelSchema = z.enum(["email", "popup", "whatsapp", "bm"]);
const mediaChannelsSchema = z.array(mediaChannelSchema).min(1).max(4);
export const brandVisualSchema = z.object({
  colors: z.array(z.string().regex(/^#[0-9a-f]{6}$/i)).max(5),
  logo: z.string().max(160_000).regex(/^[A-Za-z0-9+/]+={0,2}$/).nullish(),
});

async function registeredLogo(url: unknown): Promise<Buffer | null> {
  if (typeof url !== "string" || !url.startsWith("https://")) return null;
  try {
    const response = await safeRequest(url, { timeoutMs: 5_000, maxBytes: 160_000 });
    if (response.status < 200 || response.status >= 300 || !String(response.headers["content-type"] ?? "").toLowerCase().startsWith("image/")) return null;
    return await sharp(response.body, { limitInputPixels: 1_000_000 }).resize(256, 256, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
  } catch { return null; }
}

@Injectable()
export class AiMediaService {
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly ai: AiService, private readonly agents: AiAgentsService) {}

  async visuals(user: SessionUser, brandId: string) {
    if (!allowedBrand(user, brandId)) throw notFound("casa");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const row = await one(tx, sql`select av.colors, av.logo_png is not null as custom_logo, b.settings->'whiteLabel' as white_label
        from brands b left join ai_brand_visuals av on av.brand_id = b.id where b.id = ${brandId}`);
      if (!row) throw notFound("casa");
      const whiteLabel = row.white_label as { primaryColor?: string; accentColor?: string; logoUrl?: string } | null;
      return {
        colors: row.colors?.length ? row.colors : [whiteLabel?.primaryColor, whiteLabel?.accentColor].filter(Boolean),
        hasLogo: !!row.custom_logo || !!whiteLabel?.logoUrl,
      };
    });
  }

  async saveVisuals(user: SessionUser, brandId: string, body: z.infer<typeof brandVisualSchema>, ip?: string) {
    if (user.role !== "owner") throw new ApiException(403, "forbidden", "somente o dono pode definir a identidade visual");
    if (!allowedBrand(user, brandId)) throw notFound("casa");
    let logo: Buffer | null = null;
    if (body.logo) {
      try {
        const image = sharp(Buffer.from(body.logo, "base64"), { limitInputPixels: 1_000_000 });
        if ((await image.metadata()).format !== "png") throw new Error("formato");
        logo = await image.resize(256, 256, { fit: "inside", withoutEnlargement: true }).png({ palette: true }).toBuffer();
      } catch { throw badRequest("envie um logotipo PNG válido"); }
    }
    return this.db.withTenant(user.tenantId, async (tx) => {
      if (!await one(tx, sql`select id from brands where id = ${brandId}`)) throw notFound("casa");
      const row = await one(tx, sql`
        insert into ai_brand_visuals (tenant_id, brand_id, colors, logo_png)
        values (${user.tenantId}, ${brandId}, ${arr(body.colors)}::text[], ${logo})
        on conflict (brand_id) do update set colors = excluded.colors,
          logo_png = case when ${body.logo !== undefined} then excluded.logo_png else ai_brand_visuals.logo_png end
        returning colors, logo_png is not null as "hasLogo"`);
      await this.audit.log(tx, user.tenantId, user, "ai.visual_identity_updated", { type: "brand", id: brandId }, { logoChanged: body.logo !== undefined }, ip);
      return row;
    });
  }

  async generate(user: SessionUser, agentId: string, body: z.infer<typeof imageSchema>, ip?: string) {
    const agent = await this.agents.configuration(user, agentId, body.brandId, "image", body.language);
    if (rgViolations(body.prompt).length) throw new ApiException(422, "ai_image_blocked", "pedido de imagem bloqueado");
    const style = await this.db.withTenant(user.tenantId, (tx) => one(tx, sql`
      select av.colors, av.logo_png, b.settings->'whiteLabel' as white_label
      from brands b left join ai_brand_visuals av on av.brand_id = b.id where b.id = ${body.brandId}`));
    const whiteLabel = style?.white_label as { primaryColor?: string; accentColor?: string; logoUrl?: string } | null;
    const colors = style?.colors?.length ? style.colors : [whiteLabel?.primaryColor, whiteLabel?.accentColor].filter(Boolean);
    const logoPng = style?.logo_png ?? await registeredLogo(whiteLabel?.logoUrl);
    const { width, height, size } = ratios[body.ratio];
    const system = "Create an adult-safe abstract graphic without people, banknotes, coins, logos, slogans or text.";
    const brief = JSON.stringify({ purpose: body.purpose, brief: redactPii(body.prompt), colors, stylePreferences: agent.instructions });
    const context = { user, fn: "image_generation", brandId: body.brandId, agentId, agentVersion: agent.version, ip };
    const estimate = Math.ceil(width * height / 1024);
    let usage = { model: "", costUsd: 0 };
    const encoded = await this.ai.complete({ ...context, onUsage: (value) => { usage = value; } }, system, system + "\n" + brief, estimate, (input) => aiTransport.image(input, size), estimate);
    let png: Buffer;
    try {
      let image = sharp(Buffer.from(encoded, "base64"), { limitInputPixels: 4_000_000 }).resize(width, height, { fit: "cover" });
      if (logoPng) {
        const logo = await sharp(logoPng).resize(Math.floor(width / 5), Math.floor(height / 5), { fit: "inside", withoutEnlargement: true }).png().toBuffer();
        image = image.composite([{ input: logo, gravity: "southeast" }]);
      }
      png = await image.png({ palette: true, colours: 96 }).toBuffer();
      if (png.length > 550_000) throw new Error("imagem grande");
    } catch {
      throw new ApiException(502, "ai_image_invalid", "a imagem recebida não pôde ser processada");
    }
    const resized = await sharp(png).resize(720, 720, { fit: "inside", withoutEnlargement: true }).png({ palette: true }).toBuffer();
    const reviews = await this.ai.structured({ ...context, fn: "image_review", useDefaultModel: true, extraInputTokens: estimate },
      "Moderate an iGaming image. Refuse if it contains persons who could be underage, uncertain age, currency, urgency, promises of winning or unclear text. Allow only if confident. Return JSON {allowed:boolean}.",
      "Inspect the attached image, including any logo and text.", z.object({ allowed: z.boolean() }), 100,
      (input) => aiTransport.call({ ...input, imagePng: resized.toString("base64") }));
    if (!reviews.allowed) throw new ApiException(422, "ai_image_blocked", "imagem retida pela revisão de conteúdo");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const image = await one(tx, sql`
        insert into ai_media_assets (tenant_id, brand_id, agent_id, ratio, purpose, png, language, channels, generation_model, generation_cost_usd)
        values (${user.tenantId}, ${body.brandId}, ${agentId}, ${body.ratio}, ${body.purpose}, ${png}, ${body.language}, ${arr(body.channels)}::text[], ${usage.model}, ${usage.costUsd})
        returning id, creative_id, version, ratio, purpose, language, format, channels, generation_model, generation_cost_usd, status, created_at`);
      await this.audit.log(tx, user.tenantId, user, "ai.media_saved", { type: "ai_media", id: image!.id }, { brandId: body.brandId, agentId, ratio: body.ratio, purpose: body.purpose, language: body.language, model: usage.model, generationCostUsd: usage.costUsd }, ip);
      return this.mediaDto(image!);
    });
  }

  private mediaDto(r: Record<string, any>) {
    return { id: r.id, creativeId: r.creative_id, version: r.version, ratio: r.ratio, purpose: r.purpose, language: r.language,
      format: r.format, channels: r.channels, model: r.generation_model, generationCostUsd: Number(r.generation_cost_usd),
      status: r.status, approvedBy: r.approved_by ?? null, approvedAt: r.approved_at ? iso(r.approved_at) : null,
      approvedByName: r.approved_by_name ?? null, rejectedBy: r.rejected_by ?? null, rejectedAt: r.rejected_at ? iso(r.rejected_at) : null,
      rejectedByName: r.rejected_by_name ?? null,
      reviewChecklist: r.review_checklist ?? null, restoredFrom: r.restored_from ?? null, createdAt: iso(r.created_at) };
  }

  async list(user: SessionUser, brandId: string, rawChannels?: string) {
    if (!allowedBrand(user, brandId)) throw notFound("casa");
    const parsedChannels = rawChannels ? mediaChannelsSchema.safeParse(rawChannels.split(",")) : null;
    if (parsedChannels && !parsedChannels.success) throw badRequest("canal de imagem inválido");
    const channels = parsedChannels?.data ?? null;
    return this.db.withTenant(user.tenantId, async (tx) => (await rows(tx, sql`
      select a.id, a.creative_id, a.version, a.ratio, a.purpose, a.language, a.format, a.channels, a.generation_model, a.generation_cost_usd, a.status,
        a.approved_by, a.approved_at, au.name as approved_by_name, a.rejected_by, a.rejected_at, ru.name as rejected_by_name,
        a.review_checklist, a.restored_from, a.created_at
      from ai_media_assets a left join users au on au.id = a.approved_by left join users ru on ru.id = a.rejected_by where a.brand_id = ${brandId}
        and (${channels === null} or (status = 'approved' and channels @> ${channels ? arr(channels) : arr([])}::text[]))
      order by a.created_at desc limit 80`
    )).map((r) => this.mediaDto(r)));
  }

  async versions(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const asset = await one(tx, sql`select creative_id, brand_id from ai_media_assets where id = ${id}`);
      if (!asset || !allowedBrand(user, asset.brand_id)) throw notFound("imagem");
      return (await rows(tx, sql`select a.id, a.creative_id, a.version, a.ratio, a.purpose, a.language, a.format, a.channels, a.generation_model,
        a.generation_cost_usd, a.status, a.approved_by, a.approved_at, au.name as approved_by_name, a.rejected_by, a.rejected_at,
        ru.name as rejected_by_name, a.review_checklist, a.restored_from, a.created_at
        from ai_media_assets a left join users au on au.id = a.approved_by left join users ru on ru.id = a.rejected_by
        where a.creative_id = ${asset.creative_id} order by a.version desc`)).map((r) => this.mediaDto(r));
    });
  }

  async decide(user: SessionUser, id: string, body: z.infer<typeof mediaDecisionSchema>, ip?: string) {
    if (body.approve && (!body.checklist?.brandIdentity || !body.checklist.prohibitedText || !body.checklist.adultSafe)) {
      throw badRequest("confirme a identidade visual, o texto e a segurança para adultos antes de aprovar");
    }
    return this.db.withTenant(user.tenantId, async (tx) => {
      let asset = await one(tx, sql`select id, creative_id, brand_id, status from ai_media_assets where id = ${id}`);
      if (!asset || !allowedBrand(user, asset.brand_id)) throw notFound("imagem");
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${asset.creative_id}::text, 0))`);
      asset = await one(tx, sql`select id, creative_id, brand_id, status from ai_media_assets where id = ${id} for update`);
      if (!asset) throw notFound("imagem");
      if (asset.status !== "pending") throw new ApiException(409, "ai_media_decided", "esta versão já foi revisada");
      if (body.approve) {
        await tx.execute(sql`update ai_media_assets set status = 'superseded' where creative_id = ${asset.creative_id} and status = 'approved'`);
      }
      const row = await one(tx, sql`update ai_media_assets set status = ${body.approve ? "approved" : "rejected"},
        approved_by = ${body.approve ? user.id : null}, approved_at = ${body.approve ? new Date() : null},
        rejected_by = ${body.approve ? null : user.id}, rejected_at = ${body.approve ? null : new Date()},
        review_checklist = ${body.approve ? JSON.stringify(body.checklist) : null}::jsonb
        where id = ${id} returning id, creative_id, version, ratio, purpose, language, format, channels, generation_model,
          generation_cost_usd, status, approved_by, approved_at, rejected_by, rejected_at, review_checklist, restored_from, created_at`);
      const approvedByName = body.approve ? user.name : null;
      const rejectedByName = body.approve ? null : user.name;
      row!.approved_by_name = approvedByName;
      row!.rejected_by_name = rejectedByName;
      await this.audit.log(tx, user.tenantId, user, body.approve ? "ai.media_approved" : "ai.media_rejected",
        { type: "ai_media", id }, { brandId: asset.brand_id, creativeId: asset.creative_id, version: asset.version }, ip);
      return this.mediaDto(row!);
    });
  }

  async restore(user: SessionUser, id: string, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      let source = await one(tx, sql`select * from ai_media_assets where id = ${id}`);
      if (!source || !allowedBrand(user, source.brand_id)) throw notFound("imagem");
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${source.creative_id}::text, 0))`);
      source = await one(tx, sql`select * from ai_media_assets where id = ${id} for share`);
      if (!source) throw notFound("imagem");
      const next = await one(tx, sql`select coalesce(max(version), 0)::int + 1 as version from ai_media_assets where creative_id = ${source.creative_id}`);
      const row = await one(tx, sql`insert into ai_media_assets (tenant_id, brand_id, agent_id, creative_id, version, ratio, purpose, png,
        language, format, channels, generation_model, generation_cost_usd, status, restored_from)
        values (${source.tenant_id}, ${source.brand_id}, ${source.agent_id}, ${source.creative_id}, ${next!.version}, ${source.ratio},
          ${source.purpose}, ${source.png}, ${source.language}, ${source.format}, ${arr(source.channels)}::text[], ${source.generation_model},
          ${source.generation_cost_usd}, 'pending', ${source.id})
        returning id, creative_id, version, ratio, purpose, language, format, channels, generation_model, generation_cost_usd, status,
          approved_by, approved_at, rejected_by, rejected_at, review_checklist, restored_from, created_at`);
      row!.approved_by_name = null;
      row!.rejected_by_name = null;
      await this.audit.log(tx, user.tenantId, user, "ai.media_restored", { type: "ai_media", id: row!.id },
        { brandId: source.brand_id, creativeId: source.creative_id, sourceId: source.id, version: row!.version }, ip);
      return this.mediaDto(row!);
    });
  }

  async file(user: SessionUser, id: string): Promise<Buffer> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const asset = await one(tx, sql`select brand_id, png from ai_media_assets where id = ${id}`);
      if (!asset || !allowedBrand(user, asset.brand_id)) throw notFound("imagem");
      return asset.png;
    });
  }

  /** Endpoint do Cloud API: URL HMAC curta, sem URL pública permanente nem redirects. */
  async publicMediaFile(id: string, token: string | undefined): Promise<Buffer> {
    const c = verifyMediaLink(token);
    if (!c || c.assetId !== id) throw notFound("imagem");
    return this.db.withTenant(c.tenantId, async (tx) => {
      const asset = await one(tx, sql`select png, brand_id, status, format, channels from ai_media_assets where id = ${id} and tenant_id = ${c.tenantId} for share`);
      if (!asset || asset.brand_id !== c.brandId || asset.status !== "approved" || asset.format !== "image/png" || !(asset.channels as string[]).includes(c.channel)) throw notFound("imagem");
      if (!isPngBytes(asset.png)) throw notFound("imagem");
      return asset.png;
    });
  }
}
