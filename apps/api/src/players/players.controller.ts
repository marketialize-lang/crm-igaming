import { Body, Controller, Get, Param, Patch, Post, Query, Req, Res } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { TEMPERATURES, type BoardResponse, type Paginated, type PlayerCard, type PlayerDetail, type SessionUser, type TimelineItem } from "@crm/shared";
import { PlayersService } from "./players.service.js";
import { ExportService } from "./export.service.js";
import { parseFilters } from "./filters.js";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";

const patchSchema = z.object({
  tags: z.array(z.string().min(1).max(64)).max(50).optional(),
  assigneeId: z.string().uuid().nullable().optional(),
});
/** kind "call" = ligacao registrada (contato valido para a atribuicao do 提成, Fase 4 §10). */
const noteSchema = z.object({ text: z.string().min(1).max(5000), kind: z.enum(["note", "care", "call"]).optional() });
const moveSchema = z.object({ temperature: z.enum(TEMPERATURES), lock: z.boolean() });

@Controller()
export class PlayersController {
  constructor(private readonly players: PlayersService, private readonly exporter: ExportService) {}

  @Get("board")
  @RequirePermission("players.read")
  board(@CurrentUser() user: SessionUser, @Query() q: Record<string, unknown>): Promise<BoardResponse> {
    return this.players.board(user, parseFilters(q), q.perColumn ? Number(q.perColumn) : 50);
  }

  @Get("board/column/:temperature")
  @RequirePermission("players.read")
  column(@CurrentUser() user: SessionUser, @Param("temperature") t: string, @Query() q: Record<string, unknown>): Promise<Paginated<PlayerCard>> {
    return this.players.column(user, t, parseFilters(q), q.cursor as string | undefined, q.limit ? Number(q.limit) : 50);
  }

  @Get("players")
  @RequirePermission("players.read")
  list(@CurrentUser() user: SessionUser, @Query() q: Record<string, unknown>): Promise<Paginated<PlayerCard>> {
    return this.players.list(user, parseFilters(q), q.cursor as string | undefined, q.limit ? Number(q.limit) : 50);
  }

  @Get("players/:id")
  @RequirePermission("players.read")
  detail(@CurrentUser() user: SessionUser, @Param("id") id: string): Promise<PlayerDetail> {
    return this.players.detail(user, id);
  }

  @Get("players/:id/phone")
  @RequirePermission("players.read_full_phone")
  phone(@Req() req: AuthedRequest, @Param("id") id: string): Promise<{ phone: string | null }> {
    return this.players.revealPhone(req.user, id, req.ip);
  }

  @Patch("players/:id")
  @RequirePermission("players.write")
  patch(@CurrentUser() user: SessionUser, @Param("id") id: string, @Body() body: unknown): Promise<PlayerCard> {
    return this.players.patch(user, id, parseBody(patchSchema, body));
  }

  @Post("players/:id/notes")
  @RequirePermission("players.write")
  note(@CurrentUser() user: SessionUser, @Param("id") id: string, @Body() body: unknown): Promise<TimelineItem> {
    const b = parseBody(noteSchema, body);
    return this.players.addNote(user, id, b.text, b.kind);
  }

  @Post("players/:id/move")
  @RequirePermission("players.write")
  move(@CurrentUser() user: SessionUser, @Param("id") id: string, @Body() body: unknown): Promise<PlayerCard> {
    const b = parseBody(moveSchema, body);
    return this.players.move(user, id, b.temperature, b.lock);
  }

  @Get("exports/players.csv")
  @RequirePermission("players.export")
  async export(@Req() req: AuthedRequest, @Query() q: Record<string, unknown>, @Res() res: Response): Promise<void> {
    await this.exporter.exportCsv(req.user, parseFilters(q), res, req.ip);
  }
}
