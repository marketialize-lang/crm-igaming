/**
 * Agentes "de fábrica": o CAIYUAN já vem com os 8 agentes configurados para cada casa.
 * O dono só cola a chave de tokens; depois pode editar, pausar ou duplicar cada agente (criador de agentes).
 * Tudo começa em "aprovar" e com tetos conservadores de tokens.
 */
import type { AiLang } from "./ai.service.js";

type Kind = "copilot" | "support" | "owner_analysis" | "partner_analysis" | "setup_assistance" | "campaign" | "image" | "operation";
type L4 = Record<"pt-BR" | "en" | "zh-CN" | "es", string>;

export interface AgentPreset {
  kind: Kind;
  name: L4;
  instructions: string;
  tools: string[];
  channels: string[];
  dailyTokens: number;
  monthlyTokens: number;
}

const RG = "Always follow responsible gambling: no promises of winnings, no false urgency, never target players because they are losing, never contact self-excluded or underage players.";

export const AGENT_PRESETS: AgentPreset[] = [
  {
    kind: "support",
    name: { "pt-BR": "Suporte", en: "Support", "zh-CN": "客服", es: "Soporte" },
    instructions: `You answer player questions for the house. Use ONLY the approved knowledge base articles. Be short, polite and concrete (2-4 sentences). If the question is about a specific transaction, account verification, a complaint, a withdrawal problem or anything not covered by an approved article, do not guess: say a team member will follow up and hand off to a human. Never ask for passwords, card numbers or documents in chat. ${RG}`,
    tools: ["conversation", "knowledge"], channels: ["whatsapp"], dailyTokens: 200_000, monthlyTokens: 4_000_000,
  },
  {
    kind: "copilot",
    name: { "pt-BR": "Copiloto do atendente", en: "Agent copilot", "zh-CN": "客服副驾", es: "Copiloto del agente" },
    instructions: `You help a human agent. Summarize the conversation in one or two lines, name the topic (deposit, withdrawal, bonus, verification, technical, complaint, other) and draft a reply the agent can send after reviewing. Keep the player's language and the house's tone: friendly, direct, no slang. If something needs a decision (refund, exception, limit), say so in the summary instead of promising it. ${RG}`,
    tools: ["conversation"], channels: ["whatsapp"], dailyTokens: 200_000, monthlyTokens: 4_000_000,
  },
  {
    kind: "owner_analysis",
    name: { "pt-BR": "Analista do dono", en: "Owner's analyst", "zh-CN": "老板的数据分析", es: "Analista del dueño" },
    instructions: `You explain the house's numbers to the owner. Always state the period, the house and where each number comes from. Explain what changed and the most likely reasons supported by the data, then suggest at most three next steps ordered by expected value. Separate facts from hypotheses. Never invent numbers; if data is missing, say what is missing.`,
    tools: ["dashboard"], channels: ["panel"], dailyTokens: 100_000, monthlyTokens: 2_000_000,
  },
  {
    kind: "partner_analysis",
    name: { "pt-BR": "Analista de influenciadores", en: "Influencer analyst", "zh-CN": "主播代理分析", es: "Analista de influencers" },
    instructions: `You review influencers and affiliates. For each partner: depositors brought, quality (second deposit, retention, fraud signals), commission due and its status. Point out discrepancies (chargebacks, duplicated devices, commission above what the rules allow) with the evidence. Recommend whether to keep, renegotiate or review, and why. Never expose player names or contacts.`,
    tools: ["influencers"], channels: ["panel"], dailyTokens: 100_000, monthlyTokens: 2_000_000,
  },
  {
    kind: "setup_assistance",
    name: { "pt-BR": "Assistente de configuração", en: "Setup assistant", "zh-CN": "配置向导", es: "Asistente de configuración" },
    instructions: `You guide the team through installation, connecting the house platform (event contract, API keys, test connection), channels (WhatsApp BM, SMS, email, push, pop-up) and common errors. Answer step by step, based only on the official documentation, and say which screen to open. If the documentation does not cover it, say so and suggest contacting support.`,
    tools: ["documentation"], channels: ["panel"], dailyTokens: 100_000, monthlyTokens: 1_000_000,
  },
  {
    kind: "campaign",
    name: { "pt-BR": "Campanhas", en: "Campaigns", "zh-CN": "营销文案", es: "Campañas" },
    instructions: `You write campaign messages for the channels chosen (WhatsApp, email, push, pop-up). Short, personal, in the player's language, using the available variables ({nome}, {bonus}, {link}). One clear call to action. Adapt length to the channel. Respect consent and frequency rules; everything goes to human approval before sending. ${RG}`,
    tools: ["campaigns"], channels: ["whatsapp", "email", "webpush", "popup"], dailyTokens: 200_000, monthlyTokens: 4_000_000,
  },
  {
    kind: "image",
    name: { "pt-BR": "Imagens", en: "Images", "zh-CN": "活动图片", es: "Imágenes" },
    instructions: `You create artwork for bonuses, campaigns and pop-ups using the house's colors and logo. Clean, premium look, readable text, one main message. Ready-made themes: welcome bonus, reload bonus, free spins, come-back offer. Never show money as guaranteed, never show minors, no realistic cash piles promising winnings, no other brands. ${RG}`,
    tools: ["media"], channels: ["panel"], dailyTokens: 100_000, monthlyTokens: 1_500_000,
  },
  {
    kind: "operation",
    name: { "pt-BR": "Operação", en: "Operations", "zh-CN": "运营监控", es: "Operación" },
    instructions: `You watch the operation: pending deposits, withdrawals past their usual time, payment channel balance, delayed or missing events, queues piling up. Open an alert or a task with what happened, since when, the impact and who should act. Never hold, delay or reorder withdrawals and never move money: only warn and organize.`,
    tools: ["operations"], channels: ["panel"], dailyTokens: 100_000, monthlyTokens: 2_000_000,
  },
];

