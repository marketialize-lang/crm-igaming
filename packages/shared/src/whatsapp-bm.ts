/**
 * BM de disparo: regras puras (sem node:crypto, vale no navegador) compartilhadas pela API, pelo gateway e pelo painel.
 *  - limite diario por tier da Meta;
 *  - numero "saudavel";
 *  - montagem do modelo (texto com {variaveis} do CRM -> componentes da Graph API com {{1}}, {{2}}).
 */

/** Mensagens iniciadas por 24h em cada tier da Meta (TIER_UNLIMITED = teto tecnico do contrato). */
export const BM_TIER_LIMITS: Record<string, number> = {
  TIER_NOT_SET: 250,
  TIER_50: 50,
  TIER_250: 250,
  TIER_500: 500,
  TIER_1K: 1_000,
  TIER_2K: 2_000,
  TIER_10K: 10_000,
  TIER_100K: 100_000,
  TIER_UNLIMITED: 100_000,
};

/** Limite do tier; sem tier conhecido, devolve null (quem chama decide: a conta cloud usa 250, a simulada so o limite configurado). */
export function tierDailyLimit(tier: string | null | undefined): number | null {
  if (!tier) return null;
  return BM_TIER_LIMITS[String(tier).toUpperCase()] ?? null;
}

/** Limite efetivo do numero = o menor entre o configurado pelo dono e o tier da Meta (cloud sem tier: 250, conservador). */
export function effectiveDailyLimit(a: { provider: string; dailyLimit: number; messagingTier: string | null }): number {
  const t = tierDailyLimit(a.messagingTier);
  if (t !== null) return Math.min(a.dailyLimit, t);
  return a.provider === "cloud" ? Math.min(a.dailyLimit, 250) : a.dailyLimit;
}

/** Numero saudavel para disparo: conectado e com qualidade verde ou amarela (vermelha, desconhecida, restringido ou banido NAO). */
export function isHealthyNumber(a: { status: string; quality: string; enabled?: boolean }): boolean {
  return a.enabled !== false && a.status === "connected" && (a.quality === "GREEN" || a.quality === "YELLOW");
}

/** Variaveis do CRM aceitas nos modelos (as mesmas de queueMessage). */
export const BM_VARIABLES = ["nome", "bonus", "codigo_bonus", "valor_ultimo_deposito", "dias_sem_depositar", "link", "link_code"] as const;

export interface BmTemplateInput {
  /** Corpo com {variaveis}, ex.: "Oi {nome}, seu bonus de {bonus} esta pronto." */
  body: string;
  header?: string;
  footer?: string;
  /** Exemplos por variavel (a Meta exige exemplo para aprovar). Ausente = exemplo generico. */
  examples?: Record<string, string>;
  buttons?: ({ type: "QUICK_REPLY"; text: string } | { type: "URL"; text: string; url: string; example?: string })[];
}

export interface BmTemplateBuilt {
  components: Record<string, unknown>[];
  /** Variaveis do corpo na ordem de {{1}}, {{2}}... */
  variables: string[];
  /** Texto do corpo com {variaveis} (para a previa e o fallback). */
  bodyText: string;
  /** Variavel que alimenta o botao de URL dinamico, se houver. */
  urlButtonVar: string | null;
}

const GENERIC_EXAMPLE: Record<string, string> = { nome: "Maria", bonus: "100%", codigo_bonus: "BEMVINDO", valor_ultimo_deposito: "50.00 BRL", dias_sem_depositar: "7", link: "https://exemplo.com/l/abc", link_code: "abc123" };

/** Erro de validacao do modelo (mensagem pronta para o painel). */
export class BmTemplateError extends Error {}

/**
 * Monta os componentes da Graph API. Regras da Meta aplicadas aqui para falhar cedo:
 * variavel nao pode abrir nem fechar o corpo nem vir colada em outra; corpo ate 1024; cabecalho texto ate 60 sem variavel; rodape ate 60.
 */
