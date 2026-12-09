import { HttpStatus, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { ApiException } from "../common/http.js";
import { AuditService } from "../audit/audit.service.js";
import { config } from "../config.js";
import { DbService, one, rows } from "../db/db.service.js";

const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const periodSchema = z.object({
  from: z.string().regex(dayPattern), to: z.string().regex(dayPattern), timezone: z.string().min(1).max(64),
}).superRefine((p, ctx) => {
  try { new Intl.DateTimeFormat("en", { timeZone: p.timezone }); } catch { ctx.addIssue({ code: "custom", path: ["timezone"], message: "fuso horario invalido" }); }
  const from = Date.parse(`${p.from}T00:00:00Z`); const to = Date.parse(`${p.to}T00:00:00Z`);
  if (!Number.isFinite(from) || new Date(from).toISOString().slice(0, 10) !== p.from) ctx.addIssue({ code: "custom", path: ["from"], message: "data inicial invalida" });
  if (!Number.isFinite(to) || new Date(to).toISOString().slice(0, 10) !== p.to) ctx.addIssue({ code: "custom", path: ["to"], message: "data final invalida" });
  if (to < from) ctx.addIssue({ code: "custom", path: ["to"], message: "intervalo invalido" });
  if (to - from > 366 * 86_400_000) ctx.addIssue({ code: "custom", path: ["to"], message: "intervalo maximo de 367 dias" });
});

export const productOwnerSaleSchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  customerName: z.string().trim().min(2).max(120),
  country: z.string().length(2).transform((v) => v.toUpperCase()).refine((v) => /^[A-Z]{2}$/.test(v)),
  trialSignupId: z.string().uuid().nullable().optional(),
});

const transitionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm_payment"), amount: z.number().positive().max(1e12), currency: z.string().regex(/^[A-Z]{3}$/), reference: z.string().trim().min(3).max(120) }),
  z.object({ action: z.literal("issue_license") }),
  z.object({ action: z.literal("deliver_license") }),
  z.object({ action: z.literal("confirm_installation") }),
]);

type Period = z.infer<typeof periodSchema>;
type SaleAction = z.infer<typeof transitionSchema>;