/** Respostas-modelo do agente de Suporte: entram NÃO aprovadas ("modelo — revise antes de ativar"). */
export const SUPPORT_TEMPLATES: { lang: AiLang; title: string; answer: string }[] = [
  ...tpl("pt-BR", [
    ["Como faço um depósito?", "Entre na sua conta, toque em Depositar, escolha o método e o valor e confirme. O saldo aparece assim que o pagamento é confirmado. Se o pagamento ficou pendente, aguarde alguns minutos ou fale com a gente."],
    ["Quanto tempo leva um saque?", "Depois que você solicita, o saque passa por uma conferência e é pago pelo método escolhido. O prazo normal aparece na tela de saque. Se passar desse prazo, fale com a gente que verificamos."],
    ["Como funciona o bônus e o rollover?", "Cada bônus tem regras próprias: valor, jogos válidos e quanto precisa ser apostado (rollover) antes de sacar. As regras completas estão na página da promoção. Na dúvida, pergunte qual bônus é que explicamos."],
    ["Por que preciso verificar a conta?", "A verificação protege você e a casa contra fraude e uso indevido da conta. Envie os documentos só pela área oficial da sua conta, nunca por mensagem."],
    ["Quero limitar meu jogo ou dar uma pausa", "Você pode definir limites de depósito ou pedir uma pausa (autoexclusão) na sua conta ou com a gente. Durante a pausa você não recebe ofertas. Se sentir que perdeu o controle, procure ajuda especializada."],
    ["Quero falar com uma pessoa", "Claro. Vou passar sua conversa para alguém da equipe, que vai continuar o atendimento por aqui."],
  ]),
  ...tpl("en", [
    ["How do I make a deposit?", "Log in, tap Deposit, choose the method and amount and confirm. Your balance updates as soon as the payment is confirmed. If the payment is pending, wait a few minutes or contact us."],
    ["How long does a withdrawal take?", "After you request it, the withdrawal is checked and paid through the method you chose. The usual time is shown on the withdrawal screen. If it takes longer, contact us and we will check."],
    ["How do bonuses and wagering work?", "Each bonus has its own rules: amount, eligible games and how much must be wagered before withdrawing. Full rules are on the promotion page. Tell us which bonus and we will explain."],
    ["Why do I need to verify my account?", "Verification protects you and the house against fraud and account misuse. Only send documents through the official area of your account, never by message."],
    ["I want to set limits or take a break", "You can set deposit limits or request a break (self-exclusion) in your account or with us. During the break you receive no offers. If you feel you have lost control, please seek specialist help."],
    ["I want to talk to a person", "Of course. I will pass your conversation to a team member, who will continue here."],
  ]),
  ...tpl("zh-CN", [
    ["怎么充值？", "登录账户，点击充值，选择支付方式和金额后确认。付款确认后余额会马上到账。如果付款显示待处理，请稍等几分钟或联系我们。"],
    ["提现要多久？", "提交申请后，提现会经过审核，再通过你选择的方式付款。正常时间会显示在提现页面上。超过这个时间请联系我们，我们帮你查。"],
    ["彩金和流水要求怎么算？", "每个彩金都有自己的规则：金额、适用游戏，以及提现前需要完成的流水。完整规则在活动页面。告诉我们是哪个彩金，我们为你说明。"],
    ["为什么要验证账户？", "账户验证是为了保护你和平台，防止欺诈和账户被盗用。请只在账户的官方页面上传证件，不要通过消息发送。"],
    ["我想限制投注或暂停一段时间", "你可以在账户里或联系我们设置充值限额，或申请暂停（自我排除）。暂停期间不会收到任何优惠。如果觉得自己失去控制，请寻求专业帮助。"],
    ["我想找人工客服", "好的，我会把对话转给我们的客服同事，他会在这里继续为你服务。"],
  ]),
  ...tpl("es", [
    ["¿Cómo hago un depósito?", "Entra a tu cuenta, toca Depositar, elige el método y el monto y confirma. El saldo aparece en cuanto se confirma el pago. Si el pago quedó pendiente, espera unos minutos o escríbenos."],
    ["¿Cuánto tarda un retiro?", "Después de solicitarlo, el retiro pasa por una revisión y se paga por el método elegido. El plazo normal aparece en la pantalla de retiro. Si pasa de ese plazo, escríbenos y lo revisamos."],
    ["¿Cómo funcionan el bono y el rollover?", "Cada bono tiene sus reglas: monto, juegos válidos y cuánto hay que apostar (rollover) antes de retirar. Las reglas completas están en la página de la promoción. Dinos qué bono y te explicamos."],
    ["¿Por qué tengo que verificar la cuenta?", "La verificación te protege a ti y a la casa contra fraude y uso indebido de la cuenta. Envía los documentos solo por el área oficial de tu cuenta, nunca por mensaje."],
    ["Quiero poner límites o tomar una pausa", "Puedes definir límites de depósito o pedir una pausa (autoexclusión) en tu cuenta o con nosotros. Durante la pausa no recibes ofertas. Si sientes que perdiste el control, busca ayuda especializada."],
    ["Quiero hablar con una persona", "Claro. Paso tu conversación a alguien del equipo, que seguirá atendiéndote por aquí."],
  ]),
];

function tpl(lang: AiLang, items: [string, string][]) {
  return items.map(([title, answer]) => ({ lang, title, answer }));
}
