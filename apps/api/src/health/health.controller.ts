import { Controller, Get } from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import { sql } from "drizzle-orm";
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
  async health() {
    const db = await this.db.rawRows(sql`select 1 as ok`).then(() => true).catch(() => false);
    const redis = await this.queue.ping();
    return { ok: db && redis, db, redis, version: appVersion(), clock: clockInfo() };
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
