"use client";
/**
 * Extensoes do mock (NEXT_PUBLIC_USE_MOCKS=1): teste gratis de 7 dias, licenca e telas da Fase 2.
 * Recebe o estado do mock principal por parametro (sem import circular).
 */
import type { Brand, PlayerCard, SessionUser, Temperature } from "@crm/shared/browser";
import {
  ApiRequestError,
  type AutomationState,
  type Bonus,
  type Campaign,
  type Conversation,
  type ConversationMessage,
  type DataSource,
  type Journey,
  type JourneyTemplate,
  type LicenseStatus,
  type MessageTemplate,
  type SignupInput,
  type Team,
  type TeamKind,
  type WaAccount,
  PREMIUM_MODULES,
  type VendorTrial,
} from "./types";

type Ext = Pick<
  DataSource,
  | "changePassword"
  | "signup"
  | "verifySignup"
  | "resendSignupCode"
  | "license"
  | "uploadLicense"
  | "listWaAccounts"
  | "createWaAccount"
  | "updateWaAccount"
  | "waAccountAction"
  | "waQr"
  | "listTemplates"
  | "saveTemplate"
  | "listBonuses"
  | "saveBonus"
  | "listJourneys"
  | "journeyLibrary"
  | "saveJourney"
  | "setJourneyStatus"
  | "automationState"
  | "setPauseAll"
  | "listCampaigns"
  | "estimateAudience"
  | "createCampaign"
  | "listConversations"
  | "conversationMessages"
  | "playerConversation"
  | "sendMessage"
  | "assignConversation"
  | "listTeams"
  | "updateTeam"
  | "transferPortfolio"
  | "createTeam"
  | "setTeamMembers"
  | "listAgents"
  | "markConversationRead"
  | "twoFactorSetup"
  | "twoFactorEnable"
  | "twoFactorDisable"
  | "vendorTrials"
  | "vendorExtendTrial"
  | "vendorPurgeTrial"
  | "vendorLeadsCsv"
  | "productOwnerAccess"
  | "productOwnerOverview"
  | "productOwnerCreateSale"
  | "productOwnerTransition"
>;

