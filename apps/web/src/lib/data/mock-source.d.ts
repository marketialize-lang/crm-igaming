/** "@mock-source" e resolvido pelo next.config (webpack alias): mock.ts com NEXT_PUBLIC_USE_MOCKS=1, senao mock-stub.ts. */
declare module "@mock-source" {
  import type { DataSource } from "@/lib/data/types";
  export const mockSource: DataSource | null;
}
