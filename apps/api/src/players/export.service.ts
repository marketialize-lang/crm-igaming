import { Injectable } from "@nestjs/common";
import type { Response } from "express";
import { sql } from "drizzle-orm";
import type { PlayerFilters, SessionUser } from "@crm/shared";
import { DbService, rows } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { AuditService } from "../audit/audit.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { can } from "../auth/permissions.js";
import { forbidden } from "../common/http.js";
import { buildWhere, CARD_COLUMNS, CARD_FROM, rowToCard } from "./players.service.js";

const MAX_ROWS = Number(process.env.EXPORT_MAX_ROWS ?? 200_000);

function csv(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  // Neutraliza injecao de formula no Excel.
  const isNumber = /^[+-]?\d+(\.\d+)?$/.test(s); // celular "+55..." e numeros negativos nao sao formula
  const safe = !isNumber && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Exportacao CSV (nome + celular completo + metricas). So com permissao players.export (owner/admin).
 * Primeira linha = marca d'agua (quem exportou e quando). Registra na auditoria (acao "players.export"),
 * que alimenta o alerta ao dono no painel.
 */
@Injectable()
export class ExportService {
  constructor(
    private readonly db: DbService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  async exportCsv(user: SessionUser, f: PlayerFilters, res: Response, ip?: string): Promise<void> {
    if (!can(user, "players.export")) throw forbidden("permissao necessaria: players.export");
    const data = await this.db.withTenant(user.tenantId, async (tx) => {
      const list = await rows(tx, sql`
        select ${CARD_COLUMNS}, b.name as brand_name from ${CARD_FROM} ${buildWhere(user, f)}
        order by p.brand_id, p.created_at limit ${MAX_ROWS}`);
      await this.audit.log(tx, user.tenantId, user, "players.export", { type: "players" }, { count: list.length, filters: f }, ip);
      return list;
    });
    const stamp = new Date().toISOString();
    // Alerta ao dono/admin em tempo real (alem da auditoria).
    this.realtime.emitTenant(user.tenantId, { type: "audit.alert", action: "players.export", by: user.name, at: stamp });
    const header = [
      "casa", "id_jogador", "nome", "celular", "email", "pais", "temperatura", "depositos", "total_depositado", "moeda",
      "total_moeda_base", "primeiro_deposito", "ultimo_deposito", "dias_sem_depositar", "minutos_ate_1o_deposito",
      "origem", "influenciador", "cadastro", "autoexcluido",
    ];
    const lines: string[] = [
      csv(`# Exportado por ${user.name} <${user.email}> em ${stamp} — dados confidenciais, uso interno`),
      header.join(","),
    ];
    for (const r of data) {
      const c = rowToCard(r);
      lines.push(
        [
          r.brand_name, c.externalId, c.name,
          r.phone_enc ? this.crypto.decrypt(r.phone_enc) : "",
          r.email_enc ? this.crypto.decrypt(r.email_enc) : "",
          r.country, c.temperature, c.depositCount, c.totalDeposited.amount, c.totalDeposited.currency, c.totalDepositedBase,
          c.firstDepositAt, c.lastDepositAt, c.daysSinceLastDeposit,
          c.timeToFirstDepositSec === null ? "" : Math.round(c.timeToFirstDepositSec / 60),
          c.source.type, c.source.influencerId, c.registeredAt, c.selfExcluded ? "sim" : "nao",
        ].map(csv).join(","),
      );
    }
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="jogadores-${stamp.slice(0, 10)}.csv"`);
    res.setHeader("Cache-Control", "no-store");
    res.send("﻿" + lines.join("\n"));
  }
}
