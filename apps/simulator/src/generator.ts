/**
 * Gerador de jogadores e eventos do contrato v1.
 * Funcao pura e reprodutivel: mesma semente + mesmas opcoes = mesmos eventos.
 * Cada evento sai com `_t` (ms, uso interno: ordenacao e gabarito); o remetente remove `_t` antes de enviar.
 */
import type { GameCategory } from "@crm/shared";
import { Rng } from "./rng.js";
import { getCountry, usdToLocal, type CountryProfile } from "./countries.js";
import { toZonedIso, localDate, MINUTE, HOUR, DAY } from "./time.js";

export const PROFILES = [
  "casual",
  "recorrente",
  "baleia",
  "cacador_bonus",
  "some_apos_ftd",
  "nunca_deposita",
  "pendente_nao_paga",
  "recusado_gateway",
  "autoexcluido",
  "fraude_influenciador",
] as const;
export type Profile = (typeof PROFILES)[number];

/** Pesos padrao de cada perfil (soma livre). */
export const DEFAULT_PROFILE_MIX: Record<Profile, number> = {
  casual: 28,
  recorrente: 15,
  baleia: 3,
  cacador_bonus: 7,
  some_apos_ftd: 15,
  nunca_deposita: 16,
  pendente_nao_paga: 5,
  recusado_gateway: 5,
  autoexcluido: 3,
  fraude_influenciador: 3,
};

export interface SimOptions {
  seed: number;
  players: number;
  country: string;
  /** Moeda da casa. Padrao: moeda do pais. Aceita cripto (USDT). */
  currency?: string;
  /** Fuso da casa (IANA). Padrao: fuso do pais. */
  timezone?: string;
  /** Inicio da janela de cadastros. */
  start: Date;
  /** "Agora" da simulacao: nada acontece depois disso. */
  end: Date;
  /** 3 a 5 influenciadores legitimos (+1 fraudulento). */
  influencers?: number;
  /** Gera tambem eventos `aposta` individuais (volume maior). */
  betsDetail?: boolean;
  profileMix?: Partial<Record<Profile, number>>;
  /** Prefixo dos IDs (evita colisao entre execucoes). Padrao: `s<seed>`. */
  idPrefix?: string;
}

export interface SimEvent {
  _t: number;
  event_id: string;
  type: string;
  occurred_at: string;
  player_id: string;
  [k: string]: unknown;
}

export interface SimInfluencer {
  refId: string;
  name: string;
  fraudulent: boolean;
}

export interface SimPlayer {
  playerId: string;
  profile: Profile;
  name: string;
  phone: string;
  country: string;
  registeredAt: number;
  refId: string | null;
  source: "influencer" | "ad" | "organic";
  selfExcludedAt: number | null;
  favoriteCategory: GameCategory;
}

export interface SimResult {
  options: Required<Pick<SimOptions, "seed" | "players" | "country">> & { currency: string; timezone: string; start: string; end: string };
  influencers: SimInfluencer[];
  players: SimPlayer[];
  events: SimEvent[];
}

const INFLUENCER_NAMES = ["Rei do Green", "Lucky Lily", "Mestre das Odds", "Dragon Bet TV", "Sorte Grande", "Jackpot Jay"];

interface PlayerBehavior {
  ftdDelayMeanMs: number;
  intervalMeanMs: number;
  continueProb: number;
  medianUsd: number;
  spread: number;
  maxDeposits: number;
}

