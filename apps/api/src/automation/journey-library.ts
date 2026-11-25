/**
 * Biblioteca de reguas prontas (plano v5, secoes 4.6/4.7). A casa cria a partir do modelo, ajusta textos e bonus e ativa.
 * Textos nos 4 idiomas; variaveis: {nome} {bonus} {codigo_bonus} {link} {valor_ultimo_deposito} {dias_sem_depositar}.
 */
import type { JourneyDefinition } from "./journey-def.js";

export interface LibraryItem {
  key: string;
  name: Record<"pt-BR" | "en" | "zh-CN" | "es", string>;
  description: Record<"pt-BR" | "en" | "zh-CN" | "es", string>;
  definition: JourneyDefinition;
}

const H = 60;
const D = 24 * H;

export const JOURNEY_LIBRARY: LibraryItem[] = [
  {
    key: "boas_vindas_sem_deposito",
    name: { "pt-BR": "Boas-vindas: cadastrou e não depositou", en: "Welcome: registered, no deposit", "zh-CN": "欢迎：注册未充值", es: "Bienvenida: se registró y no depositó" },
    description: {
      "pt-BR": "10 min depois do cadastro, mensagem de boas-vindas; se em 24h não depositar, oferta de 1º depósito.",
      en: "10 min after sign-up a welcome message; if no deposit in 24h, a first-deposit offer.",
      "zh-CN": "注册 10 分钟后发送欢迎消息；24 小时内未首充则发送首充优惠。",
      es: "10 min después del registro, mensaje de bienvenida; si no deposita en 24 h, oferta de 1.er depósito.",
    },
    definition: {
      trigger: { type: "cadastro" },
      steps: [
        { type: "esperar", minutes: 10 },
        { type: "condicao", check: { type: "sem_deposito_desde_entrada" } },
        { type: "mensagem", body: { "pt-BR": "Oi {nome}, seja bem-vindo! Qualquer dúvida para fazer seu primeiro depósito, é só responder aqui.", en: "Hi {nome}, welcome! If you need help with your first deposit, just reply here.", "zh-CN": "{nome} 您好，欢迎加入！首次充值有任何问题，直接回复即可。", es: "¡Hola {nome}, bienvenido! Si tiene alguna duda para hacer su primer depósito, solo responda aquí." } },
        { type: "esperar", minutes: 24 * H },
        { type: "condicao", check: { type: "sem_deposito_desde_entrada" } },
        { type: "mensagem", body: { "pt-BR": "{nome}, seu bônus de primeiro depósito está esperando: {bonus}. Código: {codigo_bonus}", en: "{nome}, your first-deposit bonus is waiting: {bonus}. Code: {codigo_bonus}", "zh-CN": "{nome}，您的首充彩金已准备好：{bonus}，邀请码：{codigo_bonus}", es: "{nome}, su bono de primer depósito lo está esperando: {bonus}. Código: {codigo_bonus}" } },
      ],
    },
  },
  {
    key: "deposito_pendente",
    name: { "pt-BR": "Depósito gerado e não pago", en: "Unpaid deposit", "zh-CN": "待支付订单", es: "Depósito generado y no pagado" },
    description: {
      "pt-BR": "10 min depois de gerar o pagamento sem concluir: 1 mensagem de suporte, sem bônus.",
      en: "10 min after an unfinished payment: one support message, no bonus.",
      "zh-CN": "生成订单 10 分钟未支付：发送 1 条客服消息，不含彩金。",
      es: "10 min después de generar el pago sin completarlo: 1 mensaje de soporte, sin bono.",
    },
    definition: {
      trigger: { type: "deposito_iniciado" },
      steps: [
        { type: "esperar", minutes: 10 },
        { type: "condicao", check: { type: "deposito_pendente" } },
        { type: "mensagem", body: { "pt-BR": "{nome}, vimos que seu depósito ficou pendente. Precisa de ajuda para concluir?", en: "{nome}, your deposit is still pending. Need help to finish it?", "zh-CN": "{nome}，您的充值订单尚未完成，需要帮助吗？", es: "{nome}, vimos que su depósito quedó pendiente. ¿Necesita ayuda para completarlo?" } },
      ],
    },
  },
  {
    key: "segundo_deposito",
    name: { "pt-BR": "Do 1º para o 2º depósito", en: "First to second deposit", "zh-CN": "首充转二充", es: "Del 1.er al 2.º depósito" },
    description: {
      "pt-BR": "Boas-vindas após o 1º depósito e, 48h depois, convite para o 2º se ainda não voltou.",
      en: "Thank-you after the first deposit and, 48h later, an invite for the second if they haven't returned.",
      "zh-CN": "首充后发送感谢，48 小时后如未二充则发送邀请。",
      es: "Bienvenida tras el 1.er depósito y, 48 h después, invitación al 2.º si aún no volvió.",
    },
    definition: {
      trigger: { type: "primeiro_deposito" },
      steps: [
        { type: "mensagem", body: { "pt-BR": "Obrigado pelo seu primeiro depósito, {nome}! Estamos à disposição.", en: "Thanks for your first deposit, {nome}! We're here for you.", "zh-CN": "{nome}，感谢您的首充！有任何需要随时联系我们。", es: "¡Gracias por su primer depósito, {nome}! Estamos a su disposición." } },
        { type: "esperar", minutes: 48 * H },
        { type: "condicao", check: { type: "depositos_no_maximo", n: 1 } },
        { type: "mensagem", body: { "pt-BR": "{nome}, preparamos um bônus para o seu segundo depósito: {bonus}", en: "{nome}, we have a bonus for your second deposit: {bonus}", "zh-CN": "{nome}，为您准备了二充彩金：{bonus}", es: "{nome}, preparamos un bono para su segundo depósito: {bonus}" } },
      ],
    },
  },
  {
    key: "esfriou_morno",
    name: { "pt-BR": "Esfriou: virou Morno", en: "Cooling: became Warm", "zh-CN": "降温：变为温", es: "Se enfrió: pasó a Tibio" },
    description: { "pt-BR": "Mensagem de “sentimos sua falta” ao entrar em Morno.", en: "A “we miss you” message when entering Warm.", "zh-CN": "进入“温”时发送“想念您”消息。", es: "Mensaje de “lo extrañamos” al pasar a Tibio." },
    definition: {
      trigger: { type: "temperatura", to: ["morno"] },
      steps: [{ type: "mensagem", body: { "pt-BR": "{nome}, sentimos sua falta! Faz {dias_sem_depositar} dias. Temos novidades para você.", en: "{nome}, we miss you! It's been {dias_sem_depositar} days. We have news for you.", "zh-CN": "{nome}，好久不见！已经 {dias_sem_depositar} 天了，我们有新活动给您。", es: "¡{nome}, lo extrañamos! Hace {dias_sem_depositar} días. Tenemos novedades para usted." } }],
    },
  },
  {
    key: "esfriou_frio",
    name: { "pt-BR": "Esfriou: virou Frio", en: "Cooling: became Cold", "zh-CN": "降温：变为冷", es: "Se enfrió: pasó a Frío" },
    description: { "pt-BR": "Oferta mais forte (ex.: cashback) ao entrar em Frio.", en: "A stronger offer (e.g. cashback) when entering Cold.", "zh-CN": "进入“冷”时发送更强的优惠（如返水）。", es: "Oferta más fuerte (ej.: cashback) al pasar a Frío." },
    definition: {
      trigger: { type: "temperatura", to: ["frio"] },
      steps: [{ type: "mensagem", body: { "pt-BR": "{nome}, liberamos para você: {bonus}. Válido por tempo limitado.", en: "{nome}, unlocked for you: {bonus}. Limited time.", "zh-CN": "{nome}，专属优惠已开放：{bonus}，限时有效。", es: "{nome}, liberamos para usted: {bonus}. Válido por tiempo limitado." } }],
    },
  },
  {
    key: "congelado_resgate",
    name: { "pt-BR": "Resgate: virou Congelado", en: "Win-back: became Frozen", "zh-CN": "召回：变为沉睡", es: "Rescate: pasó a Congelado" },
    description: { "pt-BR": "Campanha de resgate ao entrar em Congelado.", en: "Win-back message when entering Frozen.", "zh-CN": "进入“沉睡”时发送召回消息。", es: "Campaña de rescate al pasar a Congelado." },
    definition: {
      trigger: { type: "temperatura", to: ["congelado"] },
      steps: [{ type: "mensagem", body: { "pt-BR": "{nome}, faz tempo! Volte quando quiser — sua conta continua ativa.", en: "{nome}, it's been a while! Come back any time — your account is still active.", "zh-CN": "{nome}，好久不见！您的账户依然有效，欢迎随时回来。", es: "¡{nome}, hace tiempo! Vuelva cuando quiera — su cuenta sigue activa." } }],
    },
  },
  {
    key: "pegando_fogo_vip",
    name: { "pt-BR": "Pegando fogo: atenção VIP", en: "On fire: VIP attention", "zh-CN": "火爆：VIP 关注", es: "En llamas: atención VIP" },
    description: { "pt-BR": "Cria tarefa para o atendente dar atenção especial.", en: "Creates a task for the agent to give special attention.", "zh-CN": "为客服创建任务，提供专属关注。", es: "Crea una tarea para que el agente dé atención especial." },
    definition: { trigger: { type: "temperatura", to: ["pegando_fogo"] }, steps: [{ type: "tarefa", title: "Atenção VIP: jogador pegando fogo", dueMinutes: 2 * H }] },
  },
  {
    key: "ritmo_atrasado",
    name: { "pt-BR": "Jogador atrasado no próprio ritmo", en: "Player behind their own rhythm", "zh-CN": "会员未按习惯充值", es: "Jugador atrasado en su propio ritmo" },
    description: { "pt-BR": "Lembrete quando passa do intervalo habitual entre depósitos.", en: "Reminder when past their usual deposit interval.", "zh-CN": "超过平时的充值间隔时发送提醒。", es: "Recordatorio cuando pasa del intervalo habitual entre depósitos." },
    definition: {
      trigger: { type: "ritmo_atrasado" },
      steps: [{ type: "mensagem", body: { "pt-BR": "{nome}, tudo certo por aí? Estamos com novidades hoje.", en: "{nome}, all good? We have news today.", "zh-CN": "{nome}，一切还好吗？今天有新活动。", es: "{nome}, ¿todo bien por ahí? Hoy tenemos novedades." } }],
    },
  },
  {
    key: "saque_pago",
    name: { "pt-BR": "Saque pago (confiança)", en: "Withdrawal paid (trust)", "zh-CN": "出款成功（信任）", es: "Retiro pagado (confianza)" },
    description: { "pt-BR": "Mensagem informativa confirmando o saque. Não é oferta.", en: "Informational message confirming the withdrawal. Not an offer.", "zh-CN": "通知出款成功的消息，非营销优惠。", es: "Mensaje informativo que confirma el retiro. No es una oferta." },
    definition: {
      trigger: { type: "saque_pago" },
      steps: [{ type: "mensagem", informational: true, body: { "pt-BR": "{nome}, seu saque foi pago. Obrigado pela confiança!", en: "{nome}, your withdrawal has been paid. Thank you for your trust!", "zh-CN": "{nome}，您的出款已到账，感谢信任！", es: "{nome}, su retiro fue pagado. ¡Gracias por su confianza!" } }],
    },
  },
];

export const LIBRARY_DELAY_EXAMPLE = D;
