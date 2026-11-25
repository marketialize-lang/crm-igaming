"use client";
import { apiSource } from "./api";
// "@mock-source" e resolvido pelo next.config: mock.ts so com NEXT_PUBLIC_USE_MOCKS=1; senao mock-stub.ts (null).
import { mockSource } from "@mock-source";
import type { DataSource } from "./types";

export const USE_MOCKS = process.env.NEXT_PUBLIC_USE_MOCKS === "1" && mockSource !== null;
/** Fonte de dados unica do painel: API real por padrao; mock somente com NEXT_PUBLIC_USE_MOCKS=1 no build. */
export const ds: DataSource = USE_MOCKS && mockSource ? mockSource : apiSource;
export * from "./types";
export * from "./fase4";
export * from "./bm";
export * from "./cost";
export * from "./channels";
export * from "./onboarding";
export * from "./profit";
export * from "./uplift";
export * from "./ai";
export * from "./pocket";
export * from "./liquidity";
export * from "./games";
export * from "./forecast";
