/**
 * Transportes de rede do CHEFE NO BOLSO (Telegram, WhatsApp Cloud API da BM do dono, TTS, ffmpeg).
 * `pocketTransport` e trocavel nos testes: nenhum teste chama Telegram/WhatsApp reais.
 */
import { spawn } from "node:child_process";
import { isIP } from "node:net";
import { assertBaseUrl } from "../ai/ai-http.js";
import { resolveSafeIp } from "../common/net-guard.js";

export class PocketHttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const TG_BASE = () => (process.env.POCKET_TELEGRAM_BASE ?? "https://api.telegram.org").replace(/\/+$/, "");
const GRAPH_BASE = () => (process.env.POCKET_GRAPH_BASE ?? "https://graph.facebook.com/v21.0").replace(/\/+$/, "");

async function http(url: string, init: RequestInit, timeoutMs = 20_000): Promise<{ status: number; json: any; buf: Buffer; type: string }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal, redirect: "error" });
    const buf = Buffer.from(await r.arrayBuffer());
    let json: any = null;
    if ((r.headers.get("content-type") ?? "").includes("json")) { try { json = JSON.parse(buf.toString("utf8")); } catch { /* */ } }
    return { status: r.status, json, buf, type: r.headers.get("content-type") ?? "" };
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new PocketHttpError(504, "tempo esgotado");
    throw new PocketHttpError(502, `falha de rede: ${(e as Error).message}`.slice(0, 200));
  } finally { clearTimeout(timer); }
}
const jsonPost = (url: string, headers: Record<string, string>, body: unknown) => http(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

/** URL do servico de voz: loopback liberado (Kokoro local); o resto segue a regra de URL publica (https, sem rede interna). */
export function assertTtsUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new PocketHttpError(400, "URL do servico de voz invalida"); }
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const loop = host === "localhost" || host === "::1" || (isIP(host) === 4 && host.startsWith("127."));
  if (loop && (u.protocol === "http:" || u.protocol === "https:") && !u.username) return u;
  return assertBaseUrl(raw);
}

let ffmpegOk: Promise<boolean> | null = null;
export function ffmpegAvailable(): Promise<boolean> {
  ffmpegOk ??= new Promise((res) => {
    try {
      const p = spawn(process.env.FFMPEG_PATH ?? "ffmpeg", ["-version"], { stdio: "ignore" });
      p.on("error", () => res(false));
      p.on("exit", (c) => res(c === 0));
    } catch { res(false); }
  });
  return ffmpegOk;
}

export const pocketTransport = {
  async telegram(token: string, method: string, body: Record<string, unknown>): Promise<any> {
    const r = await jsonPost(`${TG_BASE()}/bot${token}/${method}`, {}, body);
    if (r.status < 200 || r.status >= 300 || r.json?.ok === false) throw new PocketHttpError(r.status === 401 ? 401 : 502, `Telegram recusou (${r.status}): ${String(r.json?.description ?? "").slice(0, 120)}`);
    return r.json?.result;
  },
  async telegramVoice(token: string, chatId: string, audio: Buffer, mime: string, asVoice: boolean): Promise<void> {
    const f = new FormData();
    f.set("chat_id", chatId);
    f.set(asVoice ? "voice" : "audio", new Blob([new Uint8Array(audio)], { type: mime }), asVoice ? "voice.ogg" : "audio");
    const r = await http(`${TG_BASE()}/bot${token}/${asVoice ? "sendVoice" : "sendAudio"}`, { method: "POST", body: f }, 30_000);
    if (r.status < 200 || r.status >= 300) throw new PocketHttpError(502, `Telegram recusou o audio (${r.status})`);
  },
  async whatsapp(token: string, phoneNumberId: string, body: Record<string, unknown>): Promise<any> {
    const r = await jsonPost(`${GRAPH_BASE()}/${encodeURIComponent(phoneNumberId)}/messages`, { authorization: `Bearer ${token}` }, { messaging_product: "whatsapp", ...body });
    if (r.status < 200 || r.status >= 300) throw new PocketHttpError(502, `WhatsApp recusou (${r.status}): ${String(r.json?.error?.message ?? "").slice(0, 120)}`);
    return r.json;
  },
  async whatsappUpload(token: string, phoneNumberId: string, audio: Buffer, mime: string): Promise<string> {
    const f = new FormData();
    f.set("messaging_product", "whatsapp");
    f.set("type", mime);
    f.set("file", new Blob([new Uint8Array(audio)], { type: mime }), "voice.ogg");
    const r = await http(`${GRAPH_BASE()}/${encodeURIComponent(phoneNumberId)}/media`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: f }, 30_000);
    if (r.status < 200 || r.status >= 300 || !r.json?.id) throw new PocketHttpError(502, `WhatsApp recusou o audio (${r.status})`);
    return String(r.json.id);
  },
  /** Contrato do TTS HTTP generico: POST JSON {text, lang, locale} (+ Bearer opcional) -> corpo de audio (ou JSON {audio_base64, mime}). */
  async tts(cfg: { url: string; token?: string | null }, text: string, lang: string, locale: string): Promise<{ audio: Buffer; mime: string }> {
    const u = assertTtsUrl(cfg.url);
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (!(host === "localhost" || host === "::1" || host.startsWith("127.")) && process.env.AI_ALLOW_PRIVATE_HOSTS !== "1") await resolveSafeIp(u.hostname);
    const r = await http(u.toString(), { method: "POST", headers: { "content-type": "application/json", ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}) }, body: JSON.stringify({ text, lang, locale }) }, 60_000);
    if (r.status < 200 || r.status >= 300) throw new PocketHttpError(502, `servico de voz recusou (${r.status})`);
    if (r.json?.audio_base64) return { audio: Buffer.from(String(r.json.audio_base64), "base64"), mime: String(r.json.mime ?? "audio/mpeg") };
    if (!r.buf.length) throw new PocketHttpError(502, "servico de voz devolveu audio vazio");
    return { audio: r.buf, mime: r.type.split(";")[0] || "audio/mpeg" };
  },
  /** Converte qualquer audio para OGG/Opus (nota de voz). null se o ffmpeg nao existe ou falha. */
  async toOpus(audio: Buffer): Promise<Buffer | null> {
    if (!(await ffmpegAvailable())) return null;
    return new Promise((res) => {
      const p = spawn(process.env.FFMPEG_PATH ?? "ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-vn", "-c:a", "libopus", "-b:a", "32k", "-ar", "48000", "-ac", "1", "-f", "ogg", "pipe:1"], { stdio: ["pipe", "pipe", "ignore"] });
      const out: Buffer[] = [];
      p.stdout.on("data", (c) => out.push(c));
      p.on("error", () => res(null));
      p.on("close", (code) => res(code === 0 && out.length ? Buffer.concat(out) : null));
      p.stdin.on("error", () => undefined);
      p.stdin.end(audio);
    });
  },
};
