import { z } from "zod";

/** Canais de envio. A ordem na lista de um passo/campanha e a ordem de preferencia. */
export const CHANNEL_NAMES = ["webpush", "popup", "email", "sms", "whatsapp", "inbox"] as const;
export type Channel = (typeof CHANNEL_NAMES)[number];
export type FreeChannel = Exclude<Channel, "whatsapp">;
/** Canais pagos por mensagem (BM do WhatsApp e SMS do provedor do dono): "somente gratis" os tira da lista. */
export const PAID_CHANNELS: readonly Channel[] = ["whatsapp", "sms"];
export const isPaidChannel = (c: string): boolean => PAID_CHANNELS.includes(c as Channel);
export const channelsSchema = z.array(z.enum(CHANNEL_NAMES)).min(1).max(6).refine((a) => new Set(a).size === a.length, "canal repetido");
