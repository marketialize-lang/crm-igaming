import { Body, Controller, Get, Put } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, rows } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { CurrentUser, RequirePermission } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";

/** Taxas de cambio para a moeda base do dono. Fase 1: editaveis manualmente; atualizacao automatica fica para depois. */
export const SEED_RATES_USD: Record<string, string> = {
  USD: "1", USDT: "1", USDC: "1", EUR: "1.08", GBP: "1.27", BRL: "0.18", MXN: "0.055", ARS: "0.001", CLP: "0.0011",
  COP: "0.00025", PEN: "0.27", INR: "0.012", PHP: "0.017", IDR: "0.000063", VND: "0.00004", THB: "0.028", MYR: "0.22",
  SGD: "0.74", CNY: "0.14", HKD: "0.128", TWD: "0.031", JPY: "0.0066", KRW: "0.00072", BDT: "0.0084", PKR: "0.0036",
  NGN: "0.00065", KES: "0.0077", ZAR: "0.055", TRY: "0.029", BTC: "90000", ETH: "3000",
};

const putSchema = z.object({
  rates: z.array(z.object({ currency: z.string().regex(/^[A-Z0-9]{3,10}$/), rateToBase: z.string().regex(/^\d+(\.\d+)?$/) })).min(1).max(300),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

@Controller("fx")
export class FxController {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  @Get()
  async list(@CurrentUser() user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const base = await rows(tx, sql`select base_currency from tenants where id = ${user.tenantId}`);
      const r = await rows(tx, sql`
        select distinct on (currency) currency, to_char(date, 'YYYY-MM-DD') as date, rate_to_base::text as rate
        from fx_rates order by currency, date desc`);
      return { baseCurrency: base[0]?.base_currency ?? "USD", rates: r.map((x) => ({ currency: x.currency, date: x.date, rateToBase: x.rate })) };
    });
  }

  @Put()
  @RequirePermission("settings.manage")
  async put(@CurrentUser() user: SessionUser, @Body() body: unknown) {
    const b = parseBody(putSchema, body);
    const date = b.date ?? new Date().toISOString().slice(0, 10);
    await this.db.withTenant(user.tenantId, async (tx) => {
      for (const r of b.rates) {
        await tx.execute(sql`
          insert into fx_rates (tenant_id, currency, date, rate_to_base) values (${user.tenantId}, ${r.currency}, ${date}::date, ${r.rateToBase}::numeric)
          on conflict (tenant_id, currency, date) do update set rate_to_base = excluded.rate_to_base`);
      }
      await this.audit.log(tx, user.tenantId, user, "fx.update", { type: "fx" }, { count: b.rates.length, date });
    });
    return this.list(user);
  }
}
