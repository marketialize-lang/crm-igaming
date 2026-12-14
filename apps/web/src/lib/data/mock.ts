"use client";
/**
 * Fonte de dados SIMULADA (NEXT_PUBLIC_USE_MOCKS=1).
 * Gera casas, jogadores e eventos realistas no navegador e simula o tempo real
 * (cadastros e depositos chegando a cada poucos segundos), para demo e desenvolvimento sem API.
 */
import {
  BOARD_ORDER,
  crmEventSchema,
  DEFAULT_TEMPERATURE_RULES,
  TIME_RULES,
  computeTemperature,
  maskPhone,
  nextTemperatureChangeAt,
  validateRules,
  type ApiKeyCreated,
  type ApiKeySummary,
  type BoardColumn,
  type BoardResponse,
  type Brand,
  type BrandSettings,
  type DashboardSummary,
  type Locale,
  type Paginated,
  type PlayerCard,
  type PlayerDetail,
  type PlayerFilters,
  type Role,
  type SessionUser,
  type Temperature,
  type TemperatureRules,
  type TimelineItem,
  type WsServerMessage,
} from "@crm/shared/browser";
import { ApiRequestError, type DataSource, type EventLogItem, type FieldMappingRule, type PixelSetupState, type SpreadsheetMappingRule, type SpreadsheetReport, type SpreadsheetUrlSchedule, type UserItem } from "./types";
import { mockExtensions } from "./mock-ext";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const BASE_CURRENCY = "USD";
const FX: Record<string, number> = { USD: 1, BRL: 0.18, PHP: 0.0172, MXN: 0.054, INR: 0.012, USDT: 1 };

// ---------- PRNG deterministico ----------
function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261118);
const pick = <T,>(arr: readonly T[]) => arr[Math.floor(rnd() * arr.length)]!;
const between = (a: number, b: number) => a + rnd() * (b - a);
const uid = (p: string) => `${p}_${Math.floor(rnd() * 1e9).toString(36)}${Date.now().toString(36).slice(-3)}`;

// ---------- casas ----------
const baseSettings = (s: Partial<BrandSettings>): BrandSettings => ({
  currency: "USD",
  timezone: "UTC",
  defaultLocale: "en",
  countries: [],
  temperatureRules: { ...DEFAULT_TEMPERATURE_RULES },
  whiteLabel: { displayName: "CAIYUAN", primaryColor: "#16161A", accentColor: "#FF6A00" },
  chineseMetricsMode: false,
  ...s,
});

const brands: Brand[] = [
  {
    id: "b_dragon",
    name: "Dragon Bet",
    slug: "dragon-bet",
    createdAt: new Date(Date.now() - 210 * DAY).toISOString(),
    settings: baseSettings({ currency: "BRL", timezone: "America/Sao_Paulo", defaultLocale: "pt-BR", countries: ["BR"], whiteLabel: { displayName: "Dragon Bet", primaryColor: "#16161A", accentColor: "#FF6A00" } }),
  },
  {
    id: "b_manila",
    name: "Manila Star",
    slug: "manila-star",
    createdAt: new Date(Date.now() - 120 * DAY).toISOString(),
    settings: baseSettings({ currency: "PHP", timezone: "Asia/Manila", defaultLocale: "en", countries: ["PH"], whiteLabel: { displayName: "Manila Star", primaryColor: "#16161A", accentColor: "#FFB020" } }),
  },
  {
    id: "b_panda",
    name: "Golden Panda",
    slug: "golden-panda",
    createdAt: new Date(Date.now() - 45 * DAY).toISOString(),
    settings: baseSettings({ currency: "MXN", timezone: "America/Mexico_City", defaultLocale: "en", countries: ["MX"], chineseMetricsMode: true, whiteLabel: { displayName: "Golden Panda", primaryColor: "#16161A", accentColor: "#E8B54A" } }),
  },
];
const brandById = (id: string) => brands.find((b) => b.id === id);

// ---------- origens ----------
type Source = PlayerCard["source"];
const influencers: Record<string, { id: string; label: string }[]> = {
  b_dragon: [
    { id: "INF-0042", label: "@lucas.sorte" },
    { id: "INF-0057", label: "@reidogreen" },
    { id: "INF-0063", label: "@bia.jackpot" },
  ],
  b_manila: [
    { id: "INF-0101", label: "@manila.queen" },
    { id: "INF-0118", label: "@jackpot.juan" },
  ],
  b_panda: [
    { id: "INF-0201", label: "@panda.vip" },
    { id: "INF-0207", label: "@la.suerte.mx" },
  ],
};
const ads = ["FB · Black Friday", "FB · Lookalike 3%", "FB · Remarketing", "Google · Marca"];

function randomSource(brandId: string): Source {
  const r = rnd();
  if (r < 0.45) {
    const inf = pick(influencers[brandId]!);
    return { type: "influencer", label: inf.label, influencerId: inf.id };
  }
  if (r < 0.85) return { type: "ad", label: pick(ads), influencerId: null };
  if (r < 0.95) return { type: "organic", label: null, influencerId: null };
  return { type: "unknown", label: null, influencerId: null };
}

// ---------- nomes ----------
const NAMES: Record<string, { first: string[]; last: string[]; dial: string; lang: string; country: string }> = {
  b_dragon: {
    first: ["João", "Maria", "Lucas", "Ana", "Pedro", "Juliana", "Rafael", "Camila", "Bruno", "Larissa", "Felipe", "Beatriz", "Thiago", "Fernanda", "Gabriel", "Patrícia", "Diego", "Aline", "Rodrigo", "Vanessa"],
    last: ["Silva", "Santos", "Oliveira", "Souza", "Lima", "Pereira", "Costa", "Ferreira", "Almeida", "Ribeiro", "Carvalho", "Gomes", "Martins", "Rocha"],
    dial: "55",
    lang: "pt",
    country: "BR",
  },
  b_manila: {
    first: ["Jose", "Maria", "Mark", "Angel", "John Paul", "Kristine", "Rommel", "Jasmine", "Paolo", "Rhea", "Jerome", "Mae", "Carlo", "Nicole", "Rafael", "Joy"],
    last: ["Santos", "Reyes", "Cruz", "Bautista", "Garcia", "Mendoza", "Dela Cruz", "Ramos", "Aquino", "Villanueva", "Castillo", "Navarro"],
    dial: "63",
    lang: "en",
    country: "PH",
  },
  b_panda: {
    first: ["José", "Luis", "Carlos", "Guadalupe", "Juan", "Alejandra", "Miguel", "Fernanda", "Jorge", "Daniela", "Ricardo", "Valeria"],
    last: ["Hernández", "García", "Martínez", "López", "González", "Rodríguez", "Pérez", "Sánchez", "Ramírez", "Torres"],
    dial: "52",
    lang: "es",
    country: "MX",
  },
};
const AVG_DEPOSIT: Record<string, number> = { BRL: 120, PHP: 900, MXN: 350, USD: 40 };

