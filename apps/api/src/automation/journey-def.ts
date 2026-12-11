/**
 * Definicao de uma regua (jornada): gatilho + passos em sequencia. Versionada (journey_versions.definition).
 *
 * Regras de seguranca (A1) embutidas na validacao:
 *  - "saque_cancelado", perda/saldo zerado NAO existem como gatilho (nunca oferta a quem mostra sinal de risco).
 *  - Deposito pendente: no maximo 1 mensagem, tom de suporte, SEM bonus.
 *  - Supressoes (autoexclusao, opt-out, menor, trava de risco, limite diario, silencio, casa pausada) sao aplicadas no envio,
 *    nao configuraveis aqui.
 */
import { z } from "zod";
import { TEMPERATURES } from "@crm/shared";
import { smartSchema } from "./smart.js";
import { channelsSchema } from "../channels/channel-names.js";

export const TRIGGERS = [
  "cadastro",
  "primeiro_deposito",
  "deposito",
  "deposito_iniciado",
  "temperatura",
  "saque_pago",
  "ritmo_atrasado",
] as const;
export type TriggerType = (typeof TRIGGERS)[number];

/**
 * Multicanal: canais em ordem de preferencia (ex.: ["webpush","email","whatsapp"]); o primeiro disponivel para a pessoa envia.
 * Sem `channels` o passo usa so o WhatsApp (comportamento anterior). `freeOnly` tira o WhatsApp pago da lista.
 */
export const multiChannelFields = {
  channels: channelsSchema.optional(),
  freeOnly: z.boolean().optional(),
  /** Assunto do e-mail / titulo da notificacao e do pop-up, por idioma. */
  subject: z.record(z.string().min(2).max(10), z.string().max(200)).optional(),
  /** Modelo de e-mail da casa (3 idiomas); sem ele, o e-mail usa o texto do passo. */
  emailTemplateId: z.string().uuid().nullable().optional(),
};
/** Campanhas não oferecem inbox: o canal é exclusivo das réguas/jornadas. */
export const campaignMultiChannelFields = {
  ...multiChannelFields,
  channels: channelsSchema.refine((channels) => !channels.includes("inbox"), "inbox so pode ser usado em reguas").optional(),
};
export function refineChannels(v: { channels?: string[]; freeOnly?: boolean; emailTemplateId?: string | null }, ctx: Pick<z.RefinementCtx, "addIssue">) {
  if (v.freeOnly && v.channels && !v.channels.some((c) => c !== "whatsapp" && c !== "sms")) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["channels"], message: "somente canais gratis: inclua e-mail, webpush ou popup" });
  }
  if (v.emailTemplateId && !v.channels?.includes("email")) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["emailTemplateId"], message: "modelo de e-mail exige o canal email" });
}

const body = z.record(z.string().min(2).max(10), z.string().max(2000)).refine((b) => Object.values(b).some((t) => t.trim()), "mensagem vazia");

export const conditionSchema = z.discriminatedUnion("type", [
  /** Nao fez nenhum deposito desde que entrou na regua. */
  z.object({ type: z.literal("sem_deposito_desde_entrada") }),
  /** O deposito que disparou a regua continua pendente (iniciado, sem confirmacao). */
  z.object({ type: z.literal("deposito_pendente") }),
  z.object({ type: z.literal("temperatura_em"), values: z.array(z.enum(TEMPERATURES)).min(1) }),
  z.object({ type: z.literal("depositos_no_maximo"), n: z.number().int().min(0).max(1000) }),
  z.object({ type: z.literal("sem_contato_ha_horas"), hours: z.number().int().min(1).max(24 * 90) }),
  /** Motor 1: lucro real do jogador nos ultimos 30 dias (moeda base) dentro de [min, max]. Usado para pular quem da prejuizo. */
  z.object({
    type: z.literal("lucro_real_30d"),
    min: z.string().regex(/^-?\d{1,14}(\.\d{1,2})?$/).optional(),
    max: z.string().regex(/^-?\d{1,14}(\.\d{1,2})?$/).optional(),
  }),
]);
export type Condition = z.infer<typeof conditionSchema>;

export const stepSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("esperar"), minutes: z.number().int().min(1).max(60 * 24 * 60) }),
  z.object({ type: z.literal("condicao"), check: conditionSchema }),
  z.object({
    type: z.literal("mensagem"),
    body,
    templateId: z.string().uuid().nullable().optional(),
    bonusId: z.string().uuid().nullable().optional(),
    linkUrl: z.string().url().max(2000).nullable().optional(),
    /** Informativa (ex.: "saque pago"): nao e oferta; trava de risco nao bloqueia. */
    informational: z.boolean().optional(),
    ...multiChannelFields,
  }),
  z.object({ type: z.literal("tarefa"), title: z.string().min(1).max(200), dueMinutes: z.number().int().min(0).max(60 * 24 * 30).optional() }),
  z.object({ type: z.literal("atribuir"), mode: z.enum(["roleta", "usuario"]), userId: z.string().uuid().optional(), queue: z.enum(["conversao", "manutencao"]).optional() }),
  z.object({ type: z.literal("tag"), add: z.array(z.string().max(64)).max(10).optional(), remove: z.array(z.string().max(64)).max(10).optional() }),
]);
export type Step = z.infer<typeof stepSchema>;

export const triggerSchema = z.object({
  type: z.enum(TRIGGERS),
  /** Para "temperatura": entrou em uma destas colunas. */
  to: z.array(z.enum(TEMPERATURES)).optional(),
});

export const journeyDefinitionSchema = z
  .object({ trigger: triggerSchema, steps: z.array(stepSchema).min(1).max(30), smart: smartSchema.optional() })
  .superRefine((d, ctx) => {
    if (d.trigger.type === "temperatura" && !d.trigger.to?.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["trigger", "to"], message: "informe a(s) coluna(s) de destino" });
    }
    d.steps.forEach((st, i) => {
      if (st.type === "condicao" && st.check.type === "lucro_real_30d" && st.check.min === undefined && st.check.max === undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["steps", i, "check"], message: "lucro_real_30d: informe min e/ou max" });
      }
      if (st.type === "mensagem") refineChannels(st, { addIssue: (x) => {
        const issue = typeof x === "string" ? { message: x, path: [] as PropertyKey[] } : x;
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["steps", i, ...(issue.path ?? [])], message: issue.message ?? "Canal invalido" });
      } });
    });
    if (d.trigger.type === "deposito_iniciado") {
      const msgs = d.steps.filter((s) => s.type === "mensagem");
      if (msgs.length > 1) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["steps"], message: "deposito pendente: no maximo 1 mensagem" });
      if (msgs.some((m) => m.type === "mensagem" && m.bonusId)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["steps"], message: "deposito pendente: mensagem de suporte, sem bonus" });
      }
    }
  });
export type JourneyDefinition = z.infer<typeof journeyDefinitionSchema>;
