import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from "@nestjs/common";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { NextBestActionService } from "./next-best-action.service.js";

const decisionSchema = z.object({ decision: z.enum(["approved", "rejected"]) });

@Controller()
export class NextBestActionController {
  constructor(private readonly actions: NextBestActionService) {}

  @Get("players/:id/next-best-action")
  @RequirePermission("players.read")
  get(@CurrentUser() user: SessionUser, @Param("id") id: string) { return this.actions.get(user, id); }

  @Get("next-best-actions")
  @RequirePermission("queue.read")
  queue(@CurrentUser() user: SessionUser, @Query() q: Record<string, unknown>) {
    const playerIds = typeof q.playerIds === "string" && q.playerIds ? q.playerIds.split(",").filter(Boolean) : undefined;
    return this.actions.queue(user, typeof q.brandId === "string" ? q.brandId : undefined, Number(q.limit ?? 100), playerIds);
  }

  @Post("players/:id/next-best-action/approval")
  @RequirePermission("players.write")
  @HttpCode(202)
  submit(@Req() req: AuthedRequest, @Param("id") id: string) { return this.actions.requestApproval(req.user, id, req.ip); }

  @Get("next-best-action-approvals")
  @RequirePermission("queue.read")
  approvals(@CurrentUser() user: SessionUser, @Query("status") status?: string) { return this.actions.approvals(user, status); }

  @Patch("next-best-action-approvals/:id")
  @RequirePermission("players.write")
  decide(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.actions.decide(req.user, id, parseBody(decisionSchema, body).decision, req.ip);
  }
}
