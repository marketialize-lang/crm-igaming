import { Body, Controller, Get, Injectable, Patch, Post, Put, Req, Param } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { RequirePermission, CurrentUser, type AuthedRequest } from "../auth/permissions.js";
import { config } from "../config.js";
import { ApiException, parseBody } from "../common/http.js";

/** Numero internacional so com digitos (wa.me exige sem + e sem espacos). */
export const normalizeSupportPhone = (v: string): string => v.replace(/[^\d]/g, "");
/** @usuario ou link t.me/usuario -> usuario. */
export const normalizeTelegram = (v: string): string => v.trim().replace(/^https?:\/\/(t\.me|telegram\.me)\//i, "").replace(/^@/, "").replace(/[/?#].*$/, "");

export const supportSchema = z.object({
  whatsapp: z.string().trim().max(30).transform(normalizeSupportPhone).refine((v) => v === "" || /^\d{8,15}$/.test(v), "WhatsApp: use o numero internacional (8 a 15 digitos)"),
  telegram: z.string().trim().max(80).transform(normalizeTelegram).refine((v) => v === "" || /^[A-Za-z0-9_]{4,32}$/.test(v), "Telegram: usuario com 4 a 32 letras, numeros ou _"),
  email: z.string().trim().max(254).refine((v) => v === "" || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), "e-mail invalido"),
  firstResponseBusinessDays: z.number().int().min(1).max(30).nullable().default(null),
});

export interface SupportInfo { whatsapp: string | null; telegram: string | null; email: string | null; whatsappUrl: string | null; telegramUrl: string | null; emailUrl: string | null; firstResponseBusinessDays: number | null; source: "env" | "panel" | "mixed" | "none" }

const ticketSchema = z.object({
  subject: z.string().trim().min(3).max(120),
  description: z.string().trim().min(10).max(5_000),
  doctorReport: z.string().max(65_536).default(""),
});
const PII = /(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?<!\d)\+?\d[\d ()-]{7,}\d|\bplayer[_ -]?id\s*[:=]\s*\S+)/i;

export interface SupportTicket {
  id: string;
  subject: string;
  description: string;
  doctorReport: string;
  status: "open" | "closed";
  createdAt: string;
  updatedAt: string;
}

