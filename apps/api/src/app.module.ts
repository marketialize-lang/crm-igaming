import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { DbService } from "./db/db.service.js";
import { CryptoService } from "./common/crypto.service.js";
import { AllExceptionsFilter } from "./common/exception.filter.js";
import { AuditService } from "./audit/audit.service.js";
import { AuthService } from "./auth/auth.service.js";
import { AuthGuard } from "./auth/auth.guard.js";
import { AuthController } from "./auth/auth.controller.js";
import { BrandsService } from "./brands/brands.service.js";
import { BrandsController } from "./brands/brands.controller.js";
import { IntegrationsService } from "./integrations/integrations.service.js";
import { IntegrationsController } from "./integrations/integrations.controller.js";
import { SpreadsheetsController } from "./integrations/spreadsheets.controller.js";
import { IntegrationTemplatesController } from "./integrations/integration-templates.controller.js";
import { IntegrationTemplatesService } from "./integrations/integration-templates.service.js";
import { SpreadsheetsService } from "./integrations/spreadsheets.service.js";
import { ExternalEventKeysService } from "./integrations/external-event-keys.service.js";
import { PostbackController } from "./integrations/postback.controller.js";
import { PostbackService } from "./integrations/postback.service.js";
import { DatabaseIntegrationsController } from "./integrations/database-integrations.controller.js";
import { DatabaseIntegrationsService } from "./integrations/database-integrations.service.js";
import { PixelConnectController, PublicPixelController } from "./integrations/pixel-connect.controller.js";
import { PixelConnectService } from "./integrations/pixel-connect.service.js";
import { IngestService } from "./ingest/ingest.service.js";
import { IngestController } from "./ingest/ingest.controller.js";
import { StatsService } from "./engine/stats.service.js";
import { ProcessorService } from "./engine/processor.service.js";
import { QueueService } from "./queue/queue.service.js";
import { RealtimeService } from "./realtime/realtime.service.js";
import { RealtimeGateway } from "./realtime/realtime.gateway.js";
import { PlayersService } from "./players/players.service.js";
import { ExportService } from "./players/export.service.js";
import { PlayersController } from "./players/players.controller.js";
import { DashboardService } from "./dashboard/dashboard.service.js";
import { DashboardController } from "./dashboard/dashboard.controller.js";
import { UsersController, UsersService } from "./users/users.controller.js";
import { FxController } from "./fx/fx.controller.js";
import { ClockController, HealthController } from "./health/health.controller.js";
import { SecurityService } from "./security/security.service.js";
import { LinksService } from "./links/links.service.js";
import { RedirectController } from "./links/redirect.controller.js";
import { OutboundService } from "./automation/outbound.service.js";
import { LicenseService } from "./license/license.service.js";
import { PlanGuard } from "./license/plan.guard.js";
import { SignupService } from "./license/signup.service.js";
import { InternalTrialController, LicenseController, SignupController, TrialController, VendorTrialsController } from "./license/license.controller.js";
import { TrialService } from "./license/trial.service.js";
import { MailService } from "./common/mail.service.js";
import { BonusController, BonusService } from "./automation/bonus.service.js";
import { WaBusService } from "./whatsapp/wa-bus.service.js";
import { WaEventsService } from "./whatsapp/wa-events.service.js";
import { WaService } from "./whatsapp/wa.service.js";
import { WaController } from "./whatsapp/wa.controller.js";
import { BmController } from "./whatsapp/bm.controller.js";
import { CostService } from "./whatsapp/cost.service.js";
import { WalletService } from "./whatsapp/wallet.service.js";
import { FreeWindowsService } from "./whatsapp/free-windows.service.js";
import { CostController } from "./whatsapp/cost.controller.js";
import { BmService } from "./whatsapp/bm.service.js";
import { BmCampaignsService } from "./automation/bm-campaigns.service.js";
import { JourneysController, JourneysService } from "./automation/journeys.service.js";
import { TeamsController, TeamsService } from "./automation/teams.service.js";
import { CampaignsController, CampaignsService } from "./automation/campaigns.service.js";
import { TenantSettingsController } from "./security/tenant-settings.controller.js";
import { InfluencersService } from "./influencers/influencers.service.js";
import { StatementLinkService } from "./influencers/statement-link.service.js";
import { CommissionService } from "./influencers/commission.service.js";
import { InfluencersController } from "./influencers/influencers.controller.js";
import { CapiBusService } from "./meta/capi-bus.service.js";
import { PixelService } from "./meta/pixel.service.js";
import { PixelController } from "./meta/pixel.controller.js";
import { MoneyService } from "./money/money.service.js";
import { ProfitService } from "./profit/profit.service.js";
import { ProfitReportsService } from "./profit/profit-reports.service.js";
import { CostsService } from "./profit/costs.service.js";
import { DailyQueueService } from "./money/daily-queue.service.js";
import { TeamCommissionService } from "./money/team-commission.service.js";
import { ReportsService } from "./money/reports.service.js";
import { MoneyController } from "./money/money.controller.js";
import { HrController } from "./hr/hr.controller.js";
import { FinanceController, FinanceProviderWebhookController } from "./finance/finance.controller.js";
import { FinanceService } from "./finance/finance.service.js";
import { FinanceReportsService } from "./finance/finance-reports.service.js";
import { FinanceAutoService } from "./finance/finance-auto.service.js";
import { FinanceReconService } from "./finance/finance-recon.service.js";
import { HrService } from "./hr/hr.service.js";
import { HrPayrollService } from "./hr/hr-payroll.service.js";
import { ProfitController } from "./profit/profit.controller.js";
import { LiquidityController } from "./liquidity/liquidity.controller.js";
import { LiquidityService } from "./liquidity/liquidity.service.js";
import { GamesController } from "./games/games.controller.js";
import { GamesService } from "./games/games.service.js";
import { UpliftController } from "./uplift/uplift.controller.js";
import { AutomationCopyService } from "./uplift/copy.service.js";
import { UpliftService } from "./uplift/uplift.service.js";
import { FreeRoundsService } from "./uplift/free-rounds.service.js";
import { OutboundActionsService } from "./uplift/actions.service.js";
import { ForecastController, ForecastService } from "./forecast/forecast.service.js";
import { MoneyQueueController, MoneyQueueService } from "./money-queue/money-queue.service.js";
import { PaymentExceptionsController, PaymentExceptionsService } from "./money-queue/payment-exceptions.service.js";
import { VipServiceQueueController, VipServiceQueueService } from "./money-queue/vip-service-queue.service.js";
import { FreeMissionsController, FreeMissionsService } from "./missions/free-missions.service.js";
import { GamificationController, GamificationService } from "./missions/gamification.service.js";
import { ChannelsService } from "./channels/channels.service.js";
import { ChannelsController } from "./channels/channels.controller.js";
import { SiteController } from "./channels/site.controller.js";
import { OnboardingController } from "./onboarding/onboarding.controller.js";
import { TrackController } from "./channels/track.controller.js";
import { SmsService } from "./channels/sms/sms.service.js";
import { SmsController } from "./channels/sms/sms.controller.js";
import { AiService } from "./ai/ai.service.js";
import { AiToolsService } from "./ai/ai-tools.js";
import { AiMediaPublicController, AiWorkflowsController } from "./ai/ai-workflows.controller.js";
import { AiWorkflowsService } from "./ai/ai-workflows.js";
import { AiMediaService } from "./ai/ai-media.js";
import { AiAnalysesController } from "./ai/ai-analyses.controller.js";
import { AiAnalysesService } from "./ai/ai-analyses.js";
import { AiAgentsController } from "./ai/ai-agents.controller.js";
import { AiSupervisorController, AiSupervisorService } from "./ai/ai-supervisor.js";
import { AiAgentsService } from "./ai/ai-agents.js";
import { AiController } from "./ai/ai.controller.js";
import { SupportController, SupportService } from "./support/support.service.js";
import { PocketController } from "./pocket/pocket.controller.js";
import { PocketService } from "./pocket/pocket.service.js";
import { NextBestActionController } from "./next-best-action/next-best-action.controller.js";
import { NextBestActionService } from "./next-best-action/next-best-action.service.js";
import { HouseSetupController } from "./house-setup/house-setup.controller.js";
import { HouseSetupService } from "./house-setup/house-setup.service.js";