const BEHAVIOR: Record<Profile, PlayerBehavior> = {
  casual: { ftdDelayMeanMs: 6 * HOUR, intervalMeanMs: 6 * DAY, continueProb: 0.72, medianUsd: 15, spread: 0.6, maxDeposits: 30 },
  recorrente: { ftdDelayMeanMs: 2 * HOUR, intervalMeanMs: 2 * DAY, continueProb: 0.93, medianUsd: 25, spread: 0.55, maxDeposits: 80 },
  baleia: { ftdDelayMeanMs: 1 * HOUR, intervalMeanMs: 1 * DAY, continueProb: 0.95, medianUsd: 400, spread: 0.8, maxDeposits: 120 },
  cacador_bonus: { ftdDelayMeanMs: 1 * HOUR, intervalMeanMs: 4 * DAY, continueProb: 0.6, medianUsd: 20, spread: 0.4, maxDeposits: 10 },
  some_apos_ftd: { ftdDelayMeanMs: 4 * HOUR, intervalMeanMs: DAY, continueProb: 0, medianUsd: 12, spread: 0.5, maxDeposits: 1 },
  nunca_deposita: { ftdDelayMeanMs: 0, intervalMeanMs: 0, continueProb: 0, medianUsd: 10, spread: 0.4, maxDeposits: 0 },
  pendente_nao_paga: { ftdDelayMeanMs: 3 * HOUR, intervalMeanMs: 5 * DAY, continueProb: 0.5, medianUsd: 15, spread: 0.5, maxDeposits: 5 },
  recusado_gateway: { ftdDelayMeanMs: 2 * HOUR, intervalMeanMs: 5 * DAY, continueProb: 0.7, medianUsd: 18, spread: 0.5, maxDeposits: 20 },
  autoexcluido: { ftdDelayMeanMs: 2 * HOUR, intervalMeanMs: 1.5 * DAY, continueProb: 0.95, medianUsd: 30, spread: 0.6, maxDeposits: 60 },
  fraude_influenciador: { ftdDelayMeanMs: 20 * MINUTE, intervalMeanMs: DAY, continueProb: 0, medianUsd: 5, spread: 0.05, maxDeposits: 1 },
};

const CATEGORIES: readonly GameCategory[] = ["esporte", "cassino", "crash", "ao_vivo", "outro"];

function methodsFor(country: string, currency: string): readonly string[] {
  if (currency === "USDT") return ["crypto"];
  if (country === "BR") return ["pix"];
  if (country === "CO") return ["pse", "nequi", "bank_transfer"];
  if (country === "IN") return ["upi", "card"];
  return ["card", "bank_transfer", "ewallet", "crypto"];
}

