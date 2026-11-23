import { Controller, Get, HttpCode, Param, Post, Res } from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import type { Response } from "express";
import { Public } from "../auth/permissions.js";
import { ChannelsService } from "./channels.service.js";
import { UNSUB_PAGE, escapeHtml, footerLocale } from "./mail-render.js";

const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

const page = (locale: string, kind: "ask" | "done", token = "") => {
  const t = UNSUB_PAGE[footerLocale(locale)]!;
  const body = kind === "ask"
    ? `<p>${escapeHtml(t.ask)}</p><form method="post" action="/e/u/${escapeHtml(token)}"><button type="submit">${escapeHtml(t.button)}</button></form>`
    : `<p>${escapeHtml(t.done)}</p>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(t.title)}</title></head>` +
    `<body style="font-family:sans-serif;max-width:420px;margin:48px auto;padding:0 16px"><h1 style="font-size:20px">${escapeHtml(t.title)}</h1>${body}</body></html>`;
};

/**
 * Links publicos dos e-mails (fora do prefixo /api/v1, como /r/:code; o proxy precisa encaminhar /e/*):
 *  GET  /e/o/:token  pixel de abertura (GIF 1x1)
 *  GET  /e/u/:token  pagina de confirmacao do descadastro (GET nunca descadastra: scanners de e-mail abrem links)
 *  POST /e/u/:token  descadastro (botao da pagina e "one-click" do cabecalho List-Unsubscribe-Post, RFC 8058)
 */
@Controller("e")
export class TrackController {
  constructor(private readonly ch: ChannelsService) {}

  @Public()
  @SkipThrottle()
  @Get("o/:token")
  async open(@Param("token") token: string, @Res() res: Response): Promise<void> {
    await this.ch.emailOpened(token).catch(() => undefined);
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.type("image/gif").send(GIF);
  }

  @Public()
  @Get("u/:token")
  async unsubscribePage(@Param("token") token: string, @Res() res: Response): Promise<void> {
    const i = await this.ch.unsubscribeInfo(token);
    if (!i) {
      res.status(404).type("text/plain").send("link invalido");
      return;
    }
    res.type("html").send(page(i.locale, "ask", token));
  }

  @Public()
  @Post("u/:token")
  @HttpCode(200)
  async unsubscribe(@Param("token") token: string, @Res() res: Response): Promise<void> {
    const i = await this.ch.unsubscribeInfo(token);
    if (!i || !(await this.ch.unsubscribeEmail(token))) {
      res.status(404).type("text/plain").send("link invalido");
      return;
    }
    res.type("html").send(page(i.locale, "done"));
  }
}
