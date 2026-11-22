import { Controller, Get, Param, Req, Res } from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { LinksService } from "./links.service.js";
import { Public } from "../auth/permissions.js";

/**
 * Redirecionamento do link curto: GET /r/:code (fora do prefixo /api/v1).
 * O proxy/painel precisa encaminhar /r/* para a API.
 */
@Controller("r")
export class RedirectController {
  constructor(private readonly links: LinksService) {}

  @Public()
  @SkipThrottle()
  @Get(":code")
  async go(@Param("code") code: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    const cf = req.headers["cf-ipcountry"];
    const target = await this.links.click(code, req.ip, req.headers["user-agent"], typeof cf === "string" ? cf.toUpperCase() : undefined);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (!target) {
      res.status(404).type("text/plain").send("link nao encontrado");
      return;
    }
    res.redirect(302, target);
  }
}
