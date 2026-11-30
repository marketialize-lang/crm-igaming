import { Body, Controller, Get, Put, Req } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, one, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { CurrentUser, type AuthedRequest } from "../auth/permissions.js";
import { forbidden, parseBody } from "../common/http.js";

/** Etapas do assistente de primeira configuracao, na ordem em que aparecem no painel. */
export const ONBOARDING_STEPS = ["language", "company", "brand", "license", "apikey", "connection", "aiAgents", "whatsapp", "channels", "team", "done"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
/** Etapas que o dono pode pular. */
export const OPTIONAL_STEPS: OnboardingStep[] = ["license", "aiAgents", "whatsapp", "channels", "team"];
type StepState = "done" | "skipped";

interface Stored {
  steps?: Partial<Record<OnboardingStep, StepState>>;
  current?: OnboardingStep;
  completedAt?: string | null;
  updatedAt?: string;
}

const putSchema = z.object({
  steps: z.record(z.enum(ONBOARDING_STEPS), z.enum(["done", "skipped", "pending"])).optional(),
  current: z.enum(ONBOARDING_STEPS).optional(),
  company: z.object({ name: z.string().trim().min(1).max(120), baseCurrency: z.string().regex(/^[A-Z0-9]{3,10}$/) }).optional(),
  /** true conclui o assistente; false o reabre (ex.: pela pagina Tutoriais). */
  complete: z.boolean().optional(),
});

/**
 * Assistente de primeira configuracao (so dono/admin). O progresso fica em tenants.settings.onboarding (por tenant, sem migracao).
 * O GET junta o que foi marcado com o que o sistema ja sabe (casa criada, chave, primeiro evento, equipe), para o
 * assistente mostrar o passo "testar conexao" ao vivo e retomar de onde parou.
 */
@Controller("onboarding")
export class OnboardingController {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  @Get()
  get(@CurrentUser() user: SessionUser) {
    assertOwnerOrAdmin(user);
    return this.db.withTenant(user.tenantId, (tx) => this.view(tx, user.tenantId));
  }

  @Put()
  async put(@Req() req: AuthedRequest, @Body() body: unknown) {
    const user = req.user;
    assertOwnerOrAdmin(user);
    const b = parseBody(putSchema, body);
    return this.db.withTenant(user.tenantId, async (tx) => {
      if (b.company) {
        await tx.execute(sql`update tenants set name = ${b.company.name}, base_currency = ${b.company.baseCurrency} where id = ${user.tenantId}`);
      }
      const cur = (await one(tx, sql`select settings from tenants where id = ${user.tenantId}`))?.settings ?? {};
      const ob: Stored = { ...(cur.onboarding ?? {}) };
      const steps = { ...(ob.steps ?? {}) };
      for (const [k, v] of Object.entries(b.steps ?? {}) as [OnboardingStep, StepState | "pending"][]) {
        if (v === "pending") delete steps[k];
        else if (v === "skipped" && !OPTIONAL_STEPS.includes(k)) throw forbidden(`a etapa ${k} nao pode ser pulada`);
        else steps[k] = v;
      }
      if (b.company) steps.company = "done";
      ob.steps = steps;
      if (b.current) ob.current = b.current;
      if (b.complete === true) { ob.completedAt = new Date().toISOString(); steps.done = "done"; }
      if (b.complete === false) { ob.completedAt = null; delete steps.done; ob.current = "language"; }
      ob.updatedAt = new Date().toISOString();
      await tx.execute(sql`update tenants set settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{onboarding}', ${JSON.stringify(ob)}::jsonb) where id = ${user.tenantId}`);
      await this.audit.log(tx, user.tenantId, user, "tenant.onboarding_update", { type: "tenant", id: user.tenantId }, { ...b, company: b.company ? { ...b.company } : undefined }, req.ip);
      return this.view(tx, user.tenantId);
    });
  }

  private async view(tx: Tx, tenantId: string) {
    const t = await one(tx, sql`select name, base_currency, settings from tenants where id = ${tenantId}`);
    const ob: Stored = t?.settings?.onboarding ?? {};
    const f = await one(
      tx,
      sql`select
            (select count(*)::int from brands where not is_demo) as brands,
            (select count(*)::int from api_keys where revoked_at is null) as keys,
            (select count(*)::int from events_raw where status <> 'rejected') as events,
            (select count(*)::int from events_raw where status = 'rejected') as rejected,
            (select min(received_at) from events_raw where status <> 'rejected') as first_event,
            (select max(received_at) from events_raw where status <> 'rejected') as last_event,
            (select count(*)::int from users where active) as users`,
    );
    const facts = {
      brands: f?.brands ?? 0,
      apiKeys: f?.keys ?? 0,
      eventsReceived: f?.events ?? 0,
      eventsRejected: f?.rejected ?? 0,
      firstEventAt: f?.first_event ? new Date(f.first_event).toISOString() : null,
      lastEventAt: f?.last_event ? new Date(f.last_event).toISOString() : null,
      users: f?.users ?? 0,
    };
    // Estado efetivo: o que o dono marcou + o que o sistema ja confirma sozinho.
    const steps: Partial<Record<OnboardingStep, StepState>> = { ...(ob.steps ?? {}) };
    if (facts.brands > 0 && !steps.brand) steps.brand = "done";
    if (facts.apiKeys > 0 && !steps.apikey) steps.apikey = "done";
    if (facts.eventsReceived > 0) steps.connection = "done";
    if (facts.users > 1 && !steps.team) steps.team = "done";
    const completed = !!ob.completedAt;
    const flow = ONBOARDING_STEPS.filter((s) => s !== "done");
    const pending = flow.filter((s) => !steps[s]);
    return {
      completed,
      completedAt: ob.completedAt ?? null,
      steps,
      current: ob.current ?? pending[0] ?? "done",
      next: pending[0] ?? "done",
      progress: { done: flow.length - pending.length, total: flow.length },
      company: { name: t?.name ?? "", baseCurrency: t?.base_currency ?? "USD" },
      facts,
    };
  }
}

function assertOwnerOrAdmin(user: SessionUser) {
  if (user.role !== "owner" && user.role !== "admin") throw forbidden("so dono ou admin");
}
