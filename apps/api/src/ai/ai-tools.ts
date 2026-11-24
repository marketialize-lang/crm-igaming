/**
 * "Pergunte aos dados": LISTA FECHADA de consultas pre-definidas e seguras. O modelo so escolhe um nome da lista e preenche
 * parametros validados por zod; NUNCA gera SQL. Nome fora da lista ou parametro invalido = recusa (nada e executado).
 * Todas somente leitura, restritas as casas que o usuario pode ver, sem telefone/e-mail/nome de jogador.
 */
import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, arr, rows } from "../db/db.service.js";
import { DashboardService } from "../dashboard/dashboard.service.js";
import { ChannelsService } from "../channels/channels.service.js";
import { allowedBrand } from "../auth/permissions.js";
import { now as clockNow } from "../common/clock.js";
import { ApiException } from "../common/http.js";

const brandId = z.string().uuid().optional();
const days = (max: number, def: number) => z.number().int().min(1).max(max).default(def);

export const AI_TOOL_SPECS = {
  resumo_do_dia: { desc: "Numeros de hoje: depositos, FTD, cadastros, depositos liquidos, pendentes, receita em risco.", params: z.object({ brandId }).strict() },
  depositos_por_dia: { desc: "Depositos confirmados por dia (valor em moeda base e quantidade) nos ultimos N dias (1-90).", params: z.object({ brandId, dias: days(90, 7) }).strict() },
  funil: { desc: "Funil: cadastrados, 1o deposito, 2o deposito, 3+ depositos; taxa de 2o deposito.", params: z.object({ brandId }).strict() },
  jogadores_por_temperatura: { desc: "Quantidade de jogadores por temperatura (novo, quente, morno, frio...).", params: z.object({ brandId }).strict() },
  receita_em_risco: { desc: "Receita em risco (valor em moeda base) e depositos pendentes hoje.", params: z.object({ brandId }).strict() },
  top_fontes: { desc: "Principais fontes de trafego (influenciador, anuncio, organico) por valor depositado.", params: z.object({ brandId }).strict() },
  fila_do_dia: { desc: "Fila do dia do usuario: itens por secao e quantos ainda abertos.", params: z.object({}).strict() },
  campanhas: { desc: "Campanhas recentes: nome, status, agendamento e numero de destinatarios.", params: z.object({ brandId, status: z.enum(["rascunho", "agendada", "enviando", "concluida", "cancelada"]).optional(), limite: z.number().int().min(1).max(20).default(10) }).strict() },
  relatorio_canais: { desc: "Desempenho por canal (enviadas, entregues, cliques, depositantes, custo) de uma casa nos ultimos N dias (1-90).", params: z.object({ brandId: z.string().uuid(), dias: days(90, 30) }).strict() },
} as const;
export type AiToolName = keyof typeof AI_TOOL_SPECS;
export const AI_TOOL_NAMES = Object.keys(AI_TOOL_SPECS) as AiToolName[];

export class ToolNotAllowed extends ApiException {
  constructor(name: string) {
    super(400, "tool_not_allowed", `consulta fora da lista permitida: ${String(name).slice(0, 60)}`);
  }
}

/** Valida nome (lista fechada) e parametros. Lanca ToolNotAllowed / 400 sem executar nada. */
export function parseToolCall(name: unknown, args: unknown): { name: AiToolName; args: any } {
  if (typeof name !== "string" || !Object.prototype.hasOwnProperty.call(AI_TOOL_SPECS, name)) throw new ToolNotAllowed(String(name));
  const clean = Object.fromEntries(Object.entries((args && typeof args === "object" ? args : {}) as Record<string, unknown>).filter(([, v]) => v !== null && v !== undefined));
  const r = AI_TOOL_SPECS[name as AiToolName].params.safeParse(clean);
  if (!r.success) throw new ApiException(400, "tool_bad_params", `parametros invalidos para ${name}`, r.error.flatten());
  return { name: name as AiToolName, args: r.data };
}

/** Catalogo mostrado ao modelo (nomes, descricao e parametros). */
export function toolCatalogText(): string {
  return AI_TOOL_NAMES.map((n) => `- ${n}(${Object.keys((AI_TOOL_SPECS[n].params as z.ZodObject<any>).shape).join(", ")}): ${AI_TOOL_SPECS[n].desc}`).join("\n");
}

