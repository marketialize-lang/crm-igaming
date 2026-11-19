/**
 * Substituto do mock no build de producao (A1 W-BAIXO): sem NEXT_PUBLIC_USE_MOCKS=1 o next.config
 * aponta "@mock-source" para este arquivo, entao nenhum dado ficticio nem login de demonstracao vai para o bundle.
 */
import type { DataSource } from "./types";

export const mockSource: DataSource | null = null;
