import { z } from "zod";

/** Canais de envio. A ordem na lista de um passo/campanha e a ordem de preferencia. */
export const CHANNEL_NAMES = ["webpush", "popup", "email", "whatsapp"] as const;
export type Channel = (typeof CHANNEL_NAMES)[number];
export type FreeChannel = Exclude<Channel, "whatsapp">;
export const channelsSchema = z.array(z.enum(CHANNEL_NAMES)).min(1).max(4).refine((a) => new Set(a).size === a.length, "canal repetido");
