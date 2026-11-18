"use client";
import { apiSource } from "./api";
import { mockSource } from "./mock";
import type { DataSource } from "./types";

export const USE_MOCKS = process.env.NEXT_PUBLIC_USE_MOCKS === "1";
/** Fonte de dados unica do painel: API real por padrao; mock com NEXT_PUBLIC_USE_MOCKS=1. */
export const ds: DataSource = USE_MOCKS ? mockSource : apiSource;
export * from "./types";
