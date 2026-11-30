/**
 * Clientes HTTP minimos das APIs de IA (sem SDK): Anthropic Messages e OpenAI Chat Completions (e compativeis).
 * Timeout por chamada, sem retentativa automatica (cada chamada custa). `aiTransport` e trocavel nos testes.
 */
import { isPrivateHost } from "../common/net-guard.js";
import { safeRequest } from "../common/safe-fetch.js";

export const AI_PROVIDERS = ["anthropic", "openai", "openai_compat"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export const MODEL_SUGGESTIONS: Record<AiProvider, string[]> = {
  anthropic: ["claude-sonnet-4-5", "claude-haiku-4-5", "claude-opus-4-1"],
  openai: ["gpt-4.1", "gpt-4.1-mini", "gpt-4o-mini"],
  openai_compat: ["llama-3.3-70b-instruct", "deepseek-chat", "qwen-plus"],
};
export const DEFAULT_BASE_URL: Record<AiProvider, string> = {
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com",
  openai_compat: "",
};
/** Preco padrao estimado (USD por 1 milhao de tokens: entrada / saida). O dono pode ajustar. */
export const DEFAULT_PRICE: Record<AiProvider, { in: number; out: number }> = {
  anthropic: { in: 3, out: 15 },
  openai: { in: 2.5, out: 10 },
  openai_compat: { in: 0.5, out: 1.5 },
};

export interface AiCallInput {
  provider: AiProvider;
  baseUrl: string;
  apiKey: string;
  model: string;
  system: string;
  user: string;
  maxTokens: number;
  timeoutMs?: number;
}
export interface AiCallOutput { text: string; inputTokens: number; outputTokens: number }

export class AiHttpError extends Error {
  constructor(readonly status: number, message: string, readonly exhausted = false) {
    super(message);
  }
}

/** Base URL aceita: https publico (http so com AI_ALLOW_PRIVATE_HOSTS=1, usado em testes e provedores locais). */
export function assertBaseUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new AiHttpError(400, "base URL invalida"); }
  const allowPrivate = process.env.AI_ALLOW_PRIVATE_HOSTS === "1";
  if (u.protocol !== "https:" && !(allowPrivate && u.protocol === "http:")) throw new AiHttpError(400, "a base URL precisa ser https");
  if (u.username || u.password) throw new AiHttpError(400, "base URL sem usuario/senha");
  if (!allowPrivate && isPrivateHost(u.hostname)) throw new AiHttpError(400, "base URL aponta para rede interna");
  return u;
}

const trimSlash = (s: string) => s.replace(/\/+$/, "");

async function post(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number): Promise<{ status: number; json: any; text: string }> {
  const u = assertBaseUrl(url);
  try {
    // V15-1: resolve uma vez, valida e conecta no IP validado (sem redirect).
    const r = await safeRequest(u, {
      method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), timeoutMs,
      maxBytes: 2_000_000, allowPrivate: process.env.AI_ALLOW_PRIVATE_HOSTS === "1", redirect: "error",
    });
    let json: any = null;
    try { json = JSON.parse(r.text); } catch { /* corpo nao JSON */ }
    return { status: r.status, json, text: r.text };
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new AiHttpError(504, "tempo esgotado ao chamar o provedor de IA");
    throw new AiHttpError(502, `falha ao chamar o provedor de IA: ${(e as Error).message}`.slice(0, 200));
  }
}

/** Mensagem de erro do provedor SEM eco da chave ou do corpo enviado. */
function providerError(status: number, json: any): AiHttpError {
  const exhausted = status === 402 || (status === 429 && json?.error?.code === "insufficient_quota");
  return new AiHttpError(exhausted ? 402 : status === 401 || status === 403 ? 401 : 502, `provedor de IA recusou (${status})`, exhausted);
}

export const aiTransport = {
  async call(i: AiCallInput): Promise<AiCallOutput> {
    const timeout = i.timeoutMs ?? 45_000;
    if (i.provider === "anthropic") {
      const r = await post(`${trimSlash(i.baseUrl)}/v1/messages`, { "x-api-key": i.apiKey, "anthropic-version": "2023-06-01" }, {
        model: i.model, max_tokens: i.maxTokens, system: i.system, messages: [{ role: "user", content: i.user }],
      }, timeout);
      if (r.status < 200 || r.status >= 300) throw providerError(r.status, r.json);
      const text = (r.json?.content ?? []).filter((c: any) => c?.type === "text").map((c: any) => String(c.text ?? "")).join("");
      return { text, inputTokens: Number(r.json?.usage?.input_tokens ?? 0), outputTokens: Number(r.json?.usage?.output_tokens ?? 0) };
    }
    const base = trimSlash(i.baseUrl);
    const url = /\/v\d+$/.test(base) ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
    const r = await post(url, { authorization: `Bearer ${i.apiKey}` }, {
      model: i.model, max_tokens: i.maxTokens, messages: [{ role: "system", content: i.system }, { role: "user", content: i.user }],
    }, timeout);
    if (r.status < 200 || r.status >= 300) throw providerError(r.status, r.json);
    const text = String(r.json?.choices?.[0]?.message?.content ?? "");
    return { text, inputTokens: Number(r.json?.usage?.prompt_tokens ?? 0), outputTokens: Number(r.json?.usage?.completion_tokens ?? 0) };
  },
};

/** Extrai o primeiro objeto JSON do texto do modelo (tolera cerca de codigo e texto em volta). */
export function extractJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(t); } catch { /* tenta recortar */ }
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error("resposta sem JSON");
}