@Module({
  imports: [ThrottlerModule.forRoot([{ name: "default", ttl: 60_000, limit: Number(process.env.API_RATE_PER_MINUTE ?? 1200) }])],
  controllers: [
    OnboardingController,
    ChannelsController,
    SmsController,
    AiController,
    AiAgentsController,
    AiSupervisorController,
    AiAnalysesController,
    AiWorkflowsController,
    AiMediaPublicController,
    PocketController,
    SupportController,
    SiteController,
    TrackController,
    AuthController,
    BrandsController,
    CostController,
    IntegrationsController,
    SpreadsheetsController,
    PostbackController,
    DatabaseIntegrationsController,
    IntegrationTemplatesController,
    PixelConnectController,
    PublicPixelController,
    IngestController,
    PlayersController,
    DashboardController,
    UsersController,
    FxController,
    HealthController,
    ClockController,
    RedirectController,
    LicenseController,
    SignupController,
    TrialController,
    InternalTrialController,
    VendorTrialsController,
    BonusController,
    WaController,
    BmController,
    JourneysController,
    TeamsController,
    CampaignsController,
    TenantSettingsController,
    InfluencersController,
    PixelController,
    MoneyController,
    HrController,
    FinanceController,
    FinanceProviderWebhookController,
    ProfitController,
    LiquidityController,
    UpliftController,
    ForecastController,
    MoneyQueueController,
    PaymentExceptionsController,
    VipServiceQueueController,
    FreeMissionsController,
    GamificationController,
    GamesController,
    NextBestActionController,
    HouseSetupController,
  ],
  providers: [
    AiSupervisorService,
    DbService,
    CryptoService,
    AuditService,
    AuthService,
    BrandsService,
    IntegrationsService,
    SpreadsheetsService,
    IntegrationTemplatesService,
    ExternalEventKeysService,
    PostbackService,
    DatabaseIntegrationsService,
    PixelConnectService,
    IngestService,
    StatsService,
    ProcessorService,
    QueueService,
    RealtimeService,
    RealtimeGateway,
    PlayersService,
    ExportService,
    DashboardService,
    UsersService,
    SecurityService,
    LinksService,
    OutboundService,
    LicenseService,
    SignupService,
    TrialService,
    MailService,
    BonusService,
    WaBusService,
    WaEventsService,
    WaService,
    BmService,
    BmCampaignsService,
    CostService,
    WalletService,
    FreeWindowsService,
    JourneysService,
    TeamsService,
    CampaignsService,
    InfluencersService,
    CommissionService,
    StatementLinkService,
    CapiBusService,
    PixelService,
    MoneyService,
    ProfitService,
    ProfitReportsService,
    LiquidityService,
    UpliftService,
    ForecastService,
    MoneyQueueService,
    PaymentExceptionsService,
    VipServiceQueueService,
    FreeMissionsService,
    GamificationService,
    AutomationCopyService,
    GamesService,
    FreeRoundsService,
    OutboundActionsService,
    CostsService,
    DailyQueueService,
    TeamCommissionService,
    ReportsService,
    HrService,
    HrPayrollService,
    FinanceService,
    FinanceReportsService,
    FinanceAutoService,
    FinanceReconService,
    ChannelsService,
    SmsService,
    AiService,
    AiAgentsService,
    AiAnalysesService,
    AiWorkflowsService,
    AiMediaService,
    AiToolsService,
    PocketService,
    NextBestActionService,
    HouseSetupService,
    SupportService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PlanGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