export function buildBmTemplate(input: BmTemplateInput): BmTemplateBuilt {
  const body = input.body.trim();
  if (!body) throw new BmTemplateError("corpo vazio");
  if (body.length > 1024) throw new BmTemplateError("corpo acima de 1024 caracteres");
  const variables: string[] = [];
  const bodyText = body;
  const known = new Set<string>(BM_VARIABLES);
  const converted = body.replace(/\{(\w+)\}/g, (_all, name: string) => {
    if (!known.has(name)) throw new BmTemplateError(`variavel desconhecida: {${name}}`);
    let i = variables.indexOf(name);
    if (i < 0) {
      variables.push(name);
      i = variables.length - 1;
    }
    return `{{${i + 1}}}`;
  });
  if (/^\{\{\d+\}\}/.test(converted) || /\{\{\d+\}\}[\s.!?]*$/.test(converted)) throw new BmTemplateError("a Meta nao aprova modelo que comeca ou termina com variavel");
  if (/\{\{\d+\}\}\s*\{\{\d+\}\}/.test(converted)) throw new BmTemplateError("variaveis coladas uma na outra");
  if (variables.length * 8 > body.length) throw new BmTemplateError("texto curto demais para o numero de variaveis");

  const components: Record<string, unknown>[] = [];
  if (input.header?.trim()) {
    if (/[{}]/.test(input.header)) throw new BmTemplateError("cabecalho sem variaveis");
    if (input.header.trim().length > 60) throw new BmTemplateError("cabecalho acima de 60 caracteres");
    components.push({ type: "HEADER", format: "TEXT", text: input.header.trim() });
  }
  const bodyComp: Record<string, unknown> = { type: "BODY", text: converted };
  if (variables.length) bodyComp.example = { body_text: [variables.map((v) => input.examples?.[v] ?? GENERIC_EXAMPLE[v] ?? "exemplo")] };
  components.push(bodyComp);
  if (input.footer?.trim()) {
    if (input.footer.trim().length > 60) throw new BmTemplateError("rodape acima de 60 caracteres");
    components.push({ type: "FOOTER", text: input.footer.trim() });
  }
  let urlButtonVar: string | null = null;
  if (input.buttons?.length) {
    if (input.buttons.length > 3) throw new BmTemplateError("no maximo 3 botoes");
    if (input.buttons.filter((b) => b.type === "URL").length > 1) throw new BmTemplateError("no maximo 1 botao de URL");
    const buttons = input.buttons.map((b) => {
      if (b.text.trim().length < 1 || b.text.length > 25) throw new BmTemplateError("texto do botao ate 25 caracteres");
      if (b.type === "QUICK_REPLY") return { type: "QUICK_REPLY", text: b.text.trim() };
      if (!/^https:\/\//.test(b.url)) throw new BmTemplateError("URL do botao precisa ser https://");
      const dynamic = b.url.includes("{link_code}");
      if (dynamic) urlButtonVar = "link_code";
      return dynamic
        ? { type: "URL", text: b.text.trim(), url: b.url.replace("{link_code}", "{{1}}"), example: [b.example ?? b.url.replace("{link_code}", "abc123")] }
        : { type: "URL", text: b.text.trim(), url: b.url };
    });
    components.push({ type: "BUTTONS", buttons });
  }
  return { components, variables, bodyText, urlButtonVar };
}

/** pt_BR -> pt-BR (chave de idioma dos modelos e das mensagens do CRM). */
export function bmLanguageToLocale(language: string): string {
  return language.replace("_", "-");
}

/** Texto do corpo de um modelo ja existente (componentes da Meta) trocando {{n}} por {variavel}. */
export function bmBodyText(components: unknown, variables: string[]): string {
  const body = (Array.isArray(components) ? components : []).find((c) => (c as { type?: string })?.type === "BODY") as { text?: string } | undefined;
  return (body?.text ?? "").replace(/\{\{(\d+)\}\}/g, (_a, n: string) => `{${variables[Number(n) - 1] ?? "valor"}}`);
}

/** Mapeia status da Meta (webhook e consulta) para o status do CRM. */
export function bmTemplateStatus(metaStatus: string): "pending" | "approved" | "rejected" | "paused" | "disabled" {
  switch (String(metaStatus).toUpperCase()) {
    case "APPROVED":
    case "REINSTATED":
    case "FLAGGED": // qualidade baixa: ainda envia, mas a Meta vai pausar se nao melhorar (o painel avisa)
      return "approved";
    case "REJECTED":
      return "rejected";
    case "PAUSED":
      return "paused";
    case "DISABLED":
    case "DELETED":
    case "PENDING_DELETION":
      return "disabled";
    default: // PENDING, IN_APPEAL, desconhecido
      return "pending";
  }
}
