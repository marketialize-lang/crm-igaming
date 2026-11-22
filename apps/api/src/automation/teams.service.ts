import { Body, Controller, Get, HttpStatus, Injectable, Param, Patch, Post, Put, Req } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, arr, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { CurrentUser, RequirePermission, allowedBrand, type AuthedRequest } from "../auth/permissions.js";
import { ApiException, badRequest, forbidden, iso, notFound, parseBody } from "../common/http.js";
import { now as clockNow } from "../common/clock.js";

export const QUEUES = ["conversao", "manutencao"] as const;
export type QueueKind = (typeof QUEUES)[number];
export type AssignReason = "roleta" | "passagem_1o_deposito" | "transferencia" | "manual" | "regua";

const teamSchema = z.object({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(["conversao", "manutencao", "outro"]),
  brandIds: z.union([z.literal("all"), z.array(z.string().uuid()).min(1).max(500)]).default("all"),
  languages: z.array(z.string().min(2).max(10)).max(20).default([]),
  countries: z.array(z.string().length(2)).max(250).default([]),
  active: z.boolean().optional(),
});
const membersSchema = z.object({ userIds: z.array(z.string().uuid()).max(200) });
const transferSchema = z.object({
  fromUserId: z.string().uuid(),
  /** Destino: um atendente OU uma equipe (distribui pela roleta). */
  toUserId: z.string().uuid().optional(),
  teamId: z.string().uuid().optional(),
  brandId: z.string().uuid().optional(),
  playerIds: z.array(z.string().uuid()).max(10_000).optional(),
}).refine((b) => !!b.toUserId !== !!b.teamId, "informe toUserId ou teamId");

const teamView = (r: Row, members: Row[] = []) => ({
  id: r.id, name: r.name, kind: r.kind, brandIds: r.brand_ids === null ? "all" : r.brand_ids, languages: r.languages, countries: r.countries,
  active: r.active, createdAt: iso(r.created_at),
  members: members.filter((m) => m.team_id === r.id).map((m) => ({ userId: m.user_id, name: m.name, active: m.active, lastAssignedAt: iso(m.last_assigned_at) })),
});

/**
 * Equipes de conversao (cadastro -> 1o deposito) e manutencao (depositantes), com roleta entre atendentes
 * (quem recebeu ha mais tempo recebe o proximo), passagem automatica no 1o deposito e "transferir carteira".
 */
