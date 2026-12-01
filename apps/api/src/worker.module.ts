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
import { WaBusService } from "./whatsapp/wa-bus.service.js";
import { WaEventsService } from "./whatsapp/wa-events.service.js";
import { WaService } from "./whatsapp/wa.service.js";
import { CostService } from "./whatsapp/cost.service.js";
import { WalletService } from "./whatsapp/wallet.service.js";
import { FreeWindowsService } from "./whatsapp/free-windows.service.js";
import { BmService } from "./whatsapp/bm.service.js";
import { BmCampaignsService } from "./automation/bm-campaigns.service.js";
import { JourneysService } from "./automation/journeys.service.js";
import { TeamsService } from "./automation/teams.service.js";
import { CampaignsService } from "./automation/campaigns.service.js";
import { CommissionService } from "./influencers/commission.service.js";
import { CapiBusService } from "./meta/capi-bus.service.js";
import { PixelService } from "./meta/pixel.service.js";
import { MoneyService } from "./money/money.service.js";
import { ProfitService } from "./profit/profit.service.js";
import { ProfitReportsService } from "./profit/profit-reports.service.js";
import { LiquidityService } from "./liquidity/liquidity.service.js";
import { UpliftService } from "./uplift/uplift.service.js";
import { OutboundActionsService } from "./uplift/actions.service.js";
import { CostsService } from "./profit/costs.service.js";
import { DailyQueueService } from "./money/daily-queue.service.js";
import { TeamCommissionService } from "./money/team-commission.service.js";
import { ReportsService } from "./money/reports.service.js";
import { ChannelsService } from "./channels/channels.service.js";
import { SmsService } from "./channels/sms/sms.service.js";
import { MoneyQueueService } from "./money-queue/money-queue.service.js";
import { PocketService } from "./pocket/pocket.service.js";
import { FinanceService } from "./finance/finance.service.js";
import { FinanceAutoService } from "./finance/finance-auto.service.js";
import { MailService } from "./common/mail.service.js";

/** Modulo do processo worker: so filas e agendador (sem HTTP nem WebSocket). */
@Module({
  providers: [DbService, CryptoService, AuditService, MailService, BrandsService, StatsService, ProcessorService, QueueService, RealtimeService, PlayersService, SecurityService, LinksService, OutboundService, LicenseService, WaBusService, WaEventsService, WaService, BmService, BmCampaignsService, CostService, WalletService, FreeWindowsService, JourneysService, TeamsService, CampaignsService, CommissionService, CapiBusService, PixelService, MoneyService, ProfitService, ProfitReportsService, LiquidityService, UpliftService, OutboundActionsService, CostsService, DailyQueueService, TeamCommissionService, ReportsService, ChannelsService, SmsService, FinanceService, FinanceAutoService, MoneyQueueService, PocketService],

import { FinanceReconService } from "./finance/finance-recon.service.js";

  providers: [DbService, CryptoService, AuditService, BrandsService, StatsService, ProcessorService, QueueService, RealtimeService, PlayersService, SecurityService, LinksService, OutboundService, LicenseService, WaBusService, WaEventsService, WaService, BmService, BmCampaignsService, CostService, WalletService, FreeWindowsService, JourneysService, TeamsService, CampaignsService, CommissionService, CapiBusService, PixelService, MoneyService, ProfitService, LiquidityService, UpliftService, OutboundActionsService, CostsService, DailyQueueService, TeamCommissionService, ReportsService, ChannelsService, SmsService, FinanceService, FinanceAutoService, FinanceReconService, MoneyQueueService, PocketService],

})
export class WorkerModule {}
