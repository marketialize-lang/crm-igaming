"use client";
/** Cliente HTTP do painel: mesma origem (rewrites /api), cookie de sessao, protecao CSRF nas mutacoes. */
import { ApiRequestError } from "./types";

export const BASE = "/api/v1";

export function qs(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) {
      if (v.length) sp.set(k, v.join(","));
    } else sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const mutation = method !== "GET" && method !== "HEAD";
  const headers: Record<string, string> = { accept: "application/json" };
  // Protecao CSRF (A1 W-2): toda mutacao vai como JSON + cabecalho proprio que um formulario de outro site nao consegue enviar.
  if (mutation) {
    headers["content-type"] = "application/json";
    headers["x-crm-request"] = "1";
  }
  const res = await fetch(BASE + path, {
    method,
    credentials: "same-origin",
    headers,
    body: mutation ? JSON.stringify(body ?? {}) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const err = data?.error ?? {};
    // Politica do grupo exige 2FA para dono/admin: a API recusa tudo ate configurar; o painel leva a tela de Seguranca.
    if (err.code === "2fa_setup_required" && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("crm:2fa-required"));
    throw new ApiRequestError(res.status, err.code ?? "http_" + res.status, err.message ?? res.statusText, err.details);
  }
  return data as T;
}


/** Tenta o caminho atual da API e, se ainda nao existir (404), o caminho alternativo combinado com o B1. */
export async function reqAlt<T>(method: string, paths: string[], body?: unknown): Promise<T> {
  let last: unknown;
  for (const p of paths) {
    try {
      return await req<T>(method, p, body);
    } catch (e) {
      last = e;
      if (!(e instanceof ApiRequestError && e.status === 404)) throw e;
    }
  }
  throw last;
}