// ---------- jogadores ----------
interface MDeposit {
  at: number;
  amount: number;
  method: string;
}
interface MPlayer {
  id: string;
  brandId: string;
  externalId: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  country: string;
  language: string;
  registeredAt: number | null;
  deposits: MDeposit[];
  withdrawals: number;
  pending: { at: number; amount: number }[];
  source: Source;
  assignee: { id: string; name: string } | null;
  tags: string[];
  notes: { at: number; author: string; text: string }[];
  locked: boolean;
  lockedTemp: Temperature | null;
  manualMoves: { at: number; from: Temperature; to: Temperature }[];
  incomplete: boolean;
  selfExcluded: boolean;
  utm: Record<string, string>;
  consent: { whatsapp?: boolean; email?: boolean; sms?: boolean };
}

const players: MPlayer[] = [];
const playerById = new Map<string, MPlayer>();

const agents = [
  { id: "u_ana", name: "Ana (VIP)" },
  { id: "u_wei", name: "Wei Zhang" },
  { id: "u_rico", name: "Rico" },
];

function makePlayer(brandId: string, registeredAt: number, profile?: string): MPlayer {
  const n = NAMES[brandId]!;
  const first = pick(n.first);
  const last = pick(n.last);
  const local = n.dial === "55" ? `11${Math.floor(900000000 + rnd() * 99999999)}` : `9${Math.floor(100000000 + rnd() * 899999999)}`;
  const source = randomSource(brandId);
  const p: MPlayer = {
    id: uid("p"),
    brandId,
    externalId: `u_${Math.floor(10000 + rnd() * 89999)}`,
    name: `${first} ${last}`,
    phone: `+${n.dial}${local}`,
    email: rnd() < 0.7 ? `${first.toLowerCase().replace(/[^a-z]/g, "")}.${last.toLowerCase().replace(/[^a-z]/g, "")}${Math.floor(rnd() * 99)}@mail.com` : null,
    country: n.country,
    language: n.lang,
    registeredAt,
    deposits: [],
    withdrawals: 0,
    pending: [],
    source,
    assignee: rnd() < 0.3 ? pick(agents) : null,
    tags: [],
    notes: [],
    locked: false,
    lockedTemp: null,
    manualMoves: [],
    incomplete: false,
    selfExcluded: false,
    utm: source.type === "ad" ? { utm_source: "facebook", utm_campaign: source.label!.split(" · ")[1]!.toLowerCase().replace(/\s/g, "-") } : source.type === "influencer" ? { ref_id: source.influencerId! } : {},
    consent: { whatsapp: rnd() < 0.85 },
  };
  const cur = brandById(brandId)!.settings.currency;
  const avg = AVG_DEPOSIT[cur] ?? 50;
  const prof = profile ?? pickProfile();
  const now = Date.now();
  const age = now - registeredAt;
  const amount = (mult = 1) => Math.max(avg * 0.15, Math.round(avg * mult * between(0.3, 1.8)));
  const method = () => (cur === "BRL" ? "pix" : cur === "PHP" ? pick(["gcash_qr", "bank", "usdt"]) : pick(["spei", "card", "usdt"]));
  const addDeps = (count: number, firstDelay: number, intervalDays: number, mult = 1) => {
    let t = registeredAt + firstDelay;
    for (let i = 0; i < count && t < now; i++) {
      p.deposits.push({ at: t, amount: amount(mult), method: method() });
      t += intervalDays * DAY * between(0.5, 1.5);
    }
  };
  switch (prof) {
    case "no_deposit":
      if (rnd() < 0.3 && age < 3 * DAY) p.pending.push({ at: registeredAt + between(5, 60) * 60000, amount: amount() });
      break;
    case "one_and_gone":
      addDeps(1, between(5, 180) * 60000, 1);
      break;
    case "casual":
      addDeps(Math.floor(between(2, 6)), between(10, 600) * 60000, between(4, 12));
      break;
    case "regular":
      addDeps(Math.floor(between(5, 25)), between(5, 120) * 60000, between(1, 4));
      break;
    case "whale":
      addDeps(Math.floor(between(8, 30)), between(5, 60) * 60000, between(0.6, 3), 12);
      p.tags.push("VIP");
      p.assignee = agents[0]!;
      break;
    case "bonus_hunter":
      addDeps(Math.floor(between(2, 4)), between(5, 30) * 60000, between(6, 15), 0.4);
      p.tags.push("bônus");
      break;
    case "self_excluded":
      addDeps(Math.floor(between(3, 8)), between(5, 60) * 60000, between(1, 3));
      p.selfExcluded = true;
      break;
  }
  p.withdrawals = Math.round(p.deposits.reduce((s, d) => s + d.amount, 0) * between(0, 0.6));
  return p;
}

function pickProfile(): string {
  const r = rnd();
  if (r < 0.32) return "no_deposit";
  if (r < 0.52) return "one_and_gone";
  if (r < 0.74) return "casual";
  if (r < 0.9) return "regular";
  if (r < 0.95) return "whale";
  if (r < 0.985) return "bonus_hunter";
  return "self_excluded";
}

function seedEvents() {
  // historico recente do log de eventos para a tela de Integracoes
  for (const p of players.slice(-120)) {
    logEvent(p.brandId, p.deposits.length ? "deposito" : "cadastro", p.externalId);
  }
  logEvent("b_dragon", "deposito", "u_10422", "rejected", "amount: valor deve ser string decimal, ex.: \"150.00\"");
  logEvent("b_dragon", "cadastro", "u_10422", "duplicate");
  logEvent("b_manila", "deposito", "u_55120", "rejected", "currency: obrigatório");
}

function seed() {
  const now = Date.now();
  const counts: Record<string, number> = { b_dragon: 260, b_manila: 150, b_panda: 90 };
  for (const b of brands) {
    for (let i = 0; i < counts[b.id]!; i++) {
      // mais cadastros recentes que antigos
      const daysAgo = Math.pow(rnd(), 1.6) * 60;
      const p = makePlayer(b.id, now - daysAgo * DAY - rnd() * HOUR);
      players.push(p);
      playerById.set(p.id, p);
    }
    // 1 jogador incompleto (deposito chegou antes do cadastro)
    const inc = makePlayer(b.id, now - 2 * HOUR, "one_and_gone");
    inc.name = null;
    inc.phone = null;
    inc.email = null;
    inc.incomplete = true;
    inc.registeredAt = null;
    players.push(inc);
    playerById.set(inc.id, inc);
  }
}

// ---------- calculos ----------
function rulesFor(brandId: string): TemperatureRules {
  return brandById(brandId)?.settings.temperatureRules ?? DEFAULT_TEMPERATURE_RULES;
}
function depsBefore(p: MPlayer, t: number) {
  return p.deposits.filter((d) => d.at <= t);
}
function autoTempAt(p: MPlayer, t: number): Temperature {
  const ds = depsBefore(p, t);
  const last = ds.length ? ds[ds.length - 1]!.at : null;
  return computeTemperature(
    { now: new Date(t), depositCount: ds.length, lastDepositAt: last ? new Date(last) : null, deposits7d: ds.filter((d) => d.at > t - 7 * DAY).length },
    rulesFor(p.brandId),
  );
}
function tempAt(p: MPlayer, t: number): Temperature {
  if (p.locked && p.lockedTemp) {
    const lastMove = p.manualMoves[p.manualMoves.length - 1];
    if (!lastMove || lastMove.at <= t) return p.lockedTemp;
  }
  return autoTempAt(p, t);
}

