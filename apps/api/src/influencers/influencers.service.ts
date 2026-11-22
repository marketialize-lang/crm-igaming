import { HttpStatus, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { assertNoCycle, lastDayOfPeriod, normalizeFaixas } from "@crm/commission";
import type { Deal, Influencer, InfluencerDetail, InfluencerListItem, InfluencerSaved, SessionUser } from "@crm/shared";
import { DbService, arr, one, rows, type Row, type Tx } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { LinksService, allowedLinkHosts, assertAllowedTarget, newLinkCode } from "../links/links.service.js";
import { ApiException, badRequest, forbidden, iso, notFound } from "../common/http.js";
import { allowedBrand } from "../auth/permissions.js";
import { now as clockNow } from "../common/clock.js";
import { influencerSettingsOf, linkRetroactive, linkRetroactiveCoupon } from "./linking.js";
import { LicenseService } from "../license/license.service.js";
import { advancedFeaturesOfTerms, assertAdvanced, type AdvancedFeature } from "./license-gate.js";

const UUID = /^[0-9a-f-]{36}$/i;
const decPos = z.string().regex(/^\d{1,14}(\.\d{1,8})?$/, "decimal nao negativo, ate 8 casas");
const pct = decPos.refine((v) => Number(v) <= 1, "percentual em fracao (0.30 = 30%)");
const refIdRe = /^[A-Za-z0-9_-]{2,64}$/;

export const dealTermsSchema = z
  .object({
    fixo: z.object({ valor: decPos, periodicidade: z.enum(["mes", "entrega"]) }).optional(),
    cpa: z.object({
      valor: decPos,
      minDepositosValor: decPos.optional(),
      minDepositosQtd: z.number().int().min(0).max(1000).optional(),
      minApostaValida: decPos.optional(),
      exigirKyc: z.boolean().optional(),
      janelaQualificacaoDias: z.number().int().min(1).max(365).optional(),
      carenciaDias: z.number().int().min(0).max(365).optional(),
      janelaEstornoDias: z.number().int().min(0).max(730).optional(),
      tetoPorPeriodo: z.number().int().min(0).max(1_000_000).optional(),
    }).optional(),
    revshare: z.object({
      pct: pct.optional(),
      faixas: z.array(z.object({ ate: decPos.nullable(), pct })).min(1).max(20).optional(),
      carry: z.boolean().default(true),
      taxaAdminPct: pct.optional(),
      impostoPct: pct.optional(),
      custoBonus: z.enum(["concedido", "cumprido"]).optional(),
    }).optional(),
    minimo: decPos.optional(),
    overridePct: pct.optional(),
  })
  .refine((d) => d.fixo || d.cpa || d.revshare || d.minimo || d.overridePct, "acordo vazio: informe fixo, cpa, revshare, minimo ou overridePct");

export const dealSchema = z.object({
  startsOn: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/, "YYYY-MM ou YYYY-MM-DD"),
  currency: z.string().regex(/^[A-Z0-9]{3,10}$/),
  terms: dealTermsSchema,
});

const social = z.object({ network: z.string().trim().min(1).max(40), handle: z.string().trim().min(1).max(120) });
export const influencerCreateSchema = z.object({
  brandId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  publicName: z.string().trim().max(120).optional(),
  refId: z.string().regex(refIdRe, "ref_id: letras, numeros, - e _ (sem ponto)").optional(),
  socials: z.array(social).max(30).default([]),
  country: z.string().length(2).optional(),
  language: z.string().max(10).optional(),
  contact: z.string().max(500).optional(),
  parentId: z.string().uuid().nullable().optional(),
  status: z.enum(["ativo", "pausado", "encerrado"]).default("ativo"),
  currency: z.string().regex(/^[A-Z0-9]{3,10}$/).optional(),
  notes: z.string().max(5000).optional(),
  startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  personKey: z.string().max(80).nullable().optional(),
  deal: dealSchema.optional(),
});
export const influencerPatchSchema = influencerCreateSchema.omit({ brandId: true, deal: true }).partial();
export const linkSchema = z.object({
  subId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  baseUrl: z.string().url().max(2000).optional(),
  coupon: z.string().regex(/^[A-Za-z0-9_-]{2,64}$/).optional(),
  shorten: z.boolean().default(true),
});
export const deliverySchema = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), amount: decPos.optional(), ref: z.string().max(200).optional() });
export const relinkSchema = z.object({ influencerId: z.string().uuid().nullable(), subId: z.string().max(128).optional(), reason: z.string().trim().min(3).max(500) });
export const fraudDecisionSchema = z.object({ decision: z.enum(["confirmar", "descartar"]), note: z.string().max(1000).optional() });

