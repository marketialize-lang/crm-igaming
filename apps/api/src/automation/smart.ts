import { z } from "zod";

/** Disparo inteligente (campanhas e reguas): prioriza janelas gratis e/ou so envia marketing pago a quem tem retorno esperado. */
export const smartSchema = z.object({
  prioritizeFreeWindows: z.boolean().optional(),
  onlyExpectedReturn: z.object({ enabled: z.boolean(), factor: z.number().min(0.1).max(100_000).optional() }).optional(),
}).strict();
export type Smart = z.infer<typeof smartSchema>;