@Injectable()
export class ProductOwnerService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  /** Falha fechada: papel de owner sozinho nao basta, pois cada cliente tem seu proprio owner. */
  private assertOwner(user: SessionUser): void {
    const allowedEmail = config.productOwnerAdminEmail;
    if (!allowedEmail || user.role !== "owner" || user.email.trim().toLowerCase() !== allowedEmail) {
      throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "recurso indisponivel");
    }
  }

  access(user: SessionUser) {
    this.assertOwner(user);
    return { enabled: true, scope: "product_owner" as const };
  }

  async overview(user: SessionUser, rawPeriod: unknown) {
    this.assertOwner(user);
    const parsed = periodSchema.safeParse(rawPeriod);
    if (!parsed.success) {
      const paths = new Set(parsed.error.issues.map((issue) => issue.path[0]));
      const message = paths.has("timezone") ? "fuso horario invalido" : paths.has("from") || paths.has("to") ? "intervalo de datas invalido" : "periodo invalido";
      throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_period", message);
    }
    const p = parsed.data;
    const trialsAvailable = true;
    const trialRows = trialsAvailable ? await this.db.rawRows<{
      id: string; country: string | null; created_at: Date; verified_at: Date | null; company: string | null; trial_ends_at: Date | null;
    }>(sql`
      select s.id, s.country, s.created_at, s.verified_at, s.company, t.trial_ends_at
      from signups s left join trial_tenants() t on t.id = s.tenant_id
      where s.origin = 'owner_invite' and ((s.created_at >= (${p.from}::date::timestamp at time zone ${p.timezone})
          and s.created_at < ((${p.to}::date + 1)::timestamp at time zone ${p.timezone}))
         or (s.verified_at >= (${p.from}::date::timestamp at time zone ${p.timezone})
          and s.verified_at < ((${p.to}::date + 1)::timestamp at time zone ${p.timezone})))
      order by s.created_at desc limit 5000`) : [];

    return this.db.withTenant(user.tenantId, async (tx) => {
      const sales = await rows(tx, sql`
        select id, trial_signup_id as "trialSignupId", company_name as "companyName", customer_name as "customerName", country,
          currency, amount::text as amount, payment_status as "paymentStatus", payment_confirmed_at as "paymentConfirmedAt",
          license_status as "licenseStatus", license_issued_at as "licenseIssuedAt", license_delivered_at as "licenseDeliveredAt",
          installation_confirmed_at as "installationConfirmedAt", created_at as "createdAt"
        from product_owner_sales where tenant_id = ${user.tenantId}
        order by created_at desc limit 200`);
      const summary = await one(tx, sql`
        select count(*) filter (where payment_status = 'confirmed' and payment_confirmed_at >= (${p.from}::date::timestamp at time zone ${p.timezone}) and payment_confirmed_at < ((${p.to}::date + 1)::timestamp at time zone ${p.timezone}))::int as "salesConfirmed",
               count(*) filter (where license_delivered_at >= (${p.from}::date::timestamp at time zone ${p.timezone}) and license_delivered_at < ((${p.to}::date + 1)::timestamp at time zone ${p.timezone}))::int as "licensesDelivered"
        from product_owner_sales where tenant_id = ${user.tenantId}`);
      const trialMetrics = trialsAvailable ? await this.db.rawRows<{ leads: number; started: number }>(sql`
        select count(*) filter (where created_at >= (${p.from}::date::timestamp at time zone ${p.timezone}) and created_at < ((${p.to}::date + 1)::timestamp at time zone ${p.timezone}))::int as leads,
          count(*) filter (where verified_at >= (${p.from}::date::timestamp at time zone ${p.timezone}) and verified_at < ((${p.to}::date + 1)::timestamp at time zone ${p.timezone}))::int as started
        from signups where origin = 'owner_invite'`) : [];
      const revenue = await rows(tx, sql`
        select currency, sum(amount)::text as amount, count(*)::int as count from product_owner_sales
        where tenant_id = ${user.tenantId} and payment_status = 'confirmed'
          and payment_confirmed_at >= (${p.from}::date::timestamp at time zone ${p.timezone})
          and payment_confirmed_at < ((${p.to}::date + 1)::timestamp at time zone ${p.timezone})
        group by currency order by currency`);
      const ownerEvents = await rows(tx, sql`
        select e.id, e.kind, e.country, e.occurred_at as at, s.company_name as company
        from product_owner_events e left join product_owner_sales s on s.id = e.sale_id and s.tenant_id = e.tenant_id
        where e.tenant_id = ${user.tenantId} and e.occurred_at >= (${p.from}::date::timestamp at time zone ${p.timezone})
          and e.occurred_at < ((${p.to}::date + 1)::timestamp at time zone ${p.timezone})
        order by e.occurred_at desc limit 100`);
      const cohort = trialsAvailable ? await one(tx, sql`
        with eligible as (
          select x.id, x.verified_at from signups x
          where x.origin = 'owner_invite' and x.verified_at is not null and x.verified_at >= (${p.from}::date::timestamp at time zone ${p.timezone})
            and x.verified_at < ((${p.to}::date + 1)::timestamp at time zone ${p.timezone})
            and x.verified_at <= now() - interval '30 days'
        )
        select count(*)::int as eligible,
          count(*) filter (where exists (
            select 1 from product_owner_sales s where s.tenant_id = ${user.tenantId} and s.trial_signup_id = eligible.id
              and s.payment_status = 'confirmed' and s.payment_confirmed_at <= eligible.verified_at + interval '30 days'
          ))::int as converted from eligible`) : null;
      const countrySales = await rows(tx, sql`
        select country, count(*) filter (where kind = 'payment_confirmed')::int as sales,
          count(*) filter (where kind = 'license_delivered')::int as delivered
        from product_owner_events where tenant_id = ${user.tenantId}
          and occurred_at >= (${p.from}::date::timestamp at time zone ${p.timezone})
          and occurred_at < ((${p.to}::date + 1)::timestamp at time zone ${p.timezone})
        group by country`);
      const activeTrials = trialsAvailable ? await this.db.rawRows<{ count: number }>(sql`
        select count(distinct s.tenant_id)::int as count from signups s join trial_tenants() t on t.id = s.tenant_id
        where s.origin = 'owner_invite' and t.trial_ends_at > now()`): [];
      const inPeriod = (at: Date | string | null) => {
        if (!at) return false;
        const local = new Intl.DateTimeFormat("en-CA", { timeZone: p.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
        return local >= p.from && local <= p.to;
      };
      const trialEvents = trialRows.filter((x) => inPeriod(x.verified_at)).map((x) => ({ id: `trial-${x.id}`, kind: "trial_started", country: x.country, at: x.verified_at, company: x.company }));
      const recent = [...trialEvents, ...ownerEvents].sort((a, b) => new Date(b.at ?? 0).getTime() - new Date(a.at ?? 0).getTime()).slice(0, 16);
      const byCountry = new Map<string, { country: string; trials: number; sales: number; delivered: number }>();
      for (const t of trialRows) if (inPeriod(t.verified_at) && t.country) {
        const country = t.country.toUpperCase(); const row = byCountry.get(country) ?? { country, trials: 0, sales: 0, delivered: 0 }; row.trials++; byCountry.set(country, row);
      }
      for (const x of countrySales) {
        const country = String(x.country).trim().toUpperCase(); const row = byCountry.get(country) ?? { country, trials: 0, sales: 0, delivered: 0 };
        row.sales = Number(x.sales); row.delivered = Number(x.delivered); byCountry.set(country, row);
      }
      const trialsStarted = trialsAvailable ? Number(trialMetrics[0]?.started ?? 0) : null;
      const leads = trialsAvailable ? Number(trialMetrics[0]?.leads ?? 0) : null;
      const countries = [...byCountry.values()].sort((a, b) => b.sales - a.sales || b.trials - a.trials || a.country.localeCompare(b.country));
      const daily = new Map<string, { date: string; country: string | null; trials: number; sales: number; licenses: number }>();
      const bump = (at: Date | string | null, key: "trials" | "sales" | "licenses", country: string | null) => {
        if (!at) return;
        const date = new Intl.DateTimeFormat("en-CA", { timeZone: p.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
        const normalizedCountry = country ? country.trim().toUpperCase() : null;
        const id = `${date}:${normalizedCountry ?? "?"}`;
        const row = daily.get(id) ?? { date, country: normalizedCountry, trials: 0, sales: 0, licenses: 0 }; row[key]++; daily.set(id, row);
      };
      for (const t of trialRows) if (inPeriod(t.verified_at)) bump(t.verified_at, "trials", t.country);
      for (const e of ownerEvents) {
        if (e.kind === "payment_confirmed") bump(e.at, "sales", e.country);
        if (e.kind === "license_delivered") bump(e.at, "licenses", e.country);
      }
      return {
        refreshedAt: new Date().toISOString(),
        selectedPeriod: { from: p.from, to: p.to, timezone: p.timezone },
        sources: { trials: "signups.owner_invite", sales: "registro_manual_do_proprietario", revenue: "pagamentos_confirmados" },
        metrics: {
          leadsCreated: leads, trialsStarted, activeTrials: trialsAvailable ? Number(activeTrials[0]?.count ?? 0) : null,
          salesConfirmed: Number(summary?.salesConfirmed ?? 0), licensesDelivered: Number(summary?.licensesDelivered ?? 0),
          conversion30d: Number(cohort?.eligible ?? 0) > 0 ? Number(cohort?.converted ?? 0) / Number(cohort?.eligible ?? 0) : null,
          conversionCohortSize: Number(cohort?.eligible ?? 0), conversionCount: Number(cohort?.converted ?? 0),
        },
        revenueByCurrency: revenue.map((x) => ({ currency: x.currency, amount: x.amount, count: Number(x.count) })),
        countries, daily: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date) || String(a.country).localeCompare(String(b.country))),
        recentActivity: recent, sales,
        trialOptions: trialRows.filter((x) => x.verified_at).map((x) => ({ id: x.id, company: x.company, country: x.country, verifiedAt: x.verified_at! })),
        trialSignupAvailable: trialsAvailable,
        trialManagementAvailable: true,
      };
    });
  }

  async createSale(user: SessionUser, raw: unknown, ip?: string) {
    this.assertOwner(user);
    const b = productOwnerSaleSchema.parse(raw);
    return this.db.withTenant(user.tenantId, async (tx) => {
      if (b.trialSignupId) {
        const signup = await one(tx, sql`select id from signups where id = ${b.trialSignupId} and verified_at is not null`);
        if (!signup) throw new ApiException(HttpStatus.NOT_FOUND, "trial_not_found", "teste verificado nao encontrado");
      }
      const created = await one(tx, sql`
        insert into product_owner_sales (tenant_id, trial_signup_id, company_name, customer_name, country, created_by)
        values (${user.tenantId}, ${b.trialSignupId ?? null}, ${b.companyName}, ${b.customerName}, ${b.country}, ${user.id}) returning *`);
      await tx.execute(sql`insert into product_owner_events (tenant_id, sale_id, kind, country, actor_user_id) values (${user.tenantId}, ${created!.id}, 'sale_registered', ${b.country}, ${user.id})`);
      await this.audit.log(tx, user.tenantId, user, "product_owner.sale_registered", { type: "product_sale", id: created!.id }, { country: b.country, linkedTrial: !!b.trialSignupId }, ip);
      return { id: created!.id };
    });
  }

  async transition(user: SessionUser, saleId: string, raw: unknown, ip?: string) {
    this.assertOwner(user);
    if (!z.string().uuid().safeParse(saleId).success) throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "venda nao encontrada");
    const b = transitionSchema.parse(raw) as SaleAction;
    return this.db.withTenant(user.tenantId, async (tx) => {
      const sale = await one(tx, sql`select * from product_owner_sales where tenant_id = ${user.tenantId} and id = ${saleId} for update`);
      if (!sale) throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "venda nao encontrada");
      const now = new Date(); let kind: string;
      if (b.action === "confirm_payment") {
        if (sale.payment_status !== "pending") throw new ApiException(HttpStatus.CONFLICT, "invalid_transition", "pagamento nao esta pendente");
        await tx.execute(sql`update product_owner_sales set amount = ${b.amount}, currency = ${b.currency}, payment_reference = ${b.reference}, payment_status = 'confirmed', payment_confirmed_at = now(), updated_at = now() where id = ${saleId}`); kind = "payment_confirmed";
      } else if (b.action === "issue_license") {
        if (sale.payment_status !== "confirmed" || sale.license_status !== "pending") throw new ApiException(HttpStatus.CONFLICT, "invalid_transition", "confirme a compra antes de registrar a emissao");
        await tx.execute(sql`update product_owner_sales set license_status = 'issued', license_issued_at = now(), updated_at = now() where id = ${saleId}`); kind = "license_issued";
      } else if (b.action === "deliver_license") {
        if (sale.license_status !== "issued") throw new ApiException(HttpStatus.CONFLICT, "invalid_transition", "registre a emissao antes da entrega");
        await tx.execute(sql`update product_owner_sales set license_status = 'delivered', license_delivered_at = now(), updated_at = now() where id = ${saleId}`); kind = "license_delivered";
      } else {
        if (sale.license_status !== "delivered") throw new ApiException(HttpStatus.CONFLICT, "invalid_transition", "registre a entrega antes de confirmar a instalacao");
        await tx.execute(sql`update product_owner_sales set license_status = 'installed', installation_confirmed_at = now(), updated_at = now() where id = ${saleId}`); kind = "installation_confirmed";
      }
      await tx.execute(sql`insert into product_owner_events (tenant_id, sale_id, kind, country, occurred_at, actor_user_id) values (${user.tenantId}, ${saleId}, ${kind}, ${sale.country}, ${now.toISOString()}, ${user.id})`);
      await this.audit.log(tx, user.tenantId, user, `product_owner.${kind}`, { type: "product_sale", id: saleId }, {}, ip);
      return { ok: true };
    });
  }
}

export { periodSchema, transitionSchema };
