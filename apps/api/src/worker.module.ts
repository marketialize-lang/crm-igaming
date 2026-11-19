import { Module } from "@nestjs/common";
import { DbService } from "./db/db.service.js";
import { CryptoService } from "./common/crypto.service.js";
import { AuditService } from "./audit/audit.service.js";
import { BrandsService } from "./brands/brands.service.js";
import { StatsService } from "./engine/stats.service.js";
import { ProcessorService } from "./engine/processor.service.js";
import { QueueService } from "./queue/queue.service.js";
import { RealtimeService } from "./realtime/realtime.service.js";
import { PlayersService } from "./players/players.service.js";
import { SecurityService } from "./security/security.service.js";
import { LinksService } from "./links/links.service.js";
import { OutboundService } from "./automation/outbound.service.js";
import { LicenseService } from "./license/license.service.js";

/** Modulo do processo worker: so filas e agendador (sem HTTP nem WebSocket). */
@Module({
  providers: [DbService, CryptoService, AuditService, BrandsService, StatsService, ProcessorService, QueueService, RealtimeService, PlayersService, SecurityService, LinksService, OutboundService, LicenseService],
})
export class WorkerModule {}