/** Contato de suporte do vendedor, por instalacao: variaveis SUPPORT_* no install, editaveis pelo dono admin da instancia. */
@Injectable()
export class SupportService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  envValues() {
    const env = process.env;
    return {
      whatsapp: normalizeSupportPhone(env.SUPPORT_WHATSAPP ?? ""),
      telegram: normalizeTelegram(env.SUPPORT_TELEGRAM ?? ""),
      email: (env.SUPPORT_EMAIL ?? "").trim(),
    };
  }

  async get(): Promise<SupportInfo> {
    const [row] = await this.db.rawRows(sql`select whatsapp, telegram, email, first_response_business_days from instance_support where id = 1`);
    const env = this.envValues();
    const pick = (k: "whatsapp" | "telegram" | "email") => (row && row[k] !== null && row[k] !== undefined ? String(row[k]) : env[k]) || null;
    const v = { whatsapp: pick("whatsapp"), telegram: pick("telegram"), email: pick("email") };
    const fromDb = !!row && (["whatsapp", "telegram", "email"] as const).some((k) => row[k] !== null);
    const fromEnv = Object.values(env).some(Boolean);
    return {
      ...v,
      whatsappUrl: v.whatsapp ? `https://wa.me/${v.whatsapp}` : null,
      telegramUrl: v.telegram ? `https://t.me/${v.telegram}` : null,
      emailUrl: v.email ? `mailto:${v.email}` : null,
      firstResponseBusinessDays: row?.first_response_business_days ?? null,
      source: fromDb && fromEnv ? "mixed" : fromDb ? "panel" : fromEnv ? "env" : "none",
    };
  }

  /** Dono/admin da instancia: em instalacao propria, o dono/admin do grupo; na instancia do vendedor (multi-tenant), so o tenant do vendedor. */
  canEdit(u: SessionUser): boolean {
    if (u.role !== "owner" && u.role !== "admin") return false;
    if (config.deploymentMode === "hosted_trial") return !!config.trialVendorTenantId && config.trialVendorTenantId === u.tenantId;
    return true;
  }

  async put(u: SessionUser, b: z.infer<typeof supportSchema>, ip?: string): Promise<SupportInfo> {
    if (!this.canEdit(u)) throw new ApiException(403, "forbidden", "so o dono/admin da instancia edita o suporte");
    await this.db.withTenant(u.tenantId, async (tx) => {
      await tx.execute(sql`
        insert into instance_support (id, whatsapp, telegram, email, first_response_business_days, updated_by, updated_at) values (1, ${b.whatsapp || null}, ${b.telegram || null}, ${b.email || null}, ${b.firstResponseBusinessDays}, ${u.id}, now())
        on conflict (id) do update set whatsapp = excluded.whatsapp, telegram = excluded.telegram, email = excluded.email, first_response_business_days = excluded.first_response_business_days, updated_by = excluded.updated_by, updated_at = now()`);
      await this.audit.log(tx, u.tenantId, u, "support.update", { type: "instance" }, { whatsapp: !!b.whatsapp, telegram: !!b.telegram, email: !!b.email, firstResponseBusinessDays: b.firstResponseBusinessDays }, ip);
    });
    return this.get();
  }

  async tickets(u: SessionUser): Promise<SupportTicket[]> {
    return this.db.withTenant(u.tenantId, async (tx) => (await rows(tx, sql`
      select id, subject, description, doctor_report, status, created_at, updated_at
      from seller_support_tickets where tenant_id = ${u.tenantId}
      order by created_at desc limit 100`)).map(ticketView));
  }

  async createTicket(u: SessionUser, b: z.infer<typeof ticketSchema>, ip?: string): Promise<SupportTicket> {
    const material = `${b.description}\n${b.doctorReport}`;
    if (PII.test(material)) throw new ApiException(400, "support_personal_data", "Remova e-mails, telefones e identificadores de jogadores antes de abrir o chamado.");
    return this.db.withTenant(u.tenantId, async (tx) => {
      const t = await one(tx, sql`insert into seller_support_tickets
        (tenant_id, created_by, subject, description, doctor_report)
        values (${u.tenantId}, ${u.id}, ${b.subject}, ${b.description}, ${b.doctorReport || null}) returning *`);
      await this.audit.log(tx, u.tenantId, u, "support.ticket.create", { type: "support_ticket", id: t!.id }, { hasDoctorReport: !!b.doctorReport }, ip);
      return ticketView(t!);
    });
  }

  async closeTicket(u: SessionUser, id: string, ip?: string): Promise<SupportTicket> {
    return this.db.withTenant(u.tenantId, async (tx) => {
      const t = await one(tx, sql`update seller_support_tickets set status = 'closed', updated_at = now()
        where id = ${id} and tenant_id = ${u.tenantId} and (created_by = ${u.id} or ${u.role === "owner" || u.role === "admin"}) returning *`);
      if (!t) throw new ApiException(404, "not_found", "chamado nao encontrado");
      await this.audit.log(tx, u.tenantId, u, "support.ticket.close", { type: "support_ticket", id }, {}, ip);
      return ticketView(t);
    });
  }
}

function ticketView(r: Record<string, any>): SupportTicket {
  return { id: r.id, subject: r.subject, description: r.description, doctorReport: r.doctor_report ?? "", status: r.status, createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString() };
}

@Controller("support")
export class SupportController {
  constructor(private readonly support: SupportService) {}

  /** Qualquer usuario logado le (botao "Falar com o suporte"). */
  @Get()
  async get(@CurrentUser() u: SessionUser) {
    return { ...(await this.support.get()), canEdit: this.support.canEdit(u) };
  }

  @Get("tickets")
  async tickets(@CurrentUser() u: SessionUser) { return { tickets: await this.support.tickets(u) }; }

  @Post("tickets")
  async createTicket(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.support.createTicket(req.user, parseBody(ticketSchema, body), req.ip);
  }

  @Patch("tickets/:id/close")
  async closeTicket(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.support.closeTicket(req.user, id, req.ip);
  }

  @Put()
  @RequirePermission("settings.manage")
  async put(@Req() req: AuthedRequest, @Body() body: unknown) {
    return { ...(await this.support.put(req.user, parseBody(supportSchema, body), req.ip)), canEdit: true };
  }
}