/** Historico de temperatura reconstruido a partir dos depositos e das fronteiras de tempo. */
function history(p: MPlayer): { at: number; temperature: Temperature }[] {
  const now = Date.now();
  const rules = rulesFor(p.brandId);
  const start = p.registeredAt ?? p.deposits[0]?.at ?? now;
  const out: { at: number; temperature: Temperature }[] = [{ at: start, temperature: autoTempAt(p, start) }];
  const push = (at: number) => {
    const t = autoTempAt(p, at);
    if (out[out.length - 1]!.temperature !== t) out.push({ at, temperature: t });
  };
  const marks = p.deposits.map((d) => d.at);
  for (let i = 0; i < marks.length; i++) {
    push(marks[i]!);
    const until = i + 1 < marks.length ? marks[i + 1]! : now;
    let cursor = marks[i]!;
    for (let guard = 0; guard < 6; guard++) {
      const ds = depsBefore(p, cursor);
      const next = nextTemperatureChangeAt(
        { now: new Date(cursor), depositCount: ds.length, lastDepositAt: new Date(ds[ds.length - 1]!.at), deposits7d: ds.filter((d) => d.at > cursor - 7 * DAY).length },
        rules,
      );
      if (!next || next.getTime() >= until) break;
      cursor = next.getTime();
      push(cursor);
    }
  }
  if (p.locked && p.lockedTemp) {
    const mv = p.manualMoves[p.manualMoves.length - 1];
    if (mv && out[out.length - 1]!.temperature !== p.lockedTemp) out.push({ at: mv.at, temperature: p.lockedTemp });
  }
  return out;
}

const toBase = (amount: number, currency: string) => amount * (FX[currency] ?? 1);
const fmt = (n: number) => n.toFixed(2);

function card(p: MPlayer): PlayerCard {
  const now = Date.now();
  const brand = brandById(p.brandId)!;
  const cur = brand.settings.currency;
  const total = p.deposits.reduce((s, d) => s + d.amount, 0);
  const totalBase = toBase(total, cur);
  const first = p.deposits[0]?.at ?? null;
  const last = p.deposits[p.deposits.length - 1]?.at ?? null;
  const temperature = tempAt(p, now);
  const hist = history(p);
  const since = hist[hist.length - 1]!.at;
  const intervals = p.deposits.slice(1).map((d, i) => (d.at - p.deposits[i]!.at) / DAY);
  const avgInterval = intervals.length ? intervals.reduce((a, b) => a + b, 0) / intervals.length : null;
  const daysSince = last ? (now - last) / DAY : null;
  const overdue = avgInterval !== null && daysSince !== null ? daysSince - avgInterval : null;
  const tempBase: Record<Temperature, number> = { novo: 0, pegando_fogo: 5, quente: 15, morno: 45, frio: 70, congelado: 90 };
  let risk = tempBase[temperature];
  if (avgInterval && daysSince !== null) risk = Math.round(risk * 0.6 + (Math.min(daysSince / Math.max(avgInterval, 0.5), 4) / 4) * 40);
  if (!p.deposits.length) risk = 0;
  risk = Math.max(0, Math.min(100, risk));
  const avgDep = p.deposits.length ? total / p.deposits.length : 0;
  const expected30 = avgInterval ? Math.min(30 / Math.max(avgInterval, 0.5), 30) : p.deposits.length ? 1 : 0;
  const atRisk = toBase(avgDep * expected30 * (risk / 100), cur);
  const tier = totalBase >= 10000 ? "diamante" : totalBase >= 1000 ? "ouro" : totalBase >= 100 ? "prata" : totalBase > 0 ? "bronze" : null;
  return {
    id: p.id,
    brandId: p.brandId,
    externalId: p.externalId,
    name: p.name,
    phoneMasked: maskPhone(p.phone),
    temperature,
    temperatureSince: new Date(since).toISOString(),
    locked: p.locked,
    depositCount: p.deposits.length,
    totalDeposited: { amount: fmt(total), currency: cur },
    totalDepositedBase: fmt(totalBase),
    lastDepositAt: last ? new Date(last).toISOString() : null,
    firstDepositAt: first ? new Date(first).toISOString() : null,
    registeredAt: p.registeredAt ? new Date(p.registeredAt).toISOString() : null,
    timeToFirstDepositSec: first && p.registeredAt ? Math.round((first - p.registeredAt) / 1000) : null,
    daysSinceLastDeposit: daysSince === null ? null : Math.floor(daysSince),
    avgIntervalDays: avgInterval === null ? null : Math.round(avgInterval * 10) / 10,
    overdueDays: overdue === null ? null : Math.round(overdue * 10) / 10,
    riskScore: risk,
    revenueAtRiskBase: fmt(atRisk),
    valueTier: tier,
    source: p.source,
    assignee: p.assignee,
    tags: p.tags,
    incomplete: p.incomplete,
    selfExcluded: p.selfExcluded,
  };
}

function detail(p: MPlayer): PlayerDetail {
  const c = card(p);
  const cur = c.totalDeposited.currency;
  const now = Date.now();
  const timeline: TimelineItem[] = [];
  if (p.registeredAt) timeline.push({ kind: "event", at: new Date(p.registeredAt).toISOString(), type: "cadastro", summary: p.source.label ? `via ${p.source.label}` : "" });
  p.deposits.forEach((d, i) =>
    timeline.push({ kind: "event", at: new Date(d.at).toISOString(), type: "deposito", summary: `${i === 0 ? "FTD · " : ""}${d.method}`, amount: { amount: fmt(d.amount), currency: cur } }),
  );
  p.pending.forEach((d) => timeline.push({ kind: "event", at: new Date(d.at).toISOString(), type: "deposito_iniciado", summary: "pix", amount: { amount: fmt(d.amount), currency: cur } }));
  const hist = history(p);
  hist.forEach((h, i) => timeline.push({ kind: "temperature", at: new Date(h.at).toISOString(), from: i ? hist[i - 1]!.temperature : null, to: h.temperature, manual: false }));
  p.manualMoves.forEach((m) => timeline.push({ kind: "temperature", at: new Date(m.at).toISOString(), from: m.from, to: m.to, manual: true }));
  p.notes.forEach((n) => timeline.push({ kind: "note", at: new Date(n.at).toISOString(), author: n.author, text: n.text }));
  timeline.sort((a, b) => b.at.localeCompare(a.at));
  const total = p.deposits.reduce((s, d) => s + d.amount, 0);
  return {
    ...c,
    email: p.email,
    country: p.country,
    language: p.language,
    totalWithdrawn: { amount: fmt(p.withdrawals), currency: cur },
    avgDeposit: p.deposits.length ? { amount: fmt(total / p.deposits.length), currency: cur } : null,
    deposits7d: p.deposits.filter((d) => d.at > now - 7 * DAY).length,
    deposits30d: p.deposits.filter((d) => d.at > now - 30 * DAY).length,
    pendingDeposits: p.pending.length,
    utm: p.utm,
    marketingConsent: p.consent,
    timeline,
    temperatureHistory: hist.map((h) => ({ at: new Date(h.at).toISOString(), temperature: h.temperature })),
  };
}