export interface MockCtx {
  brands: Brand[];
  agents: { id: string; name: string }[];
  /** Cartoes atuais dos jogadores (para conversas e audiencias). */
  cards: () => PlayerCard[];
  getMe: () => SessionUser;
  setSession: (u: SessionUser) => void;
  ensureSeed: () => void;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
const wait = (ms = 140) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const id = (p: string) => `${p}_${(++n).toString(36)}${Date.now().toString(36).slice(-4)}`;
const iso = (t: number) => new Date(t).toISOString();

// ---------- licenca / teste gratis ----------
const PLAN_KEY = "crm_mock_plan";
const TRIAL_START_KEY = "crm_mock_trial_start";
function planState(): { plan: LicenseStatus["plan"]; start: number } {
  if (typeof window === "undefined") return { plan: "trial", start: Date.now() - 2 * DAY };
  // ?plan=trial|expired|licensed (demonstracao e screenshots)
  const q = new URLSearchParams(window.location.search).get("plan");
  if (q === "trial" || q === "expired" || q === "licensed") localStorage.setItem(PLAN_KEY, q);
  const plan = (localStorage.getItem(PLAN_KEY) as LicenseStatus["plan"] | null) ?? "trial";
  const start = Number(localStorage.getItem(TRIAL_START_KEY) ?? Date.now() - 2 * DAY);
  return { plan, start };
}
const ALL_MODULES = [...PREMIUM_MODULES];

function licenseStatus(brandsUsed: number): LicenseStatus {
  const { plan, start } = planState();
  const ends = start + 7 * DAY;
  const daysLeft = Math.max(0, Math.ceil((ends - Date.now()) / DAY));
  const base = {
    brandsUsed,
    sales: { email: "vendas@crm.example", whatsapp: "+5511999990000", url: "https://crm.example/comprar" },
  };
  if (plan === "licensed")
    return { ...base, plan, trialEndsAt: null, daysLeft: null, readOnly: false, brandsLimit: null, modules: ALL_MODULES.map((k) => ({ key: k, active: true })), validUntil: null, licensee: "Golden Group Ltd.", licenseId: "LIC-2026-00017" };
  if (plan === "expired")
    return { ...base, plan, trialEndsAt: iso(Date.now() - DAY), daysLeft: 0, readOnly: true, brandsLimit: 3, modules: ALL_MODULES.map((k) => ({ key: k, active: true })), validUntil: iso(Date.now() - DAY), licensee: null, licenseId: null, purgeAt: iso(Date.now() + 6 * DAY) };
  return { ...base, plan, trialEndsAt: iso(ends), daysLeft: Math.max(1, daysLeft), readOnly: false, brandsLimit: 3, modules: ALL_MODULES.map((k) => ({ key: k, active: true })), validUntil: iso(ends), licensee: null, licenseId: null, purgeAt: null };
}

// QR ficticio (so demonstracao): padrao em SVG, nao e um QR valido.
let qrSeed = Date.now();
function fakeQr(seed: string): string {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const N = 29;
  let cells = "";
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const finder = (x < 7 && y < 7) || (x >= N - 7 && y < 7) || (x < 7 && y >= N - 7);
      let on: boolean;
      if (finder) {
        const fx = x >= N - 7 ? x - (N - 7) : x;
        const fy = y >= N - 7 ? y - (N - 7) : y;
        on = fx === 0 || fx === 6 || fy === 0 || fy === 6 || (fx >= 2 && fx <= 4 && fy >= 2 && fy <= 4);
      } else {
        h = Math.imul(h ^ (x * 31 + y), 16777619);
        on = (h >>> 7) % 2 === 0;
      }
      if (on) cells += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
    }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${N + 4} ${N + 4}" shape-rendering="crispEdges"><rect x="-2" y="-2" width="${N + 4}" height="${N + 4}" fill="#fff"/><g fill="#000">${cells}</g></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

let pendingSignup: (SignupInput & { code: string }) | null = null;

// ---------- WhatsApp, modelos, bonus ----------
function seedWa(brands: Brand[], agents: { id: string }[]): WaAccount[] {
  const out: WaAccount[] = [];
  const dial: Record<string, string> = { BRL: "+5511", PHP: "+63917", MXN: "+5255", USD: "+1305" };
  brands.forEach((b, i) => {
    const pre = dial[b.settings.currency] ?? "+1";
    out.push({
      id: id("wa"), brandId: b.id, provider: "cloud", label: `${b.name} · Oficial`, phoneNumber: `${pre}4000${100 + i}`, enabled: true, dailyLimit: 1000, agentIds: [agents[0]!.id],
      status: "connected", health: { sentToday: 412 - i * 90, deliveredRate: 0.97, readRate: 0.71, replyRate: 0.14, quality: i === 2 ? "yellow" : "green", tier: i === 0 ? "TIER_10K" : "TIER_2K", lastError: null }, riskAcceptedAt: null, createdAt: iso(Date.now() - (60 - i * 10) * DAY),
    });
    out.push({
      id: id("wa"), brandId: b.id, provider: "simulated", label: `${b.name} · Atendimento`, phoneNumber: `${pre}4000${200 + i}`, enabled: true, dailyLimit: 250, agentIds: agents.slice(1).map((a) => a.id),
      status: i === 1 ? "restricted" : "connected", health: { sentToday: 96 + i * 12, deliveredRate: 0.95, readRate: 0.66, replyRate: 0.21, quality: i === 1 ? "red" : "green", tier: null, lastError: i === 1 ? "Número restringido pela Meta — marketing da casa pausado" : null }, riskAcceptedAt: null, createdAt: iso(Date.now() - 20 * DAY),
    });
  });
  if (brands[0])
    out.push({
      id: id("wa"), brandId: brands[0].id, provider: "plugin:whatsapp-qr", label: `${brands[0].name} · VIP (QR)`, phoneNumber: "+5511400030" + "0", enabled: true, dailyLimit: 200, agentIds: [agents[0]!.id],
      status: "pending", health: { sentToday: 0, deliveredRate: null, readRate: null, replyRate: null, quality: null, tier: null, lastError: null }, riskAcceptedAt: iso(Date.now() - 3 * HOUR), createdAt: iso(Date.now() - 3 * HOUR),
    });
  return out;
}

const TEMPLATES: MessageTemplate[] = [
  {
    id: "tpl_welcome", brandId: null, name: "boas_vindas", category: "marketing", status: "approved",
    bodies: {
      "pt-BR": "Oi {nome}! Bem-vindo à {casa}. Seu bônus de 1º depósito está esperando: {bonus}. Use o código {codigo_bonus}.",
      en: "Hi {nome}! Welcome to {casa}. Your first-deposit bonus is waiting: {bonus}. Use code {codigo_bonus}.",
      "zh-CN": "{nome}您好!欢迎来到{casa}。您的首充彩金已备好:{bonus},优惠码 {codigo_bonus}。",
      es: "¡Hola {nome}! Bienvenido a {casa}. Su bono de primer depósito lo está esperando: {bonus}. Use el código {codigo_bonus}.",
    },
    media: { type: "image", url: "https://picsum.photos/seed/welcome/600/300" }, updatedAt: iso(Date.now() - 9 * DAY),
  },
  {
    id: "tpl_pending", brandId: null, name: "deposito_pendente", category: "utility", status: "approved",
    bodies: {
      "pt-BR": "{nome}, vimos que seu depósito ficou pendente. Precisa de ajuda para concluir? É só responder aqui.",
      en: "{nome}, your deposit is still pending. Need help finishing it? Just reply here.",
      "zh-CN": "{nome},您的充值订单尚未完成。需要帮助吗?直接回复即可。",
      es: "{nome}, su depósito quedó pendiente. ¿Necesita ayuda para completarlo? Solo responda aquí.",
    },
    media: null, updatedAt: iso(Date.now() - 6 * DAY),
  },
  {
    id: "tpl_miss", brandId: null, name: "sentimos_sua_falta", category: "marketing", status: "approved",
    bodies: {
      "pt-BR": "{nome}, faz {dias_sem_depositar} dias que você não aparece. Separamos {bonus} para a sua volta.",
      en: "{nome}, it's been {dias_sem_depositar} days. We saved {bonus} for your comeback.",
      "zh-CN": "{nome},您已经 {dias_sem_depositar} 天没来了,我们为您准备了 {bonus}。",
      es: "{nome}, hace {dias_sem_depositar} días que no aparece. Reservamos {bonus} para su regreso.",
    },
    media: null, updatedAt: iso(Date.now() - 3 * DAY),
  },
  {
    id: "tpl_second", brandId: null, name: "segundo_deposito", category: "marketing", status: "pending",
    bodies: { "pt-BR": "{nome}, o 2º depósito tem {bonus} hoje. Código {codigo_bonus}.", en: "{nome}, your 2nd deposit gets {bonus} today. Code {codigo_bonus}." },
    media: null, updatedAt: iso(Date.now() - DAY),
  },
  {
    id: "tpl_paid", brandId: null, name: "saque_pago", category: "utility", status: "local",
    bodies: { "pt-BR": "{nome}, seu saque foi pago. Obrigado por jogar na {casa}!", en: "{nome}, your withdrawal has been paid. Thanks for playing at {casa}!", "zh-CN": "{nome},您的出款已到账,感谢您选择{casa}!", es: "{nome}, su retiro fue pagado. ¡Gracias por jugar en {casa}!" },
    media: null, updatedAt: iso(Date.now() - 2 * HOUR),
  },
];

function seedBonuses(brands: Brand[]): Bonus[] {
  const sym: Record<string, string> = { BRL: "R$", PHP: "₱", MXN: "MX$", USD: "US$" };
  return brands.flatMap((b, i) => {
    const s = sym[b.settings.currency] ?? b.settings.currency;
    return [
      { id: id("bn"), brandId: b.id, name: "1º depósito 100%", type: "deposit" as const, value: "100%", code: `BEMVINDO${i + 1}`, validUntil: iso(Date.now() + 30 * DAY), rules: "Depósito mínimo " + s + " 20. Rollover 10x.", active: true, stats: { offered: 1840 - i * 300, depositedAfter: 612 - i * 90, revenueBase: String(18400 - i * 3100) } },
      { id: id("bn"), brandId: b.id, name: "Cashback 10% semanal", type: "cashback" as const, value: "10%", code: `CASH${i + 1}`, validUntil: null, rules: "Sobre perdas líquidas da semana. Teto " + s + " 500.", active: true, stats: { offered: 920 - i * 100, depositedAfter: 301 - i * 40, revenueBase: String(9600 - i * 1200) } },
      { id: id("bn"), brandId: b.id, name: "50 rodadas grátis", type: "free_spins" as const, value: "50 rodadas", code: `GIROS${i + 1}`, validUntil: iso(Date.now() + 7 * DAY), rules: "Jogo selecionado. Ganhos com rollover 30x.", active: i !== 2, stats: { offered: 410, depositedAfter: 88, revenueBase: String(2100 - i * 300) } },
    ];
  });
}

// ---------- reguas ----------
const L = (pt: string, en: string, zh: string) => ({ "pt-BR": pt, en, "zh-CN": zh });
const LIBRARY: JourneyTemplate[] = [
  {
    key: "boas_vindas_sem_deposito",
    name: L("Boas-vindas: cadastrou e não depositou", "Welcome: registered, no deposit", "欢迎：注册未充值"),
    description: L("10 min depois do cadastro, mensagem de boas-vindas; se em 24h não depositar, oferta de 1º depósito.", "10 min after sign-up a welcome message; if no deposit in 24h, a first-deposit offer.", "注册 10 分钟后发送欢迎消息；24 小时内未首充则发送首充优惠。"),
    definition: { trigger: { type: "cadastro" }, steps: [
      { type: "esperar", minutes: 10 }, { type: "condicao", check: { type: "sem_deposito_desde_entrada" } },
      { type: "mensagem", body: L("Oi {nome}, seja bem-vindo! Qualquer dúvida para fazer seu primeiro depósito, é só responder aqui.", "Hi {nome}, welcome! If you need help with your first deposit, just reply here.", "{nome} 您好，欢迎加入！首充有任何问题，直接回复即可。") },
      { type: "esperar", minutes: 1440 }, { type: "condicao", check: { type: "sem_deposito_desde_entrada" } },
      { type: "mensagem", body: L("{nome}, seu bônus de 1º depósito está esperando: {bonus}. Código {codigo_bonus}.", "{nome}, your first-deposit bonus is waiting: {bonus}. Code {codigo_bonus}.", "{nome}，您的首充彩金已备好：{bonus}，优惠码 {codigo_bonus}。") },
      { type: "atribuir", mode: "roleta", queue: "conversao" },
    ] },
  },
  {
    key: "deposito_pendente",
    name: L("Depósito pendente", "Pending deposit", "待支付订单"),
    description: L("10 min depois de um depósito que não foi pago, oferece ajuda (sem bônus).", "10 min after an unpaid deposit, offers help (no bonus).", "订单未支付 10 分钟后主动提供帮助（不送彩金）。"),
    definition: { trigger: { type: "deposito_iniciado" }, steps: [
      { type: "esperar", minutes: 10 }, { type: "condicao", check: { type: "deposito_pendente" } },
      { type: "mensagem", body: L("{nome}, vimos que seu depósito ficou pendente. Precisa de ajuda? É só responder.", "{nome}, your deposit is still pending. Need help? Just reply.", "{nome}，您的充值订单尚未完成，需要帮助吗？直接回复即可。"), informational: true },
    ] },
  },
  {
    key: "segundo_deposito",
    name: L("Segundo depósito", "Second deposit", "二充"),
    description: L("Dois dias após o 1º depósito, incentiva o 2º — onde mais jogadores se perdem.", "Two days after the first deposit, encourages the second.", "首充两天后鼓励二充。"),
    definition: { trigger: { type: "primeiro_deposito" }, steps: [
      { type: "esperar", minutes: 2880 }, { type: "condicao", check: { type: "depositos_no_maximo", n: 1 } },
      { type: "mensagem", body: L("{nome}, o 2º depósito hoje tem {bonus}.", "{nome}, your 2nd deposit today gets {bonus}.", "{nome}，今天二充可享 {bonus}。") },
    ] },
  },
  {
    key: "esfriando",
    name: L("Esfriando (morno/frio)", "Cooling down (warm/cold)", "降温（温/冷）"),
    description: L("Quando o jogador esfria, oferta de volta e tarefa de ligação se nada mudar em 3 dias.", "When a player cools down, a comeback offer and a call task if nothing changes in 3 days.", "会员降温时发送回归优惠，3 天无变化则创建电话任务。"),
    definition: { trigger: { type: "temperatura", to: ["morno", "frio"] }, steps: [
      { type: "mensagem", body: L("{nome}, faz {dias_sem_depositar} dias que você não aparece. Separamos {bonus} para a sua volta.", "{nome}, it's been {dias_sem_depositar} days. We saved {bonus} for your comeback.", "{nome}，您已经 {dias_sem_depositar} 天没来了，我们为您准备了 {bonus}。") },
      { type: "esperar", minutes: 4320 }, { type: "condicao", check: { type: "temperatura_em", values: ["morno", "frio"] } },
      { type: "tarefa", title: "Ligar para o jogador" }, { type: "tag", add: ["resgate"] },
    ] },
  },
  {
    key: "fora_do_ritmo",
    name: L("Fora do ritmo", "Off rhythm", "超出充值节奏"),
    description: L("Quando passa do intervalo de sempre entre depósitos, lembra com uma oferta.", "When the player passes their usual time between deposits, a reminder with an offer.", "超过平时的充值间隔时，用优惠提醒。"),
    definition: { trigger: { type: "ritmo_atrasado" }, steps: [{ type: "esperar", minutes: 60 }, { type: "mensagem", body: L("{nome}, sentimos sua falta! Hoje tem {bonus}.", "{nome}, we miss you! Today: {bonus}.", "{nome}，想您了！今天有 {bonus}。") }] },
  },
  {
    key: "saque_pago",
    name: L("Saque pago", "Withdrawal paid", "出款成功"),
    description: L("Avisa que o saque caiu: aumenta a confiança e o redepósito.", "Confirms the withdrawal landed: builds trust and redeposits.", "通知出款到账：提升信任和复充。"),
    definition: { trigger: { type: "saque_pago" }, steps: [{ type: "mensagem", body: L("{nome}, seu saque foi pago. Obrigado por jogar na {casa}!", "{nome}, your withdrawal has been paid. Thanks for playing at {casa}!", "{nome}，您的出款已到账，感谢您选择{casa}！"), informational: true }] },
  },
];

function seedJourneys(brands: Brand[], by: string): Journey[] {
  const b = brands[0]!;
  return LIBRARY.slice(0, 5).map((l, i) => ({
    id: id("jr"), brandId: b.id, name: l.name["pt-BR"]!, status: i === 4 ? "paused" : "active", definition: structuredClone(l.definition), version: 1 + (i % 3),
    versions: Array.from({ length: 1 + (i % 3) }, (_, v) => ({ version: v + 1, at: iso(Date.now() - (10 - v * 3) * DAY), by })),
    stats: { entered: 2400 - i * 380, running: 120 - i * 15, completed: 1800 - i * 300, converted: 520 - i * 70, revenueBase: String(14200 - i * 2100) }, libraryKey: l.key, updatedAt: iso(Date.now() - i * DAY),
  }));
}

// ---------- campanhas ----------
function seedCampaigns(brands: Brand[]): Campaign[] {
  const b = brands[0]!;
  return [
    { id: id("cp"), brandId: b.id, name: "Resgate Frio · Black Friday", status: "done", audience: { temperatures: ["frio"], size: 1820 }, templateId: "tpl_miss", bonusId: null, controlPct: 10, scheduledAt: iso(Date.now() - 4 * DAY), createdAt: iso(Date.now() - 5 * DAY),
      report: { targeted: 1638, control: 182, sent: 1612, delivered: 1590, read: 1102, clicked: 388, deposited: 214, depositedTestPct: 13.1, depositedControlPct: 4.4, revenueBase: "12940.50", upliftPp: 8.7, incrementalBase: "8590.20", windowDays: 7 } },
    { id: id("cp"), brandId: b.id, name: "Morno → 2º depósito", status: "running", audience: { temperatures: ["morno"], size: 640 }, templateId: "tpl_second", bonusId: null, controlPct: 10, scheduledAt: iso(Date.now() - 3 * HOUR), createdAt: iso(Date.now() - DAY),
      report: { targeted: 576, control: 64, sent: 410, delivered: 398, read: 220, clicked: 61, deposited: 33, depositedTestPct: 5.7, depositedControlPct: 3.1, revenueBase: "2210.00", upliftPp: 2.6, incrementalBase: "1003.40", windowDays: 7 } },
    { id: id("cp"), brandId: b.id, name: "Congelados · Ano Novo Chinês", status: "scheduled", audience: { temperatures: ["congelado"], size: 2300 }, templateId: "tpl_miss", bonusId: null, controlPct: 15, scheduledAt: iso(Date.now() + 5 * DAY), createdAt: iso(Date.now() - 2 * HOUR), report: null },
  ];
}

// ---------- equipes e conversas ----------
function seedTeams(brands: Brand[], agents: { id: string; name: string }[]): Team[] {
  const b = brands[0]!;
  return [
    { id: id("tm"), kind: "conversion", name: "转化 · Conversão", routing: "round_robin", languages: ["pt-BR", "zh-CN", "en"], queue: 37, convertedToday: 12, members: [
      { id: agents[2]!.id, name: agents[2]!.name, languages: ["pt-BR", "es"], active: true, portfolio: 180, contactedToday: 42 },
      { id: "u_lin", name: "Lin", languages: ["zh-CN", "en"], active: true, portfolio: 150, contactedToday: 35 },
      { id: "u_priya", name: "Priya", languages: ["hi", "en"], active: false, portfolio: 90, contactedToday: 0 },
    ] },
    { id: id("tm"), kind: "retention", name: "维护 · Manutenção", routing: "round_robin", languages: [], queue: 21, convertedToday: 18, members: [
      { id: agents[0]!.id, name: agents[0]!.name, languages: ["pt-BR", "en"], active: true, portfolio: 240, contactedToday: 28 },
      { id: agents[1]!.id, name: agents[1]!.name, languages: ["zh-CN", "en"], active: true, portfolio: 210, contactedToday: 31 },
    ] },
  ].map((t) => ({ ...t, name: t.name, id: `${t.id}_${b.id.slice(-3)}` })) as Team[];
}

const INBOUND = ["Oi, quero o bônus", "Meu depósito não caiu", "Qual o código?", "Obrigado!", "我想充值", "How do I withdraw?", "SAIR"];
function seedConversations(cards: PlayerCard[], agents: { id: string; name: string }[]) {
  const convs: Conversation[] = [];
  const msgs = new Map<string, ConversationMessage[]>();
  cards.slice(0, 26).forEach((c, i) => {
    const at = Date.now() - i * 37 * 60_000;
    const team: TeamKind = c.depositCount > 0 ? "retention" : "conversion";
    const conv: Conversation = {
      id: id("cv"), brandId: c.brandId, playerId: c.id, playerName: c.name, phoneMasked: c.phoneMasked, temperature: c.temperature, team,
      assignee: i % 4 === 3 ? null : agents[i % agents.length]!, accountLabel: "Oficial", lastMessageAt: iso(at), lastText: INBOUND[i % INBOUND.length]!, unread: i % 3 === 0 ? 1 + (i % 4) : 0, status: i > 22 ? "closed" : "open",
      windowOpenUntil: iso(at + 24 * HOUR), optOut: INBOUND[i % INBOUND.length] === "SAIR",
    };
    convs.push(conv);
    msgs.set(conv.id, [
      { id: id("m"), direction: "out", text: "Oi! Bem-vindo, separamos um bônus para o seu 1º depósito 🎁", at: iso(at - 3 * HOUR), status: "read", author: null, auto: true },
      { id: id("m"), direction: "in", text: conv.lastText!, at: iso(at), status: null, author: null, auto: false, optOut: conv.optOut },
    ]);
  });
  return { convs, msgs };
}

export function mockExtensions(ctx: MockCtx): Ext {
  let wa: WaAccount[] | null = null;
  let bonuses: Bonus[] | null = null;
  let journeys: Journey[] | null = null;
  let campaigns: Campaign[] | null = null;
  let teams: Team[] | null = null;
  let conv: ReturnType<typeof seedConversations> | null = null;
  const templates = [...TEMPLATES];
  const automation = new Map<string, AutomationState>();
  const init = () => {
    ctx.ensureSeed();
    wa ??= seedWa(ctx.brands, ctx.agents);
    bonuses ??= seedBonuses(ctx.brands);
    journeys ??= seedJourneys(ctx.brands, ctx.getMe().name);
    campaigns ??= seedCampaigns(ctx.brands);
    teams ??= seedTeams(ctx.brands, ctx.agents);
    conv ??= seedConversations(ctx.cards(), ctx.agents);
  };
  const byBrand = <T extends { brandId: string | null }>(arr: T[], brandId?: string) => (brandId ? arr.filter((x) => !x.brandId || x.brandId === brandId) : arr);
  const ro = () => {
    if (licenseStatus(ctx.brands.length).readOnly) throw new ApiRequestError(403, "read_only", "Teste expirado: somente leitura");
  };

  return {
    async changePassword(current, next) {
      await wait(300);
      if (next.length < 10) throw new ApiRequestError(400, "weak_password", "A nova senha precisa ter pelo menos 10 caracteres");
      if (next === current) throw new ApiRequestError(400, "same_password", "A nova senha deve ser diferente da atual");
    },

    async signup(input) {
      await wait(500);
      if (!input.acceptTerms || !input.acknowledgeHostedData) throw new ApiRequestError(400, "terms", "Aceite os termos");
      if (input.password.length < 10) throw new ApiRequestError(400, "weak_password", "A senha precisa ter pelo menos 10 caracteres");
      pendingSignup = { ...input, code: String(Math.floor(100000 + Math.random() * 900000)) };
      return { email: input.email, resendInSec: 60, devCode: pendingSignup.code, expiresInMinutes: 15 };
    },
    async verifySignup(input, code) {
      const email = input.email;
      await wait(400);
      if (!pendingSignup || pendingSignup.email !== email || pendingSignup.code !== code.trim()) throw new ApiRequestError(400, "invalid_code", "Código inválido ou expirado");
      const base = ctx.getMe();
      const u: SessionUser = { ...base, name: pendingSignup.name || pendingSignup.company, email, locale: pendingSignup.locale, baseCurrency: pendingSignup.currency };
      localStorage.setItem(PLAN_KEY, "trial");
      localStorage.setItem(TRIAL_START_KEY, String(Date.now()));
      ctx.setSession(u);
      const connect = pendingSignup.dataMode === "connect";
      pendingSignup = null;
      const key = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
      return connect
        ? { user: u, apiKey: { publicKey: `brk_live_${key().slice(0, 24)}`, secret: key() + key(), webhookUrl: `${window.location.origin}/api/v1/events` } }
        : { user: u, sampleEvents: 1240 };
    },
    async resendSignupCode(input) {
      const email = input.email;
      await wait(300);
      if (!pendingSignup || pendingSignup.email !== email) throw new ApiRequestError(400, "no_signup", "Cadastro não encontrado");
      pendingSignup.code = String(Math.floor(100000 + Math.random() * 900000));
      return { email, resendInSec: 60, devCode: pendingSignup.code };
    },
    async license() {
      await wait(80);
      return licenseStatus(ctx.brands.length);
    },
    async uploadLicense(content) {
      await wait(500);
      if (content.trim().length < 20 || !content.includes(".")) throw new ApiRequestError(400, "invalid_license", "Arquivo de licença inválido ou assinatura não confere");
      localStorage.setItem(PLAN_KEY, "licensed");
      return licenseStatus(ctx.brands.length);
    },

    async listWaAccounts(brandId) {
      init();
      await wait();
      return structuredClone(byBrand(wa!, brandId));
    },
    async createWaAccount(input) {
      init();
      ro();
      await wait(400);
      if (input.provider.startsWith("plugin:") && !input.riskAcceptance) throw new ApiRequestError(400, "risk_acceptance_required", "Aceite o termo de risco para usar o conector por QR Code");
      const a: WaAccount = {
        id: id("wa"), brandId: input.brandId, provider: input.provider, label: input.label, phoneNumber: input.phoneNumber, enabled: true, dailyLimit: input.dailyLimit, agentIds: input.agentIds ?? [],
        status: input.provider === "cloud" ? "connected" : "pending", health: { sentToday: 0, deliveredRate: null, readRate: null, replyRate: null, quality: null, tier: null, lastError: null },
        riskAcceptedAt: input.riskAcceptance ? new Date().toISOString() : null, createdAt: new Date().toISOString(),
      };
      wa!.push(a);
      return structuredClone(a);
    },
    async updateWaAccount(aid, patch) {
      init();
      ro();
      const a = wa!.find((x) => x.id === aid);
      if (!a) throw new ApiRequestError(404, "not_found", "Conta não encontrada");
      Object.assign(a, patch);
      return structuredClone(a);
    },

    async waAccountAction(aid, action) {
      init();
      ro();
      await wait(250);
      const a = wa!.find((x) => x.id === aid);
      if (!a) throw new ApiRequestError(404, "not_found", "Conta não encontrada");
      a.status = action === "connect" ? "pending" : "disconnected";
      qrSeed = Date.now();
    },
    async waQr(aid) {
      init();
      await wait(120);
      const a = wa!.find((x) => x.id === aid);
      if (!a || a.status !== "pending" || !a.provider.startsWith("plugin:")) return { image: null, expiresAt: null };
      const slot = Math.floor((Date.now() - qrSeed) / 60_000);
      return { image: fakeQr(aid + slot), expiresAt: iso(qrSeed + (slot + 1) * 60_000) };
    },
    async listTemplates(brandId) {
      await wait();
      return structuredClone(byBrand(templates, brandId));
    },
    async saveTemplate(t) {
      ro();
      await wait(300);
      const existing = t.id ? templates.find((x) => x.id === t.id) : undefined;
      const out: MessageTemplate = { ...(existing ?? { id: id("tpl"), status: t.category === "service" ? "local" : "pending" }), ...t, id: existing?.id ?? id("tpl"), status: existing?.status === "approved" ? "pending" : existing?.status ?? (t.category === "service" ? "local" : "pending"), updatedAt: new Date().toISOString() } as MessageTemplate;
      if (existing) Object.assign(existing, out);
      else templates.unshift(out);
      return structuredClone(out);
    },

    async listBonuses(brandId) {
      init();
      await wait();
      return structuredClone(byBrand(bonuses!, brandId));
    },
    async saveBonus(b) {
      init();
      ro();
      await wait(250);
      const existing = b.id ? bonuses!.find((x) => x.id === b.id) : undefined;
      if (existing) {
        Object.assign(existing, b);
        return structuredClone(existing);
      }
      const nb: Bonus = { ...b, id: id("bn"), stats: { offered: 0, depositedAfter: 0, revenueBase: "0" } };
      bonuses!.unshift(nb);
      return structuredClone(nb);
    },

    async listJourneys(brandId) {
      init();
      await wait();
      return structuredClone(byBrand(journeys!, brandId));
    },
    async journeyLibrary() {
      await wait(60);
      return structuredClone(LIBRARY);
    },
    async saveJourney(j) {
      init();
      ro();
      await wait(250);
      const by = ctx.getMe().name;
      const existing = j.id ? journeys!.find((x) => x.id === j.id) : undefined;
      if (existing) {
        existing.name = j.name;
        existing.definition = structuredClone(j.definition);
        existing.version += 1;
        existing.versions.push({ version: existing.version, at: new Date().toISOString(), by });
        existing.updatedAt = new Date().toISOString();
        return structuredClone(existing);
      }
      const nj: Journey = { id: id("jr"), brandId: j.brandId, name: j.name, status: "draft", definition: structuredClone(j.definition), version: 1, versions: [{ version: 1, at: new Date().toISOString(), by }], stats: { entered: 0, running: 0, completed: 0, converted: 0, revenueBase: "0" }, libraryKey: j.libraryKey ?? null, updatedAt: new Date().toISOString() };
      journeys!.unshift(nj);
      return structuredClone(nj);
    },
    async setJourneyStatus(jid, status) {
      init();
      ro();
      const j = journeys!.find((x) => x.id === jid);
      if (!j) throw new ApiRequestError(404, "not_found", "Régua não encontrada");
      j.status = status;
      return structuredClone(j);
    },
    async automationState(brandId) {
      await wait(60);
      const list = (brandId ? ctx.brands.filter((b) => b.id === brandId) : ctx.brands).map((b) => automation.get(b.id) ?? { brandId: b.id, paused: false, pausedAt: null, pausedBy: null });
      return structuredClone(list);
    },
    async setPauseAll(brandId, paused) {
      ro();
      await wait(200);
      const s: AutomationState = { brandId, paused, pausedAt: paused ? new Date().toISOString() : null, pausedBy: paused ? ctx.getMe().name : null };
      automation.set(brandId, s);
      return s;
    },

    async listCampaigns(brandId) {
      init();
      await wait();
      return structuredClone(byBrand(campaigns!, brandId));
    },
    async estimateAudience({ brandId, temperatures, source }) {
      ctx.ensureSeed();
      await wait(150);
      const size = ctx
        .cards()
        .filter((c) => c.brandId === brandId && (temperatures.length === 0 || temperatures.includes(c.temperature)) && !c.selfExcluded && (!source || c.source.type === source)).length;
      return { size: size * 7 };
    },
    async createCampaign(input) {
      init();
      ro();
      await wait(300);
      const { size } = await this.estimateAudience({ brandId: input.brandId, temperatures: input.temperatures, source: input.source });
      const c: Campaign = { id: id("cp"), brandId: input.brandId, name: input.name, status: input.scheduledAt ? "scheduled" : "running", audience: { temperatures: input.temperatures, source: input.source ?? null, size }, templateId: input.templateId, bonusId: input.bonusId, controlPct: input.controlPct, scheduledAt: input.scheduledAt, createdAt: new Date().toISOString(), report: null };
      campaigns!.unshift(c);
      return structuredClone(c);
    },

    async listConversations({ brandId, team, mine, status, from, to }) {
      init();
      await wait();
      const meId = ctx.getMe().id;
      return structuredClone(
        conv!.convs
          .filter((c) => (!brandId || c.brandId === brandId) && (!team || c.team === team) && (!status || c.status === status) && (!mine || c.assignee?.id === meId || c.assignee === null) && (!from || c.lastMessageAt >= from) && (!to || c.lastMessageAt <= to))
          .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt)),
      );
    },
    async conversationMessages(cid) {
      init();
      await wait(80);
      const c = conv!.convs.find((x) => x.id === cid);
      if (c) c.unread = 0;
      return structuredClone(conv!.msgs.get(cid) ?? []);
    },
    async playerConversation(playerId) {
      init();
      await wait(80);
      let c = conv!.convs.find((x) => x.playerId === playerId) ?? null;
      // Demonstracao: todo jogador com consentimento recebeu a mensagem automatica de boas-vindas (janela de 24h fechada).
      const card = c ? null : ctx.cards().find((x) => x.id === playerId);
      if (card) {
        const at = Date.parse(card.registeredAt ?? new Date().toISOString()) + 10 * 60_000;
        c = { id: id("cv"), brandId: card.brandId, playerId: card.id, playerName: card.name, phoneMasked: card.phoneMasked, temperature: card.temperature, team: card.depositCount > 0 ? "retention" : "conversion", assignee: null, accountLabel: "Oficial", lastMessageAt: iso(at), lastText: "Oi! Bem-vindo, separamos um bônus para o seu 1º depósito 🎁", unread: 0, status: "open", windowOpenUntil: null, optOut: false };
        conv!.convs.push(c);
        conv!.msgs.set(c.id, [{ id: id("m"), direction: "out", text: c.lastText!, at: c.lastMessageAt, status: "read", author: null, auto: true }]);
      }
      return { conversation: c ? structuredClone(c) : null, messages: c ? structuredClone(conv!.msgs.get(c.id) ?? []) : [] };
    },
    async sendMessage(cid, text) {
      init();
      ro();
      await wait(200);
      const c = conv!.convs.find((x) => x.id === cid);
      if (!c) throw new ApiRequestError(404, "not_found", "Conversa não encontrada");
      if (c.windowOpenUntil && Date.parse(c.windowOpenUntil) < Date.now()) throw new ApiRequestError(409, "window_closed", "Janela de 24h fechada: use um modelo aprovado");
      const m: ConversationMessage = { id: id("m"), direction: "out", text, at: new Date().toISOString(), status: "sent", author: ctx.getMe().name, auto: false };
      conv!.msgs.get(cid)!.push(m);
      c.lastText = text;
      c.lastMessageAt = m.at;
      setTimeout(() => (m.status = "delivered"), 1200);
      return structuredClone(m);
    },
    async assignConversation(cid, userId) {
      init();
      ro();
      const c = conv!.convs.find((x) => x.id === cid);
      if (!c) throw new ApiRequestError(404, "not_found", "Conversa não encontrada");
      const u = [...ctx.agents, { id: ctx.getMe().id, name: ctx.getMe().name }].find((a) => a.id === userId);
      c.assignee = u ?? null;
      return structuredClone(c);
    },