/** Coluna `date` -> "YYYY-MM-DD" (texto do driver, ou Date na meia-noite local do node-postgres). */
export function dayStr(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  return String(v).slice(0, 10);
}

/** Acordo do banco -> DealVersion do motor. */
export function toDealVersion(r: Row) {
  return { id: r.id as string, desde: dayStr(r.starts_on)!, moeda: r.currency as string, ...(r.terms as object) };
}

export function influencerView(r: Row, crypto?: CryptoService): Influencer {
  return {
    id: r.id, brandId: r.brand_id, refId: r.ref_id, name: r.name, publicName: r.public_name ?? null, socials: r.socials ?? [],
    country: r.country ?? null, language: r.language ?? null, parentId: r.parent_id ?? null, status: r.status, currency: r.currency,
    notes: r.notes ?? null, startsOn: dayStr(r.starts_on), endsOn: dayStr(r.ends_on),
    personKey: r.person_key ?? null, hasContact: !!r.contact_enc,
    ...(crypto && r.contact_enc ? { contact: crypto.decrypt(r.contact_enc) } : {}),
    createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
  };
}

/** Influenciadores: cadastro, acordos (versoes), links/cupons, entregas, vinculo manual, fila de ref_id sem cadastro, fraude. */
@Injectable()
export class InfluencersService {
  constructor(
    private readonly db: DbService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly brands: BrandsService,
    private readonly links: LinksService,
    private readonly license: LicenseService,
  ) {}

  async load(tx: Tx, user: SessionUser, id: string): Promise<Row> {
    if (!UUID.test(id)) throw notFound("influenciador");
    const r = await one(tx, sql`select * from influencers where id = ${id}`);
    if (!r || !allowedBrand(user, r.brand_id)) throw notFound("influenciador");
    return r;
  }

  private async nextRefId(tx: Tx, brandId: string): Promise<string> {
    const r = await one(tx, sql`select count(*)::int as n from influencers where brand_id = ${brandId}`);
    for (let n = (r?.n ?? 0) + 1; ; n++) {
      const ref = `INF-${String(n).padStart(4, "0")}`;
      if (!(await one(tx, sql`select 1 from influencers where brand_id = ${brandId} and lower(ref_id) = lower(${ref})`))) return ref;
    }
  }

  /** Pai na mesma casa, sem ciclo e no maximo 2 niveis (a interface libera 2; o modelo aceitaria N). */
  private async checkParent(tx: Tx, brandId: string, selfId: string | null, parentId: string | null | undefined) {
    if (!parentId) return;
    const parent = await one(tx, sql`select id, brand_id, parent_id from influencers where id = ${parentId}`);
    if (!parent || parent.brand_id !== brandId) throw badRequest("influenciador-pai deve ser da mesma casa");
    const all = await rows(tx, sql`select id, parent_id from influencers where brand_id = ${brandId}`);
    const parentOf = new Map<string, string | undefined>(all.map((r) => [r.id, r.parent_id ?? undefined]));
    if (selfId) parentOf.set(selfId, parentId);
    try {
      assertNoCycle(parentOf);
    } catch {
      throw new ApiException(HttpStatus.BAD_REQUEST, "hierarchy_cycle", "hierarquia em ciclo (A pai de B pai de A)");
    }
    const hasKids = selfId ? all.some((r) => r.parent_id === selfId) : false;
    if (parent.parent_id || hasKids) throw new ApiException(HttpStatus.BAD_REQUEST, "hierarchy_depth", "a hierarquia aceita 2 niveis (influenciador -> subinfluenciador)");
  }