// ---------- filtros ----------
function allowed(p: MPlayer, f: PlayerFilters, c?: PlayerCard): boolean {
  if (f.brandId && p.brandId !== f.brandId) return false;
  if (f.source && p.source.type !== f.source) return false;
  if (f.influencerId && p.source.influencerId !== f.influencerId) return false;
  if (f.country && p.country !== f.country) return false;
  if (f.assigneeId && p.assignee?.id !== f.assigneeId) return false;
  if (f.tags?.length && !f.tags.every((t) => p.tags.includes(t))) return false;
  if (f.q) {
    const q = f.q.toLowerCase().trim();
    const digits = q.replace(/\D/g, "");
    const hit =
      (p.name ?? "").toLowerCase().includes(q) ||
      p.externalId.toLowerCase().includes(q) ||
      (digits.length >= 3 && (p.phone ?? "").endsWith(digits));
    if (!hit) return false;
  }
  if (f.temperature?.length) {
    const t = (c ?? card(p)).temperature;
    if (!f.temperature.includes(t)) return false;
  }
  return true;
}

function sortCards(t: Temperature, cards: PlayerCard[]) {
  if (t === "novo") return cards.sort((a, b) => (b.registeredAt ?? "").localeCompare(a.registeredAt ?? ""));
  if (t === "pegando_fogo" || t === "quente") return cards.sort((a, b) => (b.lastDepositAt ?? "").localeCompare(a.lastDepositAt ?? ""));
  return cards.sort((a, b) => Number(b.revenueAtRiskBase) - Number(a.revenueAtRiskBase) || Number(b.totalDepositedBase) - Number(a.totalDepositedBase));
}

// ---------- integracoes, usuarios, eventos ----------
const apiKeys: Record<string, ApiKeySummary[]> = {
  b_dragon: [
    { id: "k1", brandId: "b_dragon", name: "Plataforma produção", publicKey: "brk_live_7Hq2LmX9pRtA3vNc8KdW1zYe", createdAt: new Date(Date.now() - 30 * DAY).toISOString(), lastUsedAt: new Date(Date.now() - 40000).toISOString(), revokedAt: null, allowedIps: [] },
  ],
  b_manila: [],
  b_panda: [],
};
const mappings: Record<string, FieldMappingRule[]> = {
  b_dragon: [
    { from: "user_phone", to: "phone" },
    { from: "amount_cents", to: "amount", transform: "cents_to_decimal" },
  ],
};
const sheetMappings: Record<string, Partial<Record<SpreadsheetReport, SpreadsheetMappingRule[]>>> = {};
const pixelConfigs: Record<string, PixelSetupState> = {};
const spreadsheetSchedules: Record<string, SpreadsheetUrlSchedule[]> = {};
const eventLog: Record<string, EventLogItem[]> = {};
function logEvent(brandId: string, type: string, playerExt: string, status: EventLogItem["status"] = "accepted", reason: string | null = null) {
  const list = (eventLog[brandId] ??= []);
  const now = new Date().toISOString();
  list.unshift({ id: uid("ev"), eventId: `${type.slice(0, 3)}-${Math.floor(rnd() * 1e6)}`, type, status, reason, receivedAt: now, occurredAt: now, playerId: playerExt });
  if (list.length > 300) list.length = 300;
}

let me: SessionUser = {
  id: "u_owner",
  tenantId: "t_demo",
  name: "Chen",
  email: "dono@demo.com",
  role: "owner",
  permissions: ["players.read", "players.read_full_phone", "players.write", "players.export", "brands.manage", "apikeys.manage", "users.manage", "settings.manage", "dashboard.read", "audit.read"],
  locale: "pt-BR",
  brandIds: "all",
  baseCurrency: BASE_CURRENCY,
};
const users: UserItem[] = [
  { id: "u_owner", name: "Chen", email: "dono@demo.com", role: "owner", brandIds: "all", createdAt: new Date(Date.now() - 200 * DAY).toISOString(), lastLoginAt: new Date().toISOString() },
  { id: "u_ana", name: "Ana (VIP)", email: "ana@demo.com", role: "manager", brandIds: ["b_dragon"], createdAt: new Date(Date.now() - 90 * DAY).toISOString(), lastLoginAt: new Date(Date.now() - 3 * HOUR).toISOString() },
  { id: "u_wei", name: "Wei Zhang", email: "wei@demo.com", role: "admin", brandIds: "all", createdAt: new Date(Date.now() - 60 * DAY).toISOString(), lastLoginAt: new Date(Date.now() - DAY).toISOString() },
  { id: "u_rico", name: "Rico", email: "rico@demo.com", role: "agent", brandIds: ["b_manila", "b_panda"], createdAt: new Date(Date.now() - 20 * DAY).toISOString(), lastLoginAt: null },
];

// ---------- tempo real simulado ----------
const listeners = new Set<(m: WsServerMessage) => void>();
let ticker: ReturnType<typeof setInterval> | null = null;
const emit = (m: WsServerMessage) => listeners.forEach((l) => l(m));

function tick() {
  const r = rnd();
  const now = Date.now();
  if (r < 0.3) {
    const b = pick(brands);
    const p = makePlayer(b.id, now, "no_deposit");
    p.pending = [];
    players.push(p);
    playerById.set(p.id, p);
    logEvent(b.id, "cadastro", p.externalId);
    emit({ type: "player.created", card: card(p) });
    emit({ type: "event.ingested", brandId: b.id, eventType: "cadastro", status: "accepted" });
  } else if (r < 0.88) {
    // deposito: prefere quem esta esfriando ou e novo
    const pool = players.filter((p) => !p.selfExcluded && !p.incomplete);
    const p = rnd() < 0.5 ? pick(pool.filter((x) => x.deposits.length === 0)) : pick(pool);
    if (!p) return;
    const from = tempAt(p, now);
    const cur = brandById(p.brandId)!.settings.currency;
    const avg = AVG_DEPOSIT[cur] ?? 50;
    p.deposits.push({ at: now, amount: Math.round(avg * between(0.3, 2.5) * (p.tags.includes("VIP") ? 10 : 1)), method: cur === "BRL" ? "pix" : "card" });
    p.pending = [];
    const to = tempAt(p, now);
    logEvent(p.brandId, "deposito", p.externalId);
    emit({ type: "player.updated", card: card(p), from, to });
    emit({ type: "metrics.updated", brandId: p.brandId });
  } else if (r < 0.96) {
    const p = pick(players.filter((x) => x.deposits.length === 0));
    if (!p) return;
    p.pending.push({ at: now, amount: 100 });
    logEvent(p.brandId, "deposito_iniciado", p.externalId);
    emit({ type: "metrics.updated", brandId: p.brandId });
  } else {
    const b = pick(brands);
    logEvent(b.id, "deposito", "u_00000", rnd() < 0.5 ? "duplicate" : "rejected", rnd() < 0.5 ? null : "amount: valor deve ser string decimal");
  }
}

// ---------- utilidades ----------
const wait = (ms = 140) => new Promise((r) => setTimeout(r, ms));
const SESSION_KEY = "crm_mock_session";
function requireSession() {
  if (typeof window !== "undefined" && !localStorage.getItem(SESSION_KEY)) throw new ApiRequestError(401, "unauthorized", "Sessão expirada");
}
function randomToken(len: number) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  let s = "";
  const a = new Uint32Array(len);
  crypto.getRandomValues(a);
  for (const v of a) s += chars[v % chars.length];
  return s;
}

