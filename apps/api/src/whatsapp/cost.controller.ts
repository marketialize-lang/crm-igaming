import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req } from "@nestjs/common";
import type { SessionUser } from "@crm/shared";
import { sql } from "drizzle-orm";
import { CurrentUser, RequirePermission, allowedBrand, type AuthedRequest } from "../auth/permissions.js";
import { notFound, parseBody } from "../common/http.js";
import { DbService, one } from "../db/db.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { now as clockNow } from "../common/clock.js";
import { CostService, costSettingsOf } from "./cost.service.js";
import { WalletService, walletConfigSchema, walletTopupSchema } from "./wallet.service.js";
import { FreeWindowsService, botSchema, botSettingsOf, freeOnlySchema } from "./free-windows.service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Janelas gratis, modo "somente janelas gratis", robo de primeira resposta e carteira de creditos (modo revenda). */
@Controller()
export class CostController {
  constructor(
    private readonly db: DbService, private readonly brands: BrandsService, private readonly costs: CostService,
    private readonly wallet: WalletService, private readonly windows: FreeWindowsService,
  ) {}

  /** Janelas de atendimento (24h) e free entry point (72h) do jogador + origem do anuncio (ctwa_clid, anuncio). */
  @Get("players/:playerId/wa/windows")
  @RequirePermission("players.read")
  async playerWindows(@CurrentUser() u: SessionUser, @Param("playerId") playerId: string) {
    if (!UUID.test(playerId)) throw notFound("jogador");
    return this.db.withTenant(u.tenantId, async (tx) => {
      const p = await one(tx, sql`select brand_id from players where id = ${playerId}`);
      if (!p || !allowedBrand(u, p.brand_id)) throw notFound("jogador");
      return this.costs.windowsOfPlayer(tx, p.brand_id, playerId, clockNow());
    });
  }

  /** Modo "somente janelas gratis" + robo: configuracao atual da casa. */
  @Get("brands/:brandId/wa/free-windows")
  @RequirePermission("dashboard.read")
  settings(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) {
    return this.db.withTenant(u.tenantId, async (tx) => {
      const b = await this.brands.getBrand(tx, brandId, u);
      return { freeOnly: costSettingsOf(b.settings).freeOnly, bot: botSettingsOf(b.settings) };
    });
  }

  @Put("brands/:brandId/wa/free-only")
  @RequirePermission("settings.manage")
  async setFreeOnly(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    await this.db.withTenant(req.user.tenantId, (tx) => this.brands.getBrand(tx, brandId, req.user));
    return this.windows.setFreeOnly(req.user, brandId, parseBody(freeOnlySchema, body), req.ip);
  }

  @Put("brands/:brandId/wa/bot")
  @RequirePermission("settings.manage")
  async setBot(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    await this.db.withTenant(req.user.tenantId, (tx) => this.brands.getBrand(tx, brandId, req.user));
    return this.windows.setBot(req.user, brandId, parseBody(botSchema, body), req.ip);
  }

  /** Quantas mensagens sairam gratis, quantas aguardam janela, quantas venceram e franquia usada por numero. */
  @Get("brands/:brandId/wa/free-windows/report")
  @RequirePermission("dashboard.read")
  async report(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string, @Query("days") days?: string) {
    await this.db.withTenant(u.tenantId, (tx) => this.brands.getBrand(tx, brandId, u));
    return this.windows.report(u, brandId, Number(days) || 30);
  }

  // ------------------------------------------------------------------ carteira (modo revenda)
  @Get("wa/wallet")
  @RequirePermission("dashboard.read")
  myWallet(@CurrentUser() u: SessionUser) {
    return this.wallet.state(u.tenantId);
  }

  @Get("wa/wallet/ledger")
  @RequirePermission("dashboard.read")
  myLedger(@CurrentUser() u: SessionUser, @Query("limit") limit?: string, @Query("before") before?: string) {
    return this.wallet.ledger(u.tenantId, Number(limit) || 100, before);
  }

  /** Recarga manual: so o vendedor/dono da instancia. */
  @Post("wa/wallet/topup")
  @HttpCode(200)
  topup(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.wallet.topup(req.user, req.user.tenantId, parseBody(walletTopupSchema, body), req.ip);
  }

  @Put("wa/wallet/config")
  configure(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.wallet.configure(req.user, req.user.tenantId, parseBody(walletConfigSchema, body), req.ip);
  }

  // Vendedor da instancia (WALLET_VENDOR_TENANT_ID): opera a carteira de qualquer tenant.
  @Get("vendor/wallets/:tenantId")
  async vendorGet(@CurrentUser() u: SessionUser, @Param("tenantId") tenantId: string) {
    this.wallet.assertAdmin(u);
    if (!UUID.test(tenantId)) throw notFound("tenant");
    return { ...(await this.wallet.state(tenantId)), ledger: await this.wallet.ledger(tenantId, 50) };
  }

  @Post("vendor/wallets/:tenantId/topup")
  @HttpCode(200)
  vendorTopup(@Req() req: AuthedRequest, @Param("tenantId") tenantId: string, @Body() body: unknown) {
    this.wallet.assertAdmin(req.user);
    if (!UUID.test(tenantId)) throw notFound("tenant");
    return this.wallet.topup(req.user, tenantId, parseBody(walletTopupSchema, body), req.ip);
  }

  @Put("vendor/wallets/:tenantId/config")
  vendorConfig(@Req() req: AuthedRequest, @Param("tenantId") tenantId: string, @Body() body: unknown) {
    this.wallet.assertAdmin(req.user);
    if (!UUID.test(tenantId)) throw notFound("tenant");
    return this.wallet.configure(req.user, tenantId, parseBody(walletConfigSchema, body), req.ip);
  }
}