export function generate(opts: SimOptions): SimResult {
  const rng = new Rng(opts.seed);
  const country = getCountry(opts.country);
  const currency = (opts.currency ?? country.currency).toUpperCase();
  const tz = opts.timezone ?? country.timezone;
  const start = opts.start.getTime();
  const end = opts.end.getTime();
  if (!(end > start)) throw new Error("end deve ser maior que start");
  const prefix = opts.idPrefix ?? `s${opts.seed}`;
  const mix = { ...DEFAULT_PROFILE_MIX, ...(opts.profileMix ?? {}) };
  const mixEntries = PROFILES.map((p) => [p, mix[p]] as const).filter(([, w]) => w > 0);

  const nInf = Math.min(5, Math.max(3, opts.influencers ?? 4));
  const influencers: SimInfluencer[] = [];
  for (let i = 0; i < nInf; i++) {
    influencers.push({ refId: `INF-${String(i + 1).padStart(4, "0")}`, name: INFLUENCER_NAMES[i % INFLUENCER_NAMES.length]!, fraudulent: false });
  }
  const fraudInf: SimInfluencer = { refId: "INF-0666", name: "Promo Express", fraudulent: true };
  influencers.push(fraudInf);

  // Aparelho e IP compartilhados pelo cluster de fraude.
  const fraudDevice = `dev-${rng.hex(16)}`;
  const fraudIp = `45.${rng.int(10, 250)}.${rng.int(0, 255)}.${rng.int(1, 254)}`;

  const players: SimPlayer[] = [];
  const events: SimEvent[] = [];
  let seq = 0;
  const methods = methodsFor(country.iso2, currency);

  const push = (t: number, playerId: string, type: string, fields: Record<string, unknown>, eventId?: string) => {
    if (t > end) return;
    seq++;
    events.push({
      _t: Math.round(t),
      event_id: eventId ?? `${prefix}-${type}-${seq.toString(36)}`,
      type,
      occurred_at: toZonedIso(new Date(Math.round(t)), tz),
      player_id: playerId,
      ...fields,
    });
  };

  for (let i = 0; i < opts.players; i++) {
    const profile = rng.weighted(mixEntries);
    const playerId = `${prefix}_u${String(i + 1).padStart(5, "0")}`;
    const pc: CountryProfile = rng.chance(0.9) ? country : getCountry(rng.pick(country.iso2 === "CO" ? ["CO", "MX"] : ["BR", "PH", "IN", "US", "MX", "ID", "VN", "TH", "NG"]));
    const name = `${rng.pick(pc.firstNames)} ${rng.pick(pc.lastNames)}`;
    const phone = pc.phone(rng);
    const regAt = start + rng.next() * (end - start);
    const b = BEHAVIOR[profile];
    const favoriteCategory = rng.pick(CATEGORIES);

    let refId: string | null = null;
    let source: SimPlayer["source"];
    const profileFields: Record<string, unknown> = {};
    if (profile === "fraude_influenciador") {
      refId = fraudInf.refId;
      source = "influencer";
    } else {
      source = rng.weighted([["influencer", 35], ["ad", 40], ["organic", 25]] as const);
      if (source === "influencer") refId = rng.pick(influencers.filter((x) => !x.fraudulent)).refId;
    }
    if (refId) Object.assign(profileFields, { ref_id: refId, utm_source: "influencer", utm_medium: "referral" });
    if (source === "ad") {
      const campaign = rng.pick(["lancamento", "black-friday", "cassino-ao-vivo", "crash-promo"]);
      const ts = Math.floor(regAt / 1000) - rng.int(30, 600);
      Object.assign(profileFields, {
        utm_source: "facebook",
        utm_medium: "paid",
        utm_campaign: campaign,
        campaign_id: `23${rng.digits(13)}`,
        adset_id: `23${rng.digits(13)}`,
        ad_id: `23${rng.digits(13)}`,
        fbp: `fb.1.${ts * 1000}.${rng.digits(10)}`,
        fbc: `fb.1.${ts * 1000}.IwAR${rng.hex(24)}`,
      });
    }
    const device = profile === "fraude_influenciador" ? fraudDevice : `dev-${rng.hex(16)}`;
    const ip = profile === "fraude_influenciador" ? fraudIp : `${rng.int(100, 200)}.${rng.int(0, 255)}.${rng.int(0, 255)}.${rng.int(1, 254)}`;
    const userAgent = rng.pick([
      "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
    ]);

    const player: SimPlayer = { playerId, profile, name, phone, country: pc.iso2, registeredAt: regAt, refId, source, selfExcludedAt: null, favoriteCategory };
    players.push(player);

    push(regAt, playerId, "cadastro", {
      name,
      phone,
      email: rng.chance(0.7) ? `${name.toLowerCase().normalize("NFD").replace(/[^a-z]/g, "")}${rng.int(1, 999)}@exemplo.test` : undefined,
      country: pc.iso2,
      language: pc.language,
      currency,
      ...profileFields,
      ip,
      user_agent: userAgent,
      device_id: device,
      birth_year: rng.int(1962, 2004),
      marketing_consent: { whatsapp: rng.chance(0.85), email: rng.chance(0.6), sms: rng.chance(0.4) },
    });

    // Logins esporadicos
    const loginCount = rng.int(0, 3);
    for (let k = 0; k < loginCount; k++) push(regAt + rng.next() * Math.min(end - regAt, 10 * DAY), playerId, "login", { ip, device_id: device, user_agent: userAgent });

    // Atualizacao de cadastro (5%)
    if (rng.chance(0.05)) push(regAt + rng.exp(2 * DAY), playerId, "atualizacao_jogador", { email: `novo.${playerId}@exemplo.test` });

    // Ticket de suporte (3%)
    if (rng.chance(0.03)) {
      const tOpen = regAt + rng.exp(3 * DAY);
      const ticketId = `tk-${playerId}`;
      push(tOpen, playerId, "ticket_aberto", { ticket_id: ticketId, subject: rng.pick(["Depósito não caiu", "Dúvida sobre bônus", "Saque atrasado"]) });
      push(tOpen + rng.exp(8 * HOUR), playerId, "ticket_resolvido", { ticket_id: ticketId });
    }

    if (profile === "nunca_deposita") {
      if (rng.chance(0.3)) {
        const tx = `${prefix}-tx-${rng.hex(10)}`;
        const t = regAt + rng.exp(5 * HOUR);
        push(t, playerId, "deposito_iniciado", { transaction_id: tx, amount: usdToLocal(rng.logNormal(10, 0.3), country, currency), currency, method: rng.pick(methods), gateway: "gw_alpha" });
        push(t + rng.int(30, 60) * MINUTE, playerId, "deposito_falhou", { transaction_id: tx, reason: "expirado", gateway: "gw_alpha" });
      }
      continue;
    }

    // KYC
    if (rng.chance(0.6)) {
      const tk = regAt + rng.exp(3 * HOUR);
      push(tk, playerId, "kyc", { status: "pendente" });
      push(tk + rng.exp(6 * HOUR), playerId, "kyc", { status: rng.chance(0.92) ? "aprovado" : "rejeitado" });
    }

    // Autoexclusao: em algum momento entre 3 e 10 dias depois do cadastro
    const selfExclAt = profile === "autoexcluido" ? regAt + rng.float(3, 10) * DAY : Infinity;
    if (selfExclAt <= end) {
      player.selfExcludedAt = selfExclAt;
      push(selfExclAt, playerId, "autoexclusao", { active: true, scope: "total", until: toZonedIso(new Date(selfExclAt + 180 * DAY), tz) });
    }

    // Depositos
    const depositTimes: number[] = [];
    let t = regAt + Math.max(20 * MINUTE, rng.exp(b.ftdDelayMeanMs));

    if (profile === "pendente_nao_paga") {
      // Gera o pagamento e nao paga (1 a 2 vezes). 30% acabam pagando depois.
      const tries = rng.int(1, 2);
      for (let k = 0; k < tries; k++) {
        const tx = `${prefix}-tx-${rng.hex(10)}`;
        const tk = t + k * rng.exp(6 * HOUR);
        push(tk, playerId, "deposito_iniciado", { transaction_id: tx, amount: usdToLocal(rng.logNormal(b.medianUsd, b.spread), country, currency), currency, method: rng.pick(methods), gateway: rng.pick(["gw_alpha", "gw_beta"]) });
        if (rng.chance(0.5)) push(tk + rng.int(30, 90) * MINUTE, playerId, "deposito_falhou", { transaction_id: tx, reason: "expirado" });
      }
      if (!rng.chance(0.3)) continue;
      t = t + rng.float(1, 3) * DAY;
    }

    for (let n = 0; n < b.maxDeposits; n++) {
      if (t > end || t >= selfExclAt) break;
      const amountUsd = Math.max(1, rng.logNormal(b.medianUsd, b.spread));
      const amount = usdToLocal(amountUsd, country, currency);
      const tx = `${prefix}-tx-${rng.hex(12)}`;
      const method = rng.pick(methods);
      let gateway = rng.weighted([["gw_alpha", 70], ["gw_beta", 30]] as const);

      // Recusado pelo gateway: tenta no gw_beta, falha, 60% tentam de novo no gw_alpha
      if (profile === "recusado_gateway" && n === 0) {
        const txFail = `${prefix}-tx-${rng.hex(12)}`;
        push(t - 8 * MINUTE, playerId, "deposito_iniciado", { transaction_id: txFail, amount, currency, method, gateway: "gw_beta" });
        push(t - 7 * MINUTE, playerId, "deposito_falhou", { transaction_id: txFail, reason: "recusado", amount, currency, method, gateway: "gw_beta", detail: "Transação negada pelo emissor" });
        if (!rng.chance(0.6)) break;
        gateway = "gw_alpha";
      }

      push(t - rng.int(3, 15) * MINUTE, playerId, "login", { ip, device_id: device, user_agent: userAgent });
      if (rng.chance(0.6)) push(t - rng.int(1, 4) * MINUTE, playerId, "deposito_iniciado", { transaction_id: tx, amount, currency, method, gateway });
      const dep: Record<string, unknown> = { transaction_id: tx, amount, currency, method, gateway };
      if (n === 0 && rng.chance(0.5)) dep.is_first = true;
      push(t, playerId, "deposito", dep, `${prefix}-dep-${tx}`);
      if (t <= end) depositTimes.push(t);

      // Bonus (cacador: sempre; demais: 15%)
      if (profile === "cacador_bonus" || rng.chance(0.15)) {
        const grant = `${prefix}-bg-${rng.hex(10)}`;
        const bonusAmount = usdToLocal(amountUsd * (profile === "cacador_bonus" ? 1 : 0.5), country, currency);
        push(t + 1 * MINUTE, playerId, "bonus_concedido", { bonus_grant_id: grant, amount: bonusAmount, currency, bonus_id: rng.pick(["BOAS-VINDAS-100", "RELOAD-50", "CASHBACK-10"]), bonus_type: "deposito" });
        if (profile === "cacador_bonus") {
          const tDone = t + rng.float(0.5, 2) * DAY;
          push(tDone, playerId, "bonus_cumprido", { bonus_grant_id: grant, converted_amount: bonusAmount });
          const txW = `${prefix}-wd-${rng.hex(10)}`;
          const tW = tDone + rng.float(1, 48) * HOUR; // saque < 72h apos cumprir o rollover (sinal de abuso)
          push(tW, playerId, "saque_solicitado", { transaction_id: txW, amount: usdToLocal(amountUsd * 1.6, country, currency), currency, method });
          push(tW + rng.float(1, 12) * HOUR, playerId, "saque_pago", { transaction_id: txW, amount: usdToLocal(amountUsd * 1.6, country, currency), currency });
        } else if (rng.chance(0.3)) {
          push(t + rng.float(1, 5) * DAY, playerId, "bonus_cancelado", { bonus_grant_id: grant, reason: "expirou" });
        }
      }

      // Saque comum (12%)
      if (profile !== "cacador_bonus" && rng.chance(0.12)) {
        const txW = `${prefix}-wd-${rng.hex(10)}`;
        const tW = t + rng.float(2, 30) * HOUR;
        const wAmount = usdToLocal(amountUsd * rng.float(1.2, 3), country, currency);
        push(tW, playerId, "saque_solicitado", { transaction_id: txW, amount: wAmount, currency, method });
        const outcome = rng.weighted([["pago", 85], ["recusado", 7], ["cancelado", 8]] as const);
        if (outcome === "pago") push(tW + rng.float(0.2, 24) * HOUR, playerId, "saque_pago", { transaction_id: txW, amount: wAmount, currency });
        else if (outcome === "recusado") push(tW + rng.float(1, 24) * HOUR, playerId, "saque_recusado", { transaction_id: txW, reason: "Dados bancários divergentes" });
        else push(tW + rng.float(0.1, 6) * HOUR, playerId, "saque_cancelado", { transaction_id: txW, reason: "Cancelado pelo jogador" });
      }

      // Chargeback raro (1%)
      if (rng.chance(0.01)) push(t + rng.float(2, 10) * DAY, playerId, "chargeback", { transaction_id: tx, amount, currency, reason: "Contestação no cartão" });

      // Apostas individuais (opcional)
      if (opts.betsDetail) {
        const nb = rng.int(1, 3);
        for (let k = 0; k < nb; k++) {
          const stake = amountUsd * rng.float(0.1, 0.5);
          push(t + rng.float(5, 120) * MINUTE, playerId, "aposta", {
            bet_id: `${prefix}-bet-${rng.hex(12)}`,
            stake: usdToLocal(stake, country, currency),
            payout: rng.chance(0.45) ? usdToLocal(stake * rng.float(1.2, 3), country, currency) : "0.00",
            currency,
            category: rng.chance(0.75) ? favoriteCategory : rng.pick(CATEGORIES),
            game_id: `game-${rng.int(1, 40)}`,
            provider: GAME_CATALOG[rng.int(0, GAME_CATALOG.length - 1)]!.provider,
          });
        }
      }

      if (!rng.chance(b.continueProb)) break;
      t = t + Math.max(30 * MINUTE, rng.exp(b.intervalMeanMs));
    }

    // Resumo diario de apostas: nos dias com deposito (no fuso da casa)
    const byDay = new Map<string, number[]>();
    for (const dt of depositTimes) {
      const d = localDate(new Date(dt), tz);
      byDay.set(d, [...(byDay.get(d) ?? []), dt]);
    }
    for (const [date, times] of byDay) {
      const lastT = Math.max(...times);
      const reportAt = lastT + rng.float(6, 20) * HOUR; // a casa manda o resumo depois que o dia fecha (aproximado)
      const stakeUsd = times.length * b.medianUsd * rng.float(2, 6);
      const payoutUsd = stakeUsd * rng.float(0.82, 1.02);
      const cats = [favoriteCategory, rng.pick(CATEGORIES)];
      const split = rng.float(0.6, 0.9);
      const catStake = [stakeUsd * split, stakeUsd * (1 - split)];
      const byGame = buildByGame(playerId, date, stakeUsd, payoutUsd, country, currency);
      push(
        reportAt,
        playerId,
        "resumo_apostas",
        {
          date,
          by_game: byGame,
          bets_count: rng.int(5, 60) * times.length,
          stake: usdToLocal(stakeUsd, country, currency),
          payout: usdToLocal(payoutUsd, country, currency),
          currency,
          valid_stake: usdToLocal(stakeUsd * 0.95, country, currency),
          by_category: cats[0] === cats[1]
            ? [{ category: cats[0], stake: usdToLocal(stakeUsd, country, currency), payout: usdToLocal(payoutUsd, country, currency), bets_count: rng.int(5, 60) }]
            : cats.map((c, idx) => ({ category: c, stake: usdToLocal(catStake[idx]!, country, currency), payout: usdToLocal(catStake[idx]! * rng.float(0.8, 1.05), country, currency), bets_count: rng.int(2, 40) })),
        },
        `sum-${playerId}-${date}`,
      );
    }
  }

  // Remove campos undefined e ordena por tempo
  for (const e of events) for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  events.sort((a, b) => a._t - b._t);

  return {
    options: { seed: opts.seed, players: opts.players, country: country.iso2, currency, timezone: tz, start: new Date(start).toISOString(), end: new Date(end).toISOString() },
    influencers,
    players,
    events,
  };
}