function localDay(t: number, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(t));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function shiftCalendarDay(day: string, amount: number) {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, date! + amount, 12)).toISOString().slice(0, 10);
}
function localMidnight(day: string, timezone: string) {
  const [year, month, date] = day.split("-").map(Number);
  const target = Date.UTC(year!, month! - 1, date!);
  let stamp = target;
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(stamp));
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
    stamp += target - Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  }
  return stamp;
}
const pct = (a: number, b: number) => (b === 0 ? null : Math.round(((a - b) / b) * 1000) / 10);

function summary(brandId?: string, from?: string, to?: string, timezone?: string): DashboardSummary {
  const now = Date.now();
  const list = players.filter((p) => !brandId || p.brandId === brandId);
  const zone = timezone ?? brandById(brandId ?? "b_dragon")?.settings.timezone ?? "UTC";
  const todayParts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(now));
  const localToday = `${todayParts.find((x) => x.type === "year")?.value}-${todayParts.find((x) => x.type === "month")?.value}-${todayParts.find((x) => x.type === "day")?.value}`;
  const today = localMidnight(localToday, zone);
  const yStart = localMidnight(shiftCalendarDay(localToday, -1), zone);
  const yNow = yStart + (now - today);
  const rangeFrom = from ?? localToday;
  const rangeTo = to ?? rangeFrom;
  const rangeStart = localMidnight(rangeFrom, zone);
  const rangeEnd = localMidnight(shiftCalendarDay(rangeTo, 1), zone) - 1;
  const observationEnd = Math.min(rangeEnd, now);
  let rangeDeposits = 0, rangeDepositCount = 0, rangeRegs = 0, rangeFtd = 0, rangePending = 0, rangePendingValue = 0;
  const depositors = new Set<string>();
  const curOf = (p: MPlayer) => brandById(p.brandId)!.settings.currency;
  let depToday = 0,
    depY = 0,
    wdToday = 0,
    ftdToday = 0,
    ftdY = 0,
    regToday = 0,
    regY = 0,
    pendCount = 0,
    pendVal = 0;
  const byDay = new Map<string, { v: number; c: number }>();
  for (let date = rangeFrom; date <= rangeTo && byDay.size < 366; date = shiftCalendarDay(date, 1)) byDay.set(date, { v: 0, c: 0 });
  const dist = new Map<Temperature, number>(BOARD_ORDER.map((t) => [t, 0]));
  let ftd = 0,
    second = 0,
    third = 0,
    ttfdSum = 0,
    ttfdN = 0,
    within48 = 0,
    eligible48 = 0,
    awaiting = 0;
  let rangeTtfdSum = 0, rangeTtfdCount = 0, rangeEligible2nd = 0, rangeSecond48h = 0, rangeReturnedSecond = 0, rangeAwaitingSecond = 0;
  const sources = new Map<string, { label: string; type: PlayerCard["source"]["type"]; ftd: number; dep: number }>();
  let atRisk = 0;
  for (const p of list) {
    const cur = curOf(p);
    if (p.registeredAt !== null && p.registeredAt >= rangeStart && p.registeredAt <= rangeEnd) rangeRegs++;
    for (const d of p.deposits) {
      const b = toBase(d.amount, cur);
      if (d.at >= rangeStart && d.at <= rangeEnd) { rangeDeposits += b; rangeDepositCount++; depositors.add(p.id); }
      if (d.at >= today) depToday += b;
      else if (d.at >= yStart && d.at <= yNow) depY += b;
      const key = localDay(d.at, zone);
      const slot = byDay.get(key);
      if (slot) {
        slot.v += b;
        slot.c++;
      }
    }
    if (p.deposits.length && p.deposits[p.deposits.length - 1]!.at >= today) wdToday += toBase(p.withdrawals * 0.02, cur);
    if (p.registeredAt && p.registeredAt >= today) regToday++;
    else if (p.registeredAt && p.registeredAt >= yStart && p.registeredAt <= yNow) regY++;
    const f = p.deposits[0];
    if (f) {
      if (f.at >= rangeStart && f.at <= rangeEnd) {
        rangeFtd++;
        if (p.registeredAt) { rangeTtfdSum += (f.at - p.registeredAt) / 1000; rangeTtfdCount++; }
        if (observationEnd - f.at >= 48 * HOUR) { rangeEligible2nd++; if (p.deposits[1] && p.deposits[1]!.at <= observationEnd) { rangeReturnedSecond++; if (p.deposits[1]!.at - f.at <= 48 * HOUR) rangeSecond48h++; } }
        else if (p.deposits.length === 1) rangeAwaitingSecond++;
      }
      ftd++;
      if (f.at >= today) ftdToday++;
      else if (f.at >= yStart && f.at <= yNow) ftdY++;
      if (p.registeredAt) {
        ttfdSum += (f.at - p.registeredAt) / 1000;
        ttfdN++;
      }
      if (p.deposits.length >= 2) second++;
      if (p.deposits.length >= 3) third++;
      if (now - f.at > 48 * HOUR) {
        eligible48++;
        if (p.deposits[1] && p.deposits[1].at - f.at <= 48 * HOUR) within48++;
      } else if (p.deposits.length === 1) awaiting++;
    }
    for (const pd of p.pending) {
      if (pd.at >= rangeStart && pd.at <= rangeEnd) { rangePending++; rangePendingValue += toBase(pd.amount, cur); }
      if (pd.at >= today) {
        pendCount++;
        pendVal += toBase(pd.amount, cur);
      }
    }
    const c = card(p);
    dist.set(c.temperature, (dist.get(c.temperature) ?? 0) + 1);
    atRisk += Number(c.revenueAtRiskBase);
    const label = p.source.label ?? "";
    const key = label || p.source.type;
    const s = sources.get(key) ?? { label, type: p.source.type, ftd: 0, dep: 0 };
    if (f && f.at >= rangeStart && f.at <= rangeEnd) s.ftd++;
    s.dep += p.deposits.filter((d) => d.at >= rangeStart && d.at <= rangeEnd).reduce((total, d) => total + toBase(d.amount, cur), 0);
    sources.set(key, s);
  }
  const rate = ftd ? second / ftd : null;
  return {
    baseCurrency: BASE_CURRENCY,
    period: { from: new Date(today).toISOString(), to: new Date(now).toISOString() },
    selectedPeriod: {
      from: rangeFrom, to: rangeTo, timezone: zone, deposits: fmt(rangeDeposits), depositCount: rangeDepositCount, depositors: depositors.size,
      withdrawals: null, chargebacks: null, netDeposits: null, registrations: rangeRegs, firstDeposits: rangeFtd, pendingDeposits: rangePending, pendingValue: fmt(rangePendingValue),
      avgTimeToFirstDepositSec: rangeTtfdCount ? Math.round(rangeTtfdSum / rangeTtfdCount) : null,
      secondDeposit: { rate: rangeEligible2nd ? rangeReturnedSecond / rangeEligible2nd : null, withinWindowRate: rangeEligible2nd ? rangeSecond48h / rangeEligible2nd : null, eligible: rangeEligible2nd, returnedCount: rangeReturnedSecond, awaitingCount: rangeAwaitingSecond, alert: rangeEligible2nd >= 20 && rangeReturnedSecond / rangeEligible2nd < 0.15 },
    },
    depositsToday: { value: fmt(depToday), deltaPct: pct(depToday, depY) },
    ftdToday: { value: ftdToday, deltaPct: pct(ftdToday, ftdY) },
    registrationsToday: { value: regToday, deltaPct: pct(regToday, regY) },
    netDepositsToday: { value: fmt(depToday - wdToday), deltaPct: pct(depToday - wdToday, depY * 0.8) },
    pendingDepositsToday: { count: pendCount, valueBase: fmt(pendVal) },
    revenueAtRiskBase: fmt(atRisk),
    depositsByDay: [...byDay.entries()].map(([date, x]) => ({ date, valueBase: fmt(x.v), count: x.c })),
    temperatureDistribution: [...dist.entries()].map(([temperature, count]) => ({ temperature, count })),
    funnel: { registered: list.length, ftd, second, thirdPlus: third },
    avgTimeToFirstDepositSec: ttfdN ? Math.round(ttfdSum / ttfdN) : null,
    secondDeposit: { rate, withinWindowRate: eligible48 ? within48 / eligible48 : null, awaitingCount: awaiting, alert: rate !== null && rate < 0.15 },
    topSources: [...sources.values()]
      .sort((a, b) => b.dep - a.dep)
      .slice(0, 6)
      .map((s) => ({ label: s.label, type: s.type, ftd: s.ftd, depositedBase: fmt(s.dep) })),
    byBrand: brands
      .filter((b) => !brandId || b.id === brandId)
      .map((b) => {
        let v = 0,
          n = 0;
        for (const p of players) {
          if (p.brandId !== b.id) continue;
          for (const d of p.deposits) if (d.at >= today) v += toBase(d.amount, b.settings.currency);
          if (p.deposits[0] && p.deposits[0].at >= today) n++;
        }
        let pv = 0, pftd = 0;
        for (const p of players) {
          if (p.brandId !== b.id) continue;
          for (const d of p.deposits) if (d.at >= rangeStart && d.at <= rangeEnd) pv += toBase(d.amount, b.settings.currency);
          if (p.deposits[0] && p.deposits[0].at >= rangeStart && p.deposits[0].at <= rangeEnd) pftd++;
        }
        return { brandId: b.id, name: b.name, depositsTodayBase: fmt(v), ftdToday: n, depositsPeriodBase: fmt(pv), ftdPeriod: pftd };
      }),
  };
}

