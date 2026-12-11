import { Controller, Get, Res } from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import { sql } from "drizzle-orm";
import type { Response } from "express";
import { DbService } from "../db/db.service.js";
import { QueueService } from "../queue/queue.service.js";
import { Public } from "../auth/permissions.js";
import { appVersion } from "../common/version.js";
import { clockInfo } from "../common/clock.js";

@Controller("health")
export class HealthController {
  constructor(private readonly db: DbService, private readonly queue: QueueService) {}

  @Public()
  @SkipThrottle()
  @Get()
  async health(@Res({ passthrough: true }) response: Response) {
    const db = await this.db.rawRows(sql`select 1 as ok`).then(() => true).catch(() => false);
    const redis = await this.queue.ping().catch(() => false);
    const ok = db && redis;
    response.status(ok ? 200 : 503);
    return { ok, db, redis, version: appVersion(), clock: clockInfo() };
  }
}

/** Relogio do motor: o simulador usa para gerar eventos no mesmo "agora" (importante no modo demonstracao). */
@Controller("clock")
export class ClockController {
  @Public()
  @SkipThrottle()
  @Get()
  clock() {
    return clockInfo();
  }
}