@Injectable()
export class AiToolsService {
  constructor(private readonly db: DbService, private readonly dash: DashboardService, private readonly channels: ChannelsService) {}

  private scopeBrand(user: SessionUser, id?: string) {
    if (id && !allowedBrand(user, id)) throw new ApiException(403, "forbidden", "sem acesso a esta casa");
  }

  async run(user: SessionUser, call: { name: AiToolName; args: any }): Promise<unknown> {
    const a = call.args;
    switch (call.name) {
      case "resumo_do_dia": {
        this.scopeBrand(user, a.brandId);
        const s = await this.dash.summary(user, a.brandId);
        return { moeda: s.baseCurrency, depositosHoje: s.depositsToday, ftdHoje: s.ftdToday, cadastrosHoje: s.registrationsToday, depositosLiquidosHoje: s.netDepositsToday, pendentesHoje: s.pendingDepositsToday, receitaEmRisco: s.revenueAtRiskBase };
      }
      case "funil": {
        this.scopeBrand(user, a.brandId);
        const s = await this.dash.summary(user, a.brandId);
        return { funil: s.funnel, segundoDeposito: s.secondDeposit, tempoMedioAteDepositoSeg: s.avgTimeToFirstDepositSec };
      }
      case "jogadores_por_temperatura": {
        this.scopeBrand(user, a.brandId);
        return { porTemperatura: (await this.dash.summary(user, a.brandId)).temperatureDistribution };
      }
      case "receita_em_risco": {
        this.scopeBrand(user, a.brandId);
        const s = await this.dash.summary(user, a.brandId);
        return { moeda: s.baseCurrency, receitaEmRisco: s.revenueAtRiskBase, pendentesHoje: s.pendingDepositsToday };
      }
      case "top_fontes": {
        this.scopeBrand(user, a.brandId);
        const s = await this.dash.summary(user, a.brandId);
        return { moeda: s.baseCurrency, fontes: s.topSources.slice(0, 8) };
      }
      case "depositos_por_dia": {
        this.scopeBrand(user, a.brandId);
        const since = new Date(clockNow().getTime() - a.dias * 86_400_000);
        return this.db.withTenant(user.tenantId, async (tx) => ({
          dias: a.dias,
          porDia: (await rows(tx, sql`
            select (occurred_at at time zone 'UTC')::date::text as dia, count(*)::int as quantidade, coalesce(sum(amount_base), 0)::text as valor_base
            from transactions where kind = 'deposit' and status = 'confirmado' and occurred_at >= ${since}
              and ${a.brandId ? sql`brand_id = ${a.brandId}` : user.brandIds === "all" ? sql`true` : sql`brand_id = any(${arr(user.brandIds)}::uuid[])`}
            group by 1 order by 1`)),
        }));
      }
      case "fila_do_dia":
        return this.db.withTenant(user.tenantId, async (tx) => ({
          secoes: await rows(tx, sql`
            select section, count(*)::int as itens, count(*) filter (where status = 'aberto')::int as abertos, coalesce(sum(value_base), 0)::text as valor_em_jogo
            from queue_items where user_id = ${user.id} and day = (${clockNow().toISOString()}::timestamptz at time zone 'UTC')::date group by section order by section`),
        }));
      case "campanhas":
        this.scopeBrand(user, a.brandId);
        return this.db.withTenant(user.tenantId, async (tx) => ({
          campanhas: await rows(tx, sql`
            select c.name as nome, c.status, c.scheduled_for as agendada_para, (select count(*)::int from campaign_recipients r where r.campaign_id = c.id) as destinatarios
            from campaigns c where ${a.brandId ? sql`c.brand_id = ${a.brandId}` : user.brandIds === "all" ? sql`true` : sql`c.brand_id = any(${arr(user.brandIds)}::uuid[])`}
              ${a.status ? sql`and c.status = ${a.status}` : sql``} order by c.created_at desc limit ${a.limite}`),
        }));
      case "relatorio_canais": {
        this.scopeBrand(user, a.brandId);
        const r = await this.channels.brandReport(user, a.brandId, a.dias, 7);
        return { canais: r.channels };
      }
    }
  }
}