// ---------- DataSource ----------
let seeded = false;
function ensureSeed() {
  if (!seeded) {
    seed();
    seedEvents();
    seeded = true;
  }
}

export const mockSource: DataSource = {
  mode: "mock",
  async login(email, password, _totp) {
    ensureSeed();
    await wait(300);
    if (!email.includes("@") || password.length < 4) throw new ApiRequestError(401, "invalid_credentials", "Credenciais inválidas");
    me = { ...me, email, name: email === "dono@demo.com" ? "Chen" : email.split("@")[0]! };
    localStorage.setItem(SESSION_KEY, JSON.stringify(me));
    return me;
  },
  async logout() {
    localStorage.removeItem(SESSION_KEY);
  },
  async me() {
    ensureSeed();
    await wait(60);
    const raw = typeof window !== "undefined" ? localStorage.getItem(SESSION_KEY) : null;
    if (!raw) throw new ApiRequestError(401, "unauthorized", "Não autenticado");
    me = { ...me, ...JSON.parse(raw) };
    return me;
  },
  async updateMe(patch) {
    me = { ...me, ...patch } as SessionUser;
    localStorage.setItem(SESSION_KEY, JSON.stringify(me));
    return me;
  },

  async listBrands() {
    ensureSeed();
    requireSession();
    await wait();
    return structuredClone(brands);
  },
  async createBrand({ name, settings }) {
    await wait();
    const b: Brand = { id: uid("b"), name, slug: name.toLowerCase().replace(/\W+/g, "-"), createdAt: new Date().toISOString(), settings: baseSettings({ ...settings, whiteLabel: { displayName: name, primaryColor: "#16161A", accentColor: "#FF6A00" } }) };
    brands.push(b);
    influencers[b.id] = [];
    apiKeys[b.id] = [];
    return structuredClone(b);
  },
  async updateBrand(id, input) {
    await wait();
    const b = brandById(id);
    if (!b) throw new ApiRequestError(404, "not_found", "Casa não encontrada");
    if (input.settings?.temperatureRules) {
      const errs = validateRules(input.settings.temperatureRules);
      if (errs.length) throw new ApiRequestError(422, "invalid_rules", errs.join("; "));
    }
    if (input.name) b.name = input.name;
    if (input.settings) b.settings = { ...b.settings, ...input.settings, whiteLabel: { ...b.settings.whiteLabel, ...input.settings.whiteLabel } };
    return structuredClone(b);
  },
  async cloneBrand(id, name) {
    await wait(400);
    const src = brandById(id);
    if (!src) throw new ApiRequestError(404, "not_found", "Casa não encontrada");
    // Clonar copia so configuracoes: nunca jogadores, eventos, chaves ou segredos.
    const b: Brand = { id: uid("b"), name, slug: name.toLowerCase().replace(/\W+/g, "-"), createdAt: new Date().toISOString(), settings: structuredClone({ ...src.settings, whiteLabel: { ...src.settings.whiteLabel, displayName: name } }) };
    brands.push(b);
    influencers[b.id] = [];
    apiKeys[b.id] = [];
    mappings[b.id] = structuredClone(mappings[id] ?? []);
    return structuredClone(b);
  },

  async listApiKeys(brandId) {
    await wait();
    return structuredClone(apiKeys[brandId] ?? []);
  },
  async createApiKey(brandId, { name, allowedIps }) {
    await wait(250);
    const k: ApiKeyCreated = {
      id: uid("k"),
      brandId,
      name,
      publicKey: `brk_live_${randomToken(24)}`,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      revokedAt: null,
      allowedIps: allowedIps ?? [],
      secret: randomToken(43),
      webhookUrl: `${location.origin}/api/v1/events`,
    };
    const { secret: _s, webhookUrl: _w, ...summaryKey } = k;
    (apiKeys[brandId] ??= []).unshift(summaryKey);
    return k;
  },
  async revokeApiKey(brandId, keyId) {
    await wait();
    const k = apiKeys[brandId]?.find((x) => x.id === keyId);
    if (k) k.revokedAt = new Date().toISOString();
  },
  async getFieldMapping(brandId) {
    await wait();
    return { rules: structuredClone(mappings[brandId] ?? []) };
  },
  async putFieldMapping(brandId, rules) {
    await wait();
    mappings[brandId] = structuredClone(rules);
    return { rules };
  },
  async connectionTest(brandId, sample) {
    await wait(300);
    const rules = mappings[brandId] ?? [];
    const list: unknown[] =
      sample && typeof sample === "object" && !Array.isArray(sample) && Array.isArray((sample as { events?: unknown }).events)
        ? (sample as { events: unknown[] }).events
        : Array.isArray(sample) ? sample : [sample];
    const results = list.slice(0, 500).map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, mapped: item, reason: "evento deve ser um objeto" };
      const src = item as Record<string, unknown>;
      const mapped: Record<string, unknown> = { ...src };
      for (const r of rules) {
        if (r.from in src) {
          let v = src[r.from];
          if (r.transform === "cents_to_decimal" && typeof v === "number") v = (v / 100).toFixed(2);
          if (r.transform === "unix_to_iso" && typeof v === "number") v = new Date(v * 1000).toISOString();
          if (r.transform === "lowercase" && typeof v === "string") v = v.toLowerCase();
          if (r.transform === "status_map" && r.map && typeof v === "string") v = r.map[v] ?? v;
          delete mapped[r.from];
          mapped[r.to] = v;
        }
      }
      const parsed = crmEventSchema.safeParse(mapped);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return { ok: false, mapped, reason: `invalid_payload: ${issue?.path.join(".") || "evento"}: ${issue?.message ?? "invalido"}`, details: parsed.error.issues.slice(0, 10) };
      }
      const ageMs = Date.now() - new Date(parsed.data.occurred_at).getTime();
      if (ageMs < -TIME_RULES.maxFutureSkewMinutes * 60_000) return { ok: false, mapped: parsed.data, reason: "occurred_at_in_future" };
      return {
        ok: true,
        mapped: parsed.data,
        type: parsed.data.type,
        historical: ageMs > TIME_RULES.historicalAfterDays * 86_400_000,
        fresh: ageMs <= 120 * 60_000,
      };
    });
    return { ok: results.length > 0 && results.every((result) => result.ok), rulesApplied: rules.length, results };
  },
  async validateIntegration(brandId) {
    await wait(300);
    const events = eventLog[brandId] ?? [];
    const counts = new Map<string, number>();
    for (const event of events) counts.set(event.type, (counts.get(event.type) ?? 0) + 1);
    const required = ["cadastro", "deposito"];
    const recommended = ["deposito_iniciado", "saque_solicitado", "saque_pago", "chargeback", "autoexclusao"];
    return {
      brandId, windowDays: 30, score: events.length ? 100 : 0, timezone: "UTC", currency: "USD",
      totals: { events: events.length, accepted: events.filter((e) => e.status !== "rejected").length, rejected: events.filter((e) => e.status === "rejected").length },
      eventTypes: [...counts].map(([type, count]) => ({ type, count, rejected: events.filter((e) => e.type === type && e.status === "rejected").length })),
      reports: [
        { reportType: "players", eventTypes: ["cadastro"], limitedFeatures: ["automations", "agents"] },
        { reportType: "deposits", eventTypes: ["deposito"], limitedFeatures: ["real_profit", "automations", "agents", "profit_proof"] },
        { reportType: "withdrawals", eventTypes: ["saque_solicitado", "saque_pago"], limitedFeatures: ["real_profit", "money_queue", "withdrawal_radar"] },
        { reportType: "bets_ggr", eventTypes: ["aposta", "resumo_apostas"], limitedFeatures: ["real_profit", "game_analytics"] },
        { reportType: "bonuses", eventTypes: ["bonus_concedido"], limitedFeatures: ["real_profit", "bonus_effectiveness"] },
        { reportType: "payment_transactions", eventTypes: [], limitedFeatures: ["payment_fees"] },
      ].map((row) => { const n = row.eventTypes.reduce((sum, type) => sum + (counts.get(type) ?? 0), 0); return { reportType: row.reportType, events: n, arrived: n > 0, limitedFeatures: row.reportType === "payment_transactions" || !n ? row.limitedFeatures : [] }; }),
      missingRequiredEvents: required.filter((type) => !counts.has(type)),
      missingRecommendedEvents: recommended.filter((type) => !counts.has(type)),
      duplicates: { eventIds: 0, transactions: 0 }, delayedEvents: 0,
      currencyIssues: { mismatched: 0, missing: 0 }, timezoneIssues: { rejectedTimestamp: 0, acceptedWithoutOffset: 0 }, requiredFields: [],
    };
  },
  async getSpreadsheetMappings(brandId) {
    await wait();
    return { mappings: Object.entries(sheetMappings[brandId] ?? {}).map(([reportType, rules]) => ({ reportType: reportType as SpreadsheetReport, rules: structuredClone(rules ?? []) })) };
  },
  async suggestSpreadsheetMapping(_brandId, input) {
    await wait(150);
    const text = atob(input.contentBase64);
    const header = (text.split(/\r?\n/, 1)[0] ?? "").replace(/^\uFEFF/, "");
    const headers = header.split(/[,;\t]/).map((v) => v.replace(/^"|"$/g, "").trim());
    const fields = ["player_id", "name", "phone", "email", "amount", "currency", "occurred_at", "transaction_id", "status", "method", "gateway", "fee", "bet_id", "stake", "payout", "category", "game_id", "provider", "bonus_grant_id", "bonus_type", "country"];
    const rules = headers.flatMap((from) => {
      const match = fields.find((f) => f.replaceAll("_", "") === from.toLowerCase().replace(/[\s_\-]/g, ""));
      return match ? [{ from, to: match }] : [];
    });
    return { reportType: input.reportType, headers, rules, preview: [], rowCount: text.split(/\r?\n/).length - 1, aiUsed: false, mappingReused: false, fields };
  },
  async saveSpreadsheetMapping(brandId, input) {
    await wait();
    const byReport = sheetMappings[brandId] ??= {};
    byReport[input.reportType] = structuredClone(input.rules);
    return { saved: true };
  },
  async importSpreadsheet(brandId, input) {
    await wait(250);
    const text = atob(input.contentBase64);
    const rows = Math.max(0, text.split(/\r?\n/).length - 1);
    for (let i = 0; i < rows; i++) logEvent(brandId, input.reportType === "players" ? "cadastro" : input.reportType === "deposits" ? "deposito" : input.reportType === "withdrawals" ? "saque_solicitado" : input.reportType === "bets_ggr" ? "aposta" : input.reportType === "bonuses" ? "bonus_concedido" : "deposito", `sheet-row-${i}`);
    return { reportType: input.reportType, rowCount: rows, accepted: rows, duplicate: 0, rejected: 0, rejectedRows: [], duplicateRows: [] };
  },
  async getSpreadsheetSchedules(brandId) {
    await wait();
    return { schedules: structuredClone(spreadsheetSchedules[brandId] ?? []) };
  },
  async createSpreadsheetSchedule(brandId, input) {
    await wait();
    const schedule: SpreadsheetUrlSchedule = { id: `mock-schedule-${Date.now()}`, reportType: input.reportType, filename: input.filename, intervalSeconds: input.intervalSeconds, active: true, nextRunAt: new Date(Date.now() + input.intervalSeconds * 1000).toISOString(), lastRunAt: null, lastStatus: null, lastError: null, lastResult: { accepted: 0, duplicate: 0, rejected: 0, rejectedRows: [] } };
    (spreadsheetSchedules[brandId] ??= []).push(schedule);
    return structuredClone(schedule);
  },
  async deleteSpreadsheetSchedule(brandId, scheduleId) {
    await wait();
    spreadsheetSchedules[brandId] = (spreadsheetSchedules[brandId] ?? []).filter((schedule) => schedule.id !== scheduleId);
  },
  async getPixelSetup(brandId) {
    await wait();
    return structuredClone(pixelConfigs[brandId] ?? { configured: false, publicKey: null, origins: [], recordingUntil: null, snippet: null,
      funnel: { views: 0, signups: 0, logins: 0, unconfirmed_deposits: 0, confirmed_deposits: 0 }, recordingHints: [] });
  },
  async configurePixel(brandId, input) {
    await wait();
    const publicKey = pixelConfigs[brandId]?.publicKey ?? `mock-pixel-${brandId}`;
    const snippet = `<script async src="https://crm.example/api/v1/public/pixel.js" data-key="${publicKey}"></script>`;
    const recordingUntil = input.recordingMinutes ? new Date(Date.now() + input.recordingMinutes * 60_000).toISOString() : null;
    pixelConfigs[brandId] = { configured: true, publicKey, origins: input.origins, recordingUntil, snippet,
      funnel: pixelConfigs[brandId]?.funnel ?? { views: 0, signups: 0, logins: 0, unconfirmed_deposits: 0, confirmed_deposits: 0 }, recordingHints: [] };
    return { configured: true, publicKey, origins: input.origins, recordingUntil, snippet };
  },
  async listEvents(brandId, { status, type, cursor }) {
    await wait();
    let list = eventLog[brandId] ?? [];
    if (status) list = list.filter((e) => e.status === status);
    if (type) list = list.filter((e) => e.type === type);
    const start = cursor ? Number(cursor) : 0;
    const items = list.slice(start, start + 30);
    return { items: structuredClone(items), nextCursor: start + 30 < list.length ? String(start + 30) : null, total: list.length };
  },
  async reprocessEvent(brandId, eventId) {
    await wait();
    const e = eventLog[brandId]?.find((x) => x.id === eventId);
    if (e) {
      e.status = "processed";
      e.reason = null;
    }
  },

  async getBoard(f, perColumn = 50): Promise<BoardResponse> {
    ensureSeed();
    requireSession();
    await wait(180);
    const now = Date.now();
    const list = players.filter((p) => allowed(p, { ...f, temperature: undefined }));
    const cards = list.map(card);
    const columns: BoardColumn[] = BOARD_ORDER.filter((t) => !f.temperature?.length || f.temperature.includes(t)).map((t) => {
      const inCol = sortCards(t, cards.filter((c) => c.temperature === t));
      const yesterday = list.filter((p) => tempAt(p, now - DAY) === t && (p.registeredAt ?? 0) <= now - DAY).length;
      return {
        temperature: t,
        count: inCol.length,
        deltaVsYesterday: inCol.length - yesterday,
        sumDepositedBase: fmt(inCol.reduce((s, c) => s + Number(c.totalDepositedBase), 0)),
        revenueAtRiskBase: fmt(inCol.reduce((s, c) => s + Number(c.revenueAtRiskBase), 0)),
        cards: inCol.slice(0, perColumn),
        nextCursor: inCol.length > perColumn ? String(perColumn) : null,
      };
    });
    return { baseCurrency: BASE_CURRENCY, generatedAt: new Date().toISOString(), columns };
  },
  async getColumn(t, f, cursor) {
    await wait();
    const cards = sortCards(t, players.filter((p) => allowed(p, { ...f, temperature: undefined })).map(card).filter((c) => c.temperature === t));
    const start = cursor ? Number(cursor) : 0;
    return { items: cards.slice(start, start + 50), nextCursor: start + 50 < cards.length ? String(start + 50) : null, total: cards.length };
  },
  async listPlayers(f, cursor, limit = 50): Promise<Paginated<PlayerCard>> {
    ensureSeed();
    requireSession();
    await wait();
    const cards = players
      .map((p) => [p, card(p)] as const)
      .filter(([p, c]) => allowed(p, f, c))
      .map(([, c]) => c)
      .sort((a, b) => (b.lastDepositAt ?? b.registeredAt ?? "").localeCompare(a.lastDepositAt ?? a.registeredAt ?? ""));
    const start = cursor ? Number(cursor) : 0;
    return { items: cards.slice(start, start + limit), nextCursor: start + limit < cards.length ? String(start + limit) : null, total: cards.length };
  },
  async getPlayer(id) {
    await wait();
    const p = playerById.get(id);
    if (!p) throw new ApiRequestError(404, "not_found", "Jogador não encontrado");
    return detail(p);
  },
  async revealPhone(id) {
    await wait(200);
    const p = playerById.get(id);
    if (!me.permissions.includes("players.read_full_phone")) throw new ApiRequestError(403, "forbidden", "Sem permissão");
    return { phone: p?.phone ?? "" };
  },
  async patchPlayer(id, patch) {
    await wait();
    const p = playerById.get(id)!;
    if (patch.tags) p.tags = patch.tags;
    if (patch.assigneeId !== undefined) p.assignee = agents.find((a) => a.id === patch.assigneeId) ?? null;
    return detail(p);
  },
  async addNote(id, text) {
    await wait();
    playerById.get(id)!.notes.push({ at: Date.now(), author: me.name, text });
  },
  async movePlayer(id, temperature, lock) {
    await wait();
    const p = playerById.get(id)!;
    const now = Date.now();
    const from = tempAt(p, now);
    if (lock) {
      p.locked = true;
      p.lockedTemp = temperature;
      p.manualMoves.push({ at: now, from, to: temperature });
    } else {
      p.locked = false;
      p.lockedTemp = null;
    }
    const c = card(p);
    emit({ type: "player.updated", card: c, from, to: c.temperature });
    return c;
  },
  async exportPlayers(f) {
    if (!me.permissions.includes("players.export")) throw new ApiRequestError(403, "forbidden", "Sem permissão para exportar");
    const rows = players.filter((p) => allowed(p, f)).map(card);
    const head = ["id_casa", "casa", "nome", "celular", "temperatura", "depositos", "total", "moeda", "dias_sem_depositar", "origem"];
    const lines = rows.map((c) =>
      [c.externalId, brandById(c.brandId)?.name, c.name ?? "", c.phoneMasked ?? "", c.temperature, c.depositCount, c.totalDeposited.amount, c.totalDeposited.currency, c.daysSinceLastDeposit ?? "", c.source.label ?? c.source.type]
        .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`)
        .join(","),
    );
    const watermark = `# Exportado por ${me.email} em ${new Date().toISOString()} — uso interno`;
    const blob = new Blob([[watermark, head.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `jogadores-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  },

  async dashboard({ brandId, from, to, timezone }) {
    ensureSeed();
    requireSession();
    await wait(200);
    return summary(brandId, from, to, timezone);
  },

  async listUsers() {
    await wait();
    return structuredClone(users);
  },
  async createUser(input) {
    await wait(250);
    const u: UserItem = { id: uid("u"), ...input, createdAt: new Date().toISOString(), lastLoginAt: null };
    users.push(u);
    return { ...u, tempPassword: randomToken(12) };
  },
  async updateUser(id, patch) {
    await wait();
    const u = users.find((x) => x.id === id)!;
    Object.assign(u, patch);
    return structuredClone(u);
  },

  subscribe(handler) {
    ensureSeed();
    listeners.add(handler);
    if (!ticker) ticker = setInterval(tick, 2500);
    return () => {
      listeners.delete(handler);
      if (!listeners.size && ticker) {
        clearInterval(ticker);
        ticker = null;
      }
    };
  },
  ...mockExtensions({
    brands,
    agents,
    cards: () => players.filter((p) => !p.incomplete).map(card),
    getMe: () => me,
    setSession: (u) => {
      me = u;
      localStorage.setItem(SESSION_KEY, JSON.stringify(u));
    },
    ensureSeed,
  }),
};

export type { Role, Locale };