    async listTeams() {
      init();
      await wait();
      return structuredClone(teams!);
    },
    async updateTeam(tid, patch) {
      init();
      ro();
      const t = teams!.find((x) => x.id === tid);
      if (!t) throw new ApiRequestError(404, "not_found", "Equipe não encontrada");
      Object.assign(t, patch);
      return structuredClone(t);
    },
    async transferPortfolio({ fromUserId, toUserId }) {
      init();
      ro();
      await wait(400);
      let moved = 0;
      for (const t of teams!) {
        const from = t.members.find((m) => m.id === fromUserId);
        const to = t.members.find((m) => m.id === toUserId);
        if (from && to) {
          moved += from.portfolio ?? 0;
          to.portfolio = (to.portfolio ?? 0) + (from.portfolio ?? 0);
          from.portfolio = 0;
        }
      }
      for (const c of conv!.convs) if (c.assignee?.id === fromUserId) c.assignee = ctx.agents.find((a) => a.id === toUserId) ?? c.assignee;
      return { moved };
    },
    async createTeam(input) {
      init();
      ro();
      const t: Team = { id: id("tm"), kind: input.kind, name: input.name, routing: "round_robin", languages: input.languages, members: [], queue: 0, convertedToday: 0 };
      teams!.push(t);
      return structuredClone(t);
    },
    async setTeamMembers(tid, userIds) {
      init();
      ro();
      const t = teams!.find((x) => x.id === tid);
      if (!t) throw new ApiRequestError(404, "not_found", "Equipe não encontrada");
      const all = [...ctx.agents, { id: ctx.getMe().id, name: ctx.getMe().name }];
      t.members = userIds.map((uid) => t.members.find((m) => m.id === uid) ?? { id: uid, name: all.find((a) => a.id === uid)?.name ?? uid, languages: [], active: true, portfolio: 0, contactedToday: 0 });
      return structuredClone(t);
    },
    async listAgents() {
      init();
      await wait(60);
      const m = new Map<string, string>([[ctx.getMe().id, ctx.getMe().name]]);
      ctx.agents.forEach((a) => m.set(a.id, a.name));
      teams!.forEach((t) => t.members.forEach((x) => m.set(x.id, x.name)));
      return [...m.entries()].map(([aid, name]) => ({ id: aid, name }));
    },
    async markConversationRead(cid) {
      init();
      const c = conv!.convs.find((x) => x.id === cid);
      if (c) c.unread = 0;
    },

