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

const body = z.record(z.string().min(2).max(10), z.string().max(2000)).refine((b) => Object.values(b).some((t) => t.trim()), "mensagem vazia");

export const conditionSchema = z.discriminatedUnion("type", [
  /** Nao fez nenhum deposito desde que entrou na regua. */
  z.object({ type: z.literal("sem_deposito_desde_entrada") }),
  /** O deposito que disparou a regua continua pendente (iniciado, sem confirmacao). */
  z.object({ type: z.literal("deposito_pendente") }),
  z.object({ type: z.literal("temperatura_em"), values: z.array(z.enum(TEMPERATURES)).min(1) }),
  z.object({ type: z.literal("depositos_no_maximo"), n: z.number().int().min(0).max(1000) }),
  z.object({ type: z.literal("sem_contato_ha_horas"), hours: z.number().int().min(1).max(24 * 90) }),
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
    if (d.trigger.type === "deposito_iniciado") {
      const msgs = d.steps.filter((s) => s.type === "mensagem");
      if (msgs.length > 1) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["steps"], message: "deposito pendente: no maximo 1 mensagem" });
      if (msgs.some((m) => m.type === "mensagem" && m.bonusId)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["steps"], message: "deposito pendente: mensagem de suporte, sem bonus" });
      }
    }
  });
export type JourneyDefinition = z.infer<typeof journeyDefinitionSchema>;