  /** Ultimo dia de periodo fechado da casa (acordo novo nao pode comecar dentro dele). */
  private async lastClosedDay(tx: Tx, brandId: string): Promise<string | null> {
    const r = await one(tx, sql`select max(period) as p from commission_periods where brand_id = ${brandId}`);
    return r?.p ? lastDayOfPeriod(r.p) : null;
  }

  private validateTerms(terms: z.infer<typeof dealTermsSchema>) {
    if (terms.revshare) {
      try {
        normalizeFaixas(terms.revshare);
      } catch (e) {
        throw badRequest(`revshare invalido: ${(e as Error).message}`);
      }
    }
  }

  private async insertDeal(tx: Tx, user: SessionUser, inf: Row, d: z.infer<typeof dealSchema>, ip?: string): Promise<Deal> {
    this.validateTerms(d.terms);
    const startsOn = d.startsOn.length === 7 ? `${d.startsOn}-01` : d.startsOn;
    const closed = await this.lastClosedDay(tx, inf.brand_id);
    if (closed && startsOn <= closed) throw new ApiException(HttpStatus.CONFLICT, "period_closed", `o acordo nao pode comecar em periodo ja fechado (ate ${closed})`);
    const v = await one(tx, sql`select coalesce(max(version), 0) + 1 as v from influencer_deals where influencer_id = ${inf.id}`);
    const r = await one(tx, sql`
      insert into influencer_deals (tenant_id, brand_id, influencer_id, version, starts_on, currency, terms, created_by)
      values (${user.tenantId}, ${inf.brand_id}, ${inf.id}, ${v!.v}, ${startsOn}::date, ${d.currency}, ${JSON.stringify(d.terms)}::jsonb, ${user.id})
      returning *`);
    await this.audit.log(tx, user.tenantId, user, "influencer.deal_version", { type: "influencer", id: inf.id }, { version: v!.v, startsOn, currency: d.currency, terms: d.terms }, ip);
    return dealView(r!);
  }

  // ------------------------------------------------------------------ cadastro