    // 2FA (demonstracao: qualquer codigo de 6 digitos vale)
    async twoFactorSetup() {
      await wait(200);
      const secret = Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[b % 32]).join("");
      return { secret, otpauthUrl: `otpauth://totp/CRM:${encodeURIComponent(ctx.getMe().email)}?secret=${secret}&issuer=CRM` };
    },
    async twoFactorEnable(code) {
      await wait(300);
      if (!/^\d{6}$/.test(code)) throw new ApiRequestError(400, "invalid_totp", "Código inválido");
      ctx.setSession({ ...ctx.getMe(), twoFactorEnabled: true });
      return { recoveryCodes: Array.from({ length: 8 }, () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("") + "-" + Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("")) };
    },
    async twoFactorDisable(password, code) {
      await wait(300);
      if (password.length < 4 || !/^\d{6}$/.test(code)) throw new ApiRequestError(400, "invalid_totp", "Senha ou código inválido");
      ctx.setSession({ ...ctx.getMe(), twoFactorEnabled: false });
    },

    // vendedor
    async vendorTrials() {
      await wait();
      return vendor.map((v) => ({ ...v }));
    },
    async vendorExtendTrial(tenantId, days) {
      await wait(200);
      const v = vendor.find((x) => x.tenantId === tenantId);
      if (!v) throw new ApiRequestError(404, "not_found", "Teste não encontrado");
      const base = Math.max(Date.now(), Date.parse(v.trialEndsAt));
      v.trialEndsAt = iso(base + days * DAY);
      v.purgeAfter = iso(base + (days + 7) * DAY);
      v.extendedDays += days;
      v.status = "active";
      v.daysLeft = Math.ceil((Date.parse(v.trialEndsAt) - Date.now()) / DAY);
      return { trialEndsAt: v.trialEndsAt };
    },
    async vendorPurgeTrial(tenantId) {
      await wait(200);
      const i = vendor.findIndex((x) => x.tenantId === tenantId);
      if (i >= 0) vendor.splice(i, 1);
    },
    async vendorLeadsCsv() {
      const head = "email,empresa,contato,pais,idioma,inicio,criado_em";
      const lines = vendor.map((v) => [v.email, v.company, v.contactName, v.country, v.locale, v.starter, v.createdAt].join(","));
      const blob = new Blob(["\ufeff" + [head, ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "leads-testes.csv";
      a.click();
    },
    async productOwnerAccess() {
      throw new ApiRequestError(404, "not_found", "Central privada indisponível no modo de demonstração");
    },
    async productOwnerOverview() {
      throw new ApiRequestError(404, "not_found", "Central privada indisponível no modo de demonstração");
    },
    async productOwnerCreateSale() {
      throw new ApiRequestError(404, "not_found", "Central privada indisponível no modo de demonstração");
    },
    async productOwnerTransition() {
      throw new ApiRequestError(404, "not_found", "Central privada indisponível no modo de demonstração");
    },
  };
}

// Testes gratis de exemplo (painel do vendedor, so no mock).
const vendor: VendorTrial[] = [
  ["Golden Group", "Wei Zhang", "wei@golden.example", "PH", "zh-CN", "connect", 2, true, 18430],
  ["Lucky Star Gaming", "Ravi Kumar", "ravi@luckystar.example", "IN", "en", "sample", 5, false, 150],
  ["Bet Rio", "Ana Lima", "ana@betrio.example", "BR", "pt-BR", "connect", 6, true, 4210],
  ["Manila Royal", "Joy Santos", "joy@manilaroyal.example", "PH", "en", "sample", 9, false, 150],
  ["Dragon Asia", "Li Na", "lina@dragonasia.example", "HK", "zh-CN", "connect", 12, true, 52900],
].map(([company, contactName, email, country, locale, starter, ago, real, players], i) => {
  const created = Date.now() - (ago as number) * DAY;
  const ends = created + 7 * DAY + (i === 3 ? 3 * DAY : 0);
  return {
    tenantId: `00000000-0000-4000-8000-00000000000${i + 1}`, company: company as string, contactName: contactName as string, email: email as string, country: country as string, locale: locale as string,
    starter: starter as "sample" | "connect", createdAt: iso(created), trialEndsAt: iso(ends), purgeAfter: iso(ends + 7 * DAY), status: ends > Date.now() ? "active" : "expired",
    daysLeft: Math.max(0, Math.ceil((ends - Date.now()) / DAY)), extendedDays: i === 3 ? 3 : 0, realBrandConnected: real as boolean, players: players as number,
  };
});

export const TEMPERATURES_FOR_AUDIENCE: Temperature[] = ["novo", "pegando_fogo", "quente", "morno", "frio", "congelado"];