/** Catalogo de jogos do simulador (v1.1 do contrato): varios provedores, incluindo os jogos do criador do CAIYUAN (royalty 0). */
export const GAME_CATALOG = [
  { game_id: "pg-fortune-tiger", provider: "pgsoft", weight: 30 },
  { game_id: "pg-fortune-ox", provider: "pgsoft", weight: 12 },
  { game_id: "pp-gates-olympus", provider: "pragmatic", weight: 22 },
  { game_id: "pp-sweet-bonanza", provider: "pragmatic", weight: 14 },
  { game_id: "evo-lightning-roulette", provider: "evolution", weight: 10 },
  { game_id: "cy-crash-dragon", provider: "caiyuan-originals", weight: 8 },
  { game_id: "cy-lucky-koi", provider: "caiyuan-originals", weight: 4 },
] as const;

/** Hash deterministico (nao consome o gerador aleatorio: nao altera as sequencias ja existentes). */
function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** by_game do resumo diario: 2 a 4 jogos de provedores variados; os pesos somam o stake total. */
export function buildByGame(playerId: string, date: string, stakeUsd: number, payoutUsd: number, country: CountryProfile, currency: string) {
  const h = hash32(`${playerId}|${date}`);
  const n = 2 + (h % 3);
  const picks: (typeof GAME_CATALOG)[number][] = [];
  for (let i = 0; i < n; i++) {
    const g = GAME_CATALOG[hash32(`${playerId}|${date}|${i}`) % GAME_CATALOG.length]!;
    if (!picks.includes(g)) picks.push(g);
  }
  const total = picks.reduce((a, g) => a + g.weight, 0);
  return picks.map((g, i) => {
    const share = g.weight / total;
    const st = stakeUsd * share;
    const adj = 0.9 + ((hash32(`${playerId}|${date}|p${i}`) % 21) / 100); // 0.90..1.10
    return {
      game_id: g.game_id,
      provider: g.provider,
      stake: usdToLocal(st, country, currency),
      payout: usdToLocal(payoutUsd * share * adj, country, currency),
      bets_count: 3 + (hash32(`${playerId}|${date}|b${i}`) % 30),
    };
  });
}

/** Remove campos internos antes do envio. */
export function toWire(e: SimEvent): Record<string, unknown> {
  const { _t, ...rest } = e;
  void _t;
  return rest;
}