@Injectable()
export class TeamsService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  list(user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const t = await rows(tx, sql`select * from teams order by created_at`);
      const m = await rows(tx, sql`select tm.*, u.name from team_members tm join users u on u.id = tm.user_id order by u.name`);
      return t.map((x) => teamView(x, m));
    });
  }

  create(user: SessionUser, b: z.infer<typeof teamSchema>) {
    if (b.brandIds !== "all" && !b.brandIds.every((id) => allowedBrand(user, id))) throw forbidden("sem acesso a alguma das casas");
    if (b.brandIds === "all" && user.brandIds !== "all") throw forbidden("so quem ve todas as casas cria equipe para todas");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = await one(tx, sql`
        insert into teams (tenant_id, name, kind, brand_ids, languages, countries, active)
        values (${user.tenantId}, ${b.name}, ${b.kind}, ${b.brandIds === "all" ? null : arr(b.brandIds)}::uuid[], ${arr(b.languages)}::text[],
                ${arr(b.countries.map((c) => c.toUpperCase()))}::text[], ${b.active ?? true})
        returning *`);
      await this.audit.log(tx, user.tenantId, user, "team.create", { type: "team", id: r!.id }, { name: b.name, kind: b.kind });
      return teamView(r!);
    });
  }

  update(user: SessionUser, id: string, b: Partial<z.infer<typeof teamSchema>>) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("equipe");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await one(tx, sql`select * from teams where id = ${id}`);
      if (!cur) throw notFound("equipe");
      const brandIds = b.brandIds ?? (cur.brand_ids === null ? "all" : cur.brand_ids);
      if (brandIds !== "all" && !brandIds.every((x: string) => allowedBrand(user, x))) throw forbidden("sem acesso a alguma das casas");
      const r = await one(tx, sql`
        update teams set name = ${b.name ?? cur.name}, kind = ${b.kind ?? cur.kind},
               brand_ids = ${brandIds === "all" ? null : arr(brandIds)}::uuid[], languages = ${arr(b.languages ?? cur.languages)}::text[],
               countries = ${arr((b.countries ?? cur.countries).map((c: string) => c.toUpperCase()))}::text[], active = ${b.active ?? cur.active}
        where id = ${id} returning *`);
      await this.audit.log(tx, user.tenantId, user, "team.update", { type: "team", id }, { fields: Object.keys(b) });
      return teamView(r!);
    });
  }

  setMembers(user: SessionUser, id: string, userIds: string[]) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const t = await one(tx, sql`select * from teams where id = ${id}`);
      if (!t) throw notFound("equipe");
      const us = await rows(tx, sql`select id from users where id = any(${arr(userIds)}::uuid[]) and active`);
      if (us.length !== new Set(userIds).size) throw badRequest("usuario invalido ou inativo");
      await tx.execute(sql`delete from team_members where team_id = ${id} and not (user_id = any(${arr(userIds)}::uuid[]))`);
      for (const u of userIds) {
        await tx.execute(sql`insert into team_members (tenant_id, team_id, user_id, active) values (${user.tenantId}, ${id}, ${u}, true)
                             on conflict (team_id, user_id) do update set active = true`);
      }
      await this.audit.log(tx, user.tenantId, user, "team.members", { type: "team", id }, { count: userIds.length });
      const m = await rows(tx, sql`select tm.*, u.name from team_members tm join users u on u.id = tm.user_id where tm.team_id = ${id}`);
      return teamView(t, m);
    });
  }

  /** Proximo atendente da roleta numa equipe (ou nas equipes da fila que atendem o jogador). */
  async pickMember(tx: Tx, p: Row, opts: { queue?: QueueKind; teamId?: string }): Promise<{ userId: string; teamId: string } | null> {
    const lang = String(p.language ?? "").toLowerCase().slice(0, 2);
    const r = await one(tx, sql`
      select tm.user_id, tm.team_id from team_members tm
      join teams t on t.id = tm.team_id and t.active
      join users u on u.id = tm.user_id and u.active and (u.brand_ids is null or ${p.brand_id}::uuid = any(u.brand_ids))
      where tm.active
        and ${opts.teamId ? sql`t.id = ${opts.teamId}` : sql`t.kind = ${opts.queue ?? "conversao"}`}
        and (t.brand_ids is null or ${p.brand_id}::uuid = any(t.brand_ids))
        and (cardinality(t.languages) = 0 or exists (select 1 from unnest(t.languages) l where lower(left(l, 2)) = ${lang}))
        and (cardinality(t.countries) = 0 or ${p.country ?? ""} = any(t.countries))
      order by tm.last_assigned_at asc nulls first, tm.user_id
      limit 1 for update of tm skip locked`);
    return r ? { userId: r.user_id, teamId: r.team_id } : null;
  }

  async assign(tx: Tx, tenantId: string, p: Row, to: { userId: string; teamId: string | null; queue: string | null }, reason: AssignReason, byUser: string | null = null) {
    const at = clockNow();
    await tx.execute(sql`update players set assignee_id = ${to.userId}, team_id = ${to.teamId}, queue = coalesce(${to.queue}, queue), updated_at = now() where id = ${p.id}`);
    await tx.execute(sql`
      insert into player_assignments (tenant_id, brand_id, player_id, from_user, to_user, team_id, queue, reason, by_user, at)
      values (${tenantId}, ${p.brand_id}, ${p.id}, ${p.assignee_id ?? null}, ${to.userId}, ${to.teamId}, ${to.queue}, ${reason}, ${byUser}, ${at})`);
    if (to.teamId) await tx.execute(sql`update team_members set last_assigned_at = ${at} where team_id = ${to.teamId} and user_id = ${to.userId}`);
  }

  /** Roleta: entrega o jogador ao proximo atendente da fila. Devolve o atendente ou null (nenhuma equipe atende). */
  async roulette(tx: Tx, tenantId: string, playerId: string, queue: QueueKind, reason: AssignReason = "roleta"): Promise<string | null> {
    const p = await one(tx, sql`select * from players where id = ${playerId}`);
    if (!p) return null;
    const m = await this.pickMember(tx, p, { queue });
    if (!m) return null;
    await this.assign(tx, tenantId, p, { userId: m.userId, teamId: m.teamId, queue }, reason);
    return m.userId;
  }

  /**
   * Distribuicao automatica apos o processamento (settings.teams.autoAssign, padrao ligado):
   * cadastro sem dono -> roleta da conversao; 1o deposito -> passa para a manutencao.
   */
  async autoAssign(tenantId: string, playerId: string, o: { created: boolean; firstDeposit: boolean }) {
    if (!o.created && !o.firstDeposit) return;
    await this.db.withTenant(tenantId, async (tx) => {
      const p = await one(tx, sql`select p.*, b.settings from players p join brands b on b.id = p.brand_id where p.id = ${playerId}`);
      if (!p || p.settings?.teams?.autoAssign === false) return;
      const has = await one(tx, sql`select 1 from teams where active limit 1`);
      if (!has) return;
      if (o.firstDeposit && p.queue !== "manutencao") await this.roulette(tx, tenantId, playerId, "manutencao", "passagem_1o_deposito");
      else if (o.created && !p.assignee_id) await this.roulette(tx, tenantId, playerId, "conversao", "roleta");
    });
  }

  /** "Transferir carteira": jogadores de um atendente para outro, ou redistribuidos pela roleta de uma equipe. */
  async transfer(user: SessionUser, b: z.infer<typeof transferSchema>, ip?: string): Promise<{ moved: number }> {
    if (b.brandId && !allowedBrand(user, b.brandId)) throw forbidden("sem acesso a esta casa");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const conds = [sql`assignee_id = ${b.fromUserId}`];
      if (b.brandId) conds.push(sql`brand_id = ${b.brandId}`);
      else if (user.brandIds !== "all") conds.push(sql`brand_id = any(${arr(user.brandIds)}::uuid[])`);
      if (b.playerIds?.length) conds.push(sql`id = any(${arr(b.playerIds)}::uuid[])`);
      const list = await rows(tx, sql`select * from players where ${sql.join(conds, sql` and `)} order by id limit 50000`);
      let target: Row | undefined;
      if (b.toUserId) {
        target = await one(tx, sql`select id, brand_ids from users where id = ${b.toUserId} and active`);
        if (!target) throw badRequest("atendente de destino invalido");
      } else {
        const t = await one(tx, sql`select id from teams where id = ${b.teamId!} and active`);
        if (!t) throw badRequest("equipe invalida");
      }
      let moved = 0;
      for (const p of list) {
        if (b.toUserId) {
          if (target!.brand_ids !== null && !(target!.brand_ids as string[]).includes(p.brand_id)) continue;
          await this.assign(tx, user.tenantId, p, { userId: b.toUserId, teamId: null, queue: null }, "transferencia", user.id);
        } else {
          const m = await this.pickMember(tx, p, { teamId: b.teamId });
          if (!m || m.userId === b.fromUserId) continue;
          await this.assign(tx, user.tenantId, p, { userId: m.userId, teamId: m.teamId, queue: null }, "transferencia", user.id);
        }
        moved++;
      }
      await this.audit.log(tx, user.tenantId, user, "players.transfer", { type: "user", id: b.fromUserId }, { to: b.toUserId ?? null, teamId: b.teamId ?? null, moved }, ip);
      if (!list.length) throw new ApiException(HttpStatus.NOT_FOUND, "nothing_to_transfer", "nenhum jogador na carteira de origem");
      return { moved };
    });
  }
}

@Controller()
export class TeamsController {
  constructor(private readonly teams: TeamsService) {}

  @Get("teams")
  @RequirePermission("players.read")
  list(@CurrentUser() u: SessionUser) {
    return this.teams.list(u);
  }

  @Post("teams")
  @RequirePermission("users.manage")
  create(@CurrentUser() u: SessionUser, @Body() body: unknown) {
    return this.teams.create(u, parseBody(teamSchema, body));
  }

  @Patch("teams/:id")
  @RequirePermission("users.manage")
  update(@CurrentUser() u: SessionUser, @Param("id") id: string, @Body() body: unknown) {
    return this.teams.update(u, id, parseBody(teamSchema.partial(), body));
  }

  @Put("teams/:id/members")
  @RequirePermission("users.manage")
  members(@CurrentUser() u: SessionUser, @Param("id") id: string, @Body() body: unknown) {
    return this.teams.setMembers(u, id, parseBody(membersSchema, body).userIds);
  }

  @Post("players/transfer")
  @RequirePermission("users.manage")
  transfer(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.teams.transfer(req.user, parseBody(transferSchema, body), req.ip);
  }
}