  async list(user: SessionUser, q: { brandId?: string; status?: string; parentId?: string; q?: string }) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const conds = [sql`true`];
      if (q.brandId) {
        if (!allowedBrand(user, q.brandId)) throw forbidden("sem acesso a esta casa");
        conds.push(sql`i.brand_id = ${q.brandId}`);
      } else if (user.brandIds !== "all") conds.push(sql`i.brand_id = any(${arr(user.brandIds as string[])}::uuid[])`);
      if (q.status) conds.push(sql`i.status = ${q.status}`);
      if (q.parentId) conds.push(sql`i.parent_id = ${q.parentId}`);
      if (q.q) conds.push(sql`(i.name ilike ${"%" + q.q + "%"} or i.ref_id ilike ${"%" + q.q + "%"})`);
      const list = await rows(tx, sql`
        select i.*,
          (select count(*)::int from players p where p.influencer_id = i.id) as players,
          (select count(*)::int from players p where p.influencer_id = i.id and p.first_deposit_at is not null) as ftds,
          (select coalesce(sum(p.total_deposited_base), 0)::text from players p where p.influencer_id = i.id) as deposited_base,
          (select row_to_json(d) from (select id, version, starts_on::text as starts_on, currency, terms, created_at from influencer_deals d where d.influencer_id = i.id order by version desc limit 1) d) as deal
        from influencers i where ${sql.join(conds, sql` and `)} order by i.created_at`);
      return list.map((r): InfluencerListItem => ({ ...influencerView(r), players: r.players, ftds: r.ftds, depositedBase: Number(r.deposited_base).toFixed(2), currentDeal: r.deal ? dealView(r.deal) : null }));
    });
  }

  async create(user: SessionUser, b: z.infer<typeof influencerCreateSchema>, ip?: string): Promise<InfluencerSaved> {
    const adv: AdvancedFeature[] = [...(b.parentId ? (["hierarquia"] as const) : []), ...(b.deal ? advancedFeaturesOfTerms(b.deal.terms) : [])];
    await assertAdvanced(this.license, user.tenantId, [...new Set(adv)]);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const brand = await this.brands.getBrand(tx, b.brandId, user);
      const refId = b.refId ?? (await this.nextRefId(tx, b.brandId));
      if (await one(tx, sql`select 1 from influencers where brand_id = ${b.brandId} and lower(ref_id) = lower(${refId})`)) {
        throw new ApiException(HttpStatus.CONFLICT, "ref_id_taken", "ref_id ja usado nesta casa");
      }
      await this.checkParent(tx, b.brandId, null, b.parentId);
      const currency = b.deal?.currency ?? b.currency ?? brand.settings.currency;
      const r = await one(tx, sql`
        insert into influencers (tenant_id, brand_id, ref_id, name, public_name, socials, country, language, contact_enc, parent_id, status,
                                 currency, notes, starts_on, ends_on, person_key, created_by)
        values (${user.tenantId}, ${b.brandId}, ${refId}, ${b.name}, ${b.publicName ?? null}, ${JSON.stringify(b.socials)}::jsonb,
                ${b.country?.toUpperCase() ?? null}, ${b.language ?? null}, ${b.contact ? this.crypto.encrypt(b.contact) : null},
                ${b.parentId ?? null}, ${b.status}, ${currency}, ${b.notes ?? null}, ${b.startsOn ?? null}::date, ${b.endsOn ?? null}::date,
                ${b.personKey ?? null}, ${user.id})
        returning *`);
      const linked = await linkRetroactive(tx, b.brandId, r!.id, refId);
      await this.audit.log(tx, user.tenantId, user, "influencer.create", { type: "influencer", id: r!.id }, { brandId: b.brandId, refId, retroLinked: linked }, ip);
      const deal = b.deal ? await this.insertDeal(tx, user, r!, b.deal, ip) : null;
      return { ...influencerView(r!), retroLinked: linked, currentDeal: deal };
    });
  }

  async get(user: SessionUser, id: string): Promise<InfluencerDetail> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = await this.load(tx, user, id);
      const deals = (await rows(tx, sql`select * from influencer_deals where influencer_id = ${id} order by version`)).map(dealView);
      const children = await rows(tx, sql`select id, ref_id, name, status from influencers where parent_id = ${id} order by name`);
      return { ...influencerView(r, this.crypto), deals, children: children.map((c) => ({ id: c.id, refId: c.ref_id, name: c.name, status: c.status })) };
    });
  }

  async update(user: SessionUser, id: string, b: z.infer<typeof influencerPatchSchema>, ip?: string): Promise<InfluencerSaved> {
    if (b.parentId) await assertAdvanced(this.license, user.tenantId, ["hierarquia"]);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await this.load(tx, user, id);
      let refId: string = cur.ref_id;
      if (b.refId && b.refId !== cur.ref_id) {
        // ref_id editavel enquanto nao houver jogador ligado.
        const n = await one(tx, sql`select count(*)::int as n from players where influencer_id = ${id}`);
        if (n!.n > 0) throw new ApiException(HttpStatus.CONFLICT, "ref_id_locked", "ref_id nao pode mudar depois de haver jogador ligado");
        if (await one(tx, sql`select 1 from influencers where brand_id = ${cur.brand_id} and lower(ref_id) = lower(${b.refId}) and id <> ${id}`)) {
          throw new ApiException(HttpStatus.CONFLICT, "ref_id_taken", "ref_id ja usado nesta casa");
        }
        refId = b.refId;
      }
      if (b.parentId !== undefined) await this.checkParent(tx, cur.brand_id, id, b.parentId);
      const r = await one(tx, sql`
        update influencers set
          ref_id = ${refId}, name = ${b.name ?? cur.name}, public_name = ${b.publicName !== undefined ? b.publicName : cur.public_name},
          socials = ${JSON.stringify(b.socials ?? cur.socials)}::jsonb, country = ${b.country?.toUpperCase() ?? cur.country},
          language = ${b.language ?? cur.language}, contact_enc = ${b.contact !== undefined ? (b.contact ? this.crypto.encrypt(b.contact) : null) : cur.contact_enc},
          parent_id = ${b.parentId !== undefined ? b.parentId : cur.parent_id}, status = ${b.status ?? cur.status},
          currency = ${b.currency ?? cur.currency}, notes = ${b.notes !== undefined ? b.notes : cur.notes},
          starts_on = ${b.startsOn ?? dayStr(cur.starts_on)}::date,
          ends_on = ${b.endsOn !== undefined ? b.endsOn : dayStr(cur.ends_on)}::date,
          person_key = ${b.personKey !== undefined ? b.personKey : cur.person_key}, updated_at = now()
        where id = ${id} returning *`);
      const linked = refId !== cur.ref_id ? await linkRetroactive(tx, cur.brand_id, id, refId) : 0;
      await this.audit.log(tx, user.tenantId, user, "influencer.update", { type: "influencer", id }, { fields: Object.keys(b).filter((k) => k !== "contact"), retroLinked: linked }, ip);
      return { ...influencerView(r!), retroLinked: linked };
    });
  }

  // ------------------------------------------------------------------ acordos

  async addDeal(user: SessionUser, id: string, d: z.infer<typeof dealSchema>, ip?: string): Promise<Deal> {
    await assertAdvanced(this.license, user.tenantId, advancedFeaturesOfTerms(d.terms));
    return this.db.withTenant(user.tenantId, async (tx) => {
      const inf = await this.load(tx, user, id);
      const deal = await this.insertDeal(tx, user, inf, d, ip);
      await tx.execute(sql`update influencers set currency = ${d.currency}, updated_at = now() where id = ${id}`);
      return deal;
    });
  }

  async deals(user: SessionUser, id: string): Promise<Deal[]> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.load(tx, user, id);
      return (await rows(tx, sql`select * from influencer_deals where influencer_id = ${id} order by version`)).map(dealView);
    });
  }

  // ------------------------------------------------------------------ links e cupons

  async addLink(user: SessionUser, id: string, b: z.infer<typeof linkSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const inf = await this.load(tx, user, id);
      const brand = await this.brands.getBrand(tx, inf.brand_id, user);
      const base = b.baseUrl ?? influencerSettingsOf(brand.settings).siteUrl;
      if (!base) throw badRequest("informe baseUrl (ou configure settings.influencers.siteUrl na casa)");
      const u = new URL(assertAllowedTarget(base, await allowedLinkHosts(tx, inf.brand_id)));
      u.searchParams.set("ref", inf.ref_id);
      u.searchParams.set("sub", b.subId);
      const destination = u.toString();
      if (await one(tx, sql`select 1 from influencer_links where influencer_id = ${id} and sub_id = ${b.subId}`)) {
        throw new ApiException(HttpStatus.CONFLICT, "sub_id_taken", "sub-ID ja existe para este influenciador");
      }
      if (b.coupon && (await one(tx, sql`select 1 from influencer_links where brand_id = ${inf.brand_id} and lower(coupon) = lower(${b.coupon})`))) {
        throw new ApiException(HttpStatus.CONFLICT, "coupon_taken", "cupom ja usado nesta casa");
      }
      const r = await one(tx, sql`
        insert into influencer_links (tenant_id, brand_id, influencer_id, sub_id, base_url, destination, coupon, created_by)
        values (${user.tenantId}, ${inf.brand_id}, ${id}, ${b.subId}, ${base}, ${destination}, ${b.coupon ?? null}, ${user.id})
        returning *`);
      let short: { id: string; code: string; url: string } | null = null;
      if (b.shorten) {
        short = await this.links.create(tx, { tenantId: user.tenantId, brandId: inf.brand_id, target: destination, code: newLinkCode(7) });
        await tx.execute(sql`update tracked_links set influencer_link_id = ${r!.id} where id = ${short.id}`);
        await tx.execute(sql`update influencer_links set tracked_link_id = ${short.id} where id = ${r!.id}`);
      }
      const retro = b.coupon ? await linkRetroactiveCoupon(tx, inf.brand_id, id, inf.ref_id, b.subId, b.coupon) : 0;
      await this.audit.log(tx, user.tenantId, user, "influencer.link_create", { type: "influencer", id }, { subId: b.subId, coupon: b.coupon ?? null, retroLinked: retro }, ip);
      return { id: r!.id, subId: b.subId, url: destination, shortUrl: short?.url ?? null, coupon: b.coupon ?? null, clicks: 0, players: retro, ftds: 0, active: true };
    });
  }

  async listLinks(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const inf = await this.load(tx, user, id);
      return this.linksOf(tx, inf);
    });
  }

  /** Links com desempenho por sub-ID (cliques do encurtador, cadastros e FTDs dos jogadores com aquele sub). */
  async linksOf(tx: Tx, inf: Row) {
    const r = await rows(tx, sql`
      select l.*, t.code, coalesce(t.clicks, 0) as clicks,
        (select count(*)::int from players p where p.influencer_id = l.influencer_id and p.ref_sub = l.sub_id) as players,
        (select count(*)::int from players p where p.influencer_id = l.influencer_id and p.ref_sub = l.sub_id and p.first_deposit_at is not null) as ftds
      from influencer_links l left join tracked_links t on t.id = l.tracked_link_id
      where l.influencer_id = ${inf.id} order by l.created_at`);
    return r.map((l) => ({
      id: l.id, subId: l.sub_id, url: l.destination, shortUrl: l.code ? this.links.publicUrl(l.code) : null, coupon: l.coupon ?? null,
      clicks: l.clicks, players: l.players, ftds: l.ftds, active: l.active, createdAt: iso(l.created_at),
    }));
  }

  // ------------------------------------------------------------------ fixo por entrega

  async addDelivery(user: SessionUser, id: string, b: z.infer<typeof deliverySchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const inf = await this.load(tx, user, id);
      const r = await one(tx, sql`
        insert into influencer_deliveries (tenant_id, brand_id, influencer_id, day, amount, ref, created_by, created_at)
        values (${user.tenantId}, ${inf.brand_id}, ${id}, ${b.day}::date, ${b.amount ?? null}::numeric, ${b.ref ?? null}, ${user.id}, ${clockNow()})
        returning *`);
      await this.audit.log(tx, user.tenantId, user, "influencer.delivery", { type: "influencer", id }, b, ip);
      return { id: String(r!.id), day: b.day, amount: b.amount ?? null, ref: b.ref ?? null };
    });
  }

  // ------------------------------------------------------------------ vinculo manual e fila de ref_id desconhecido

  /** Correcao manual do vinculo. Depois do 1o deposito so dono/admin (auditado). */
  async relink(user: SessionUser, playerId: string, b: z.infer<typeof relinkSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      if (!UUID.test(playerId)) throw notFound("jogador");
      const p = await one(tx, sql`select id, brand_id, ref_id, ref_sub, influencer_id, first_deposit_at from players where id = ${playerId}`);
      if (!p || !allowedBrand(user, p.brand_id)) throw notFound("jogador");
      if (p.first_deposit_at && user.role !== "owner" && user.role !== "admin") {
        throw new ApiException(HttpStatus.CONFLICT, "relink_after_ftd", "jogador ja depositou: so dono ou admin corrige o vinculo");
      }
      let ref: string | null = null;
      if (b.influencerId) {
        const inf = await one(tx, sql`select id, brand_id, ref_id from influencers where id = ${b.influencerId}`);
        if (!inf || inf.brand_id !== p.brand_id) throw badRequest("influenciador de outra casa");
        ref = inf.ref_id;
      }
      await tx.execute(sql`
        update players set influencer_id = ${b.influencerId}, ref_id = ${ref}, ref_sub = ${b.subId ?? null},
               influencer_linked_at = ${b.influencerId ? clockNow() : null},
               source_type = case when ${ref}::text is not null then 'influencer' when source_type = 'influencer' then 'unknown' else source_type end,
               source_label = case when ${ref}::text is not null then ${ref} when source_type = 'influencer' then null else source_label end,
               updated_at = now()
        where id = ${playerId}`);
      await this.audit.log(tx, user.tenantId, user, "influencer.player_relink", { type: "player", id: playerId },
        { from: p.ref_id, to: ref, afterFtd: !!p.first_deposit_at, reason: b.reason }, ip);
      return { playerId, influencerId: b.influencerId, refId: ref, subId: b.subId ?? null };
    });
  }

  /** Jogadores que chegaram com ref_id sem influenciador cadastrado (alerta para o gestor criar o cadastro). */
  async unknownRefs(user: SessionUser, brandId?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cond = brandId
        ? (allowedBrand(user, brandId) ? sql`p.brand_id = ${brandId}` : (() => { throw forbidden("sem acesso a esta casa"); })())
        : user.brandIds === "all" ? sql`true` : sql`p.brand_id = any(${arr(user.brandIds as string[])}::uuid[])`;
      const r = await rows(tx, sql`
        select p.brand_id, min(p.ref_id) as ref_id, count(*)::int as players,
               count(*) filter (where p.first_deposit_at is not null)::int as ftds,
               min(coalesce(p.registered_at, p.created_at)) as first_seen, max(coalesce(p.registered_at, p.created_at)) as last_seen
        from players p where p.influencer_id is null and p.ref_id is not null and ${cond}
        group by p.brand_id, lower(p.ref_id) order by count(*) desc, min(p.ref_id) limit 500`);
      return r.map((x) => ({ brandId: x.brand_id, refId: x.ref_id, players: x.players, ftds: x.ftds, firstSeen: iso(x.first_seen), lastSeen: iso(x.last_seen) }));
    });
  }

  // ------------------------------------------------------------------ fraude (casos em revisao)

  async fraudCases(user: SessionUser, brandId: string, status: "aberto" | "confirmado" | "descartado" | "todos" = "aberto") {
    await assertAdvanced(this.license, user.tenantId, ["casos_fraude"]);
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const cond = status === "aberto" ? sql`f.decision is null` : status === "confirmado" ? sql`f.decision = 'confirmar'` : status === "descartado" ? sql`f.decision = 'descartar'` : sql`true`;
      const r = await rows(tx, sql`
        select f.*, p.external_id, p.phone_cc, p.phone_last4, p.first_deposit_at, i.ref_id, i.name as influencer_name
        from influencer_fraud_cases f join players p on p.id = f.player_id left join influencers i on i.id = f.influencer_id
        where f.brand_id = ${brandId} and ${cond} order by f.opened_at desc limit 1000`);
      return r.map((f) => ({
        playerId: f.player_id, externalId: f.external_id, phoneMasked: f.phone_last4 ? `${f.phone_cc ? "+" + f.phone_cc + " " : ""}••••••${f.phone_last4}` : null,
        influencer: f.influencer_id ? { id: f.influencer_id, refId: f.ref_id, name: f.influencer_name } : null,
        signals: f.signals, openedAt: iso(f.opened_at), firstDepositAt: iso(f.first_deposit_at),
        decision: f.decision ?? null, decidedAt: iso(f.decided_at), note: f.decision_note ?? null,
      }));
    });
  }

  async decideFraud(user: SessionUser, playerId: string, b: z.infer<typeof fraudDecisionSchema>, ip?: string) {
    await assertAdvanced(this.license, user.tenantId, ["casos_fraude"]);
    return this.db.withTenant(user.tenantId, async (tx) => {
      if (!UUID.test(playerId)) throw notFound("caso");
      const f = await one(tx, sql`select * from influencer_fraud_cases where player_id = ${playerId}`);
      if (!f || !allowedBrand(user, f.brand_id)) throw notFound("caso");
      if (f.decision) throw new ApiException(HttpStatus.CONFLICT, "already_decided", "caso ja decidido");
      const at = clockNow();
      await tx.execute(sql`
        update influencer_fraud_cases set decision = ${b.decision}, decided_at = ${at}, decided_by = ${user.id}, decision_note = ${b.note ?? null}, updated_at = now()
        where player_id = ${playerId}`);
      await this.audit.log(tx, user.tenantId, user, `influencer.fraud_${b.decision}`, { type: "player", id: playerId }, { signals: f.signals, note: b.note ?? null }, ip);
      return { playerId, decision: b.decision, decidedAt: at.toISOString() };
    });
  }
}

export function dealView(r: Row): Deal {
  return { id: r.id, version: r.version, startsOn: dayStr(r.starts_on)!, currency: r.currency, terms: r.terms, createdAt: iso(r.created_at) };
}
