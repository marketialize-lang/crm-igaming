import { z } from "zod";
import { TEMPERATURES, type PlayerFilters } from "@crm/shared";
import { parseBody, toArray } from "../common/http.js";

const filtersSchema = z.object({
  brandId: z.string().uuid().optional(),
  temperature: z.array(z.enum(TEMPERATURES)).optional(),
  source: z.enum(["influencer", "ad", "organic", "unknown"]).optional(),
  influencerId: z.string().max(128).optional(),
  refSub: z.string().max(128).optional(),
  assigneeId: z.string().uuid().optional(),
  country: z.string().length(2).optional(),
  q: z.string().max(200).optional(),
  minDeposited: z.string().regex(/^\d+(\.\d+)?$/).optional(),
  registeredFrom: z.string().datetime({ offset: true }).optional(),
  registeredTo: z.string().datetime({ offset: true }).optional(),
  tags: z.array(z.string().max(64)).optional(),
});

/** Filtros da API: os do shared + `refSub` (sub-ID do link do influenciador; pedido ao shared). */
export type ApiPlayerFilters = PlayerFilters & { refSub?: string };

/** Query string -> PlayerFilters (aceita listas por virgula ou repetidas). brandId "all" = todas. */
export function parseFilters(q: Record<string, unknown>): ApiPlayerFilters {
  const raw = {
    brandId: q.brandId && q.brandId !== "all" ? String(q.brandId) : undefined,
    temperature: toArray(q.temperature),
    source: q.source ? String(q.source) : undefined,
    influencerId: q.influencerId ? String(q.influencerId) : undefined,
    refSub: q.refSub ? String(q.refSub) : undefined,
    assigneeId: q.assigneeId ? String(q.assigneeId) : undefined,
    country: q.country ? String(q.country) : undefined,
    q: q.q ? String(q.q) : undefined,
    minDeposited: q.minDeposited ? String(q.minDeposited) : undefined,
    registeredFrom: q.registeredFrom ? String(q.registeredFrom) : undefined,
    registeredTo: q.registeredTo ? String(q.registeredTo) : undefined,
    tags: toArray(q.tags),
  };
  return parseBody(filtersSchema, raw);
}
