/**
 * Risco de dano (jogo responsavel), spec fase4 §2.6 — nivel 1 a 3.
 *
 * Sinais (janela de 7 dias), cada um gravado em rg_signals (deduplicado por tipo + chave):
 *  - deposito_dia_3x       depositos confirmados do dia (fuso do jogador) > 3x a media diaria dos 30 dias anteriores (>= 3 dias com deposito)
 *  - madrugada             depositos confirmados entre 00h e 05h (fuso do jogador) em >= 3 dias distintos dos ultimos 7
 *  - repetido_apos_recusa  >= 3 tentativas de deposito em 30 min comecando num deposito recusado/falhou
 *  - ticket_3x             ticket medio dos ultimos 7 dias > 3x o dos 30 dias anteriores (>= 2 depositos na base)
 *  - saque_cancelado       ja gravado pelo processador (evento saque_cancelado)
 *  - palavra_dano          mensagem do jogador com palavra/frase de dano (lista por idioma, configuravel) -> nivel 3 direto
 * Nivel 2: 2 tipos de sinal em 7 dias -> ofertas automaticas (regua) pausadas + aviso ao gerente.
 * Nivel 3: 3+ tipos ou palavra de dano -> TODAS as ofertas suprimidas (inclusive campanha manual), fila "Contato de cuidado".
 * O nivel nunca desce sozinho: volta ao 1 so com 30 dias sem sinal E liberacao manual registrada (rg.release).
 */
import { sql } from "drizzle-orm";
import { one, rows, type Tx } from "../db/db.service.js";
import { playerTimezone } from "../common/countries.js";
import type { BrandSettingsExt } from "../brands/brands.service.js";

export const HARM_SIGNAL_TYPES = ["deposito_dia_3x", "madrugada", "repetido_apos_recusa", "ticket_3x", "saque_cancelado", "palavra_dano"] as const;
export type HarmSignalType = (typeof HARM_SIGNAL_TYPES)[number];

export interface HarmSettings {
  /** Palavras/frases de dano por idioma (comparacao sem acento e sem caixa). */
  keywords: Record<string, string[]>;
  dayMultiplier: number;
  nightStartHour: number;
  nightEndHour: number;
  nightDays: number;
  retryAttempts: number;
  retryWindowMinutes: number;
  ticketMultiplier: number;
  /** Dias sem sinal exigidos para a liberacao manual. */
  releaseQuietDays: number;
}

export const DEFAULT_HARM_KEYWORDS: Record<string, string[]> = {
  "pt-BR": ["perdi tudo", "nao consigo parar", "não consigo parar", "viciado", "vicio", "vício", "estou devendo", "divida", "dívida",
    "emprestimo para jogar", "me ajuda a parar", "quero parar de jogar", "perdi o controle", "recuperar o que perdi", "perdi meu salario"],
  en: ["lost everything", "can't stop", "cant stop", "addicted", "addiction", "in debt", "borrowed to play", "help me stop",
    "lost control", "chase my losses", "win back what i lost", "lost my salary"],
  "zh-CN": ["输光", "停不下来", "上瘾", "欠债", "借钱赌", "控制不住", "戒赌", "想回本", "输了工资"],
  es: ["perdí todo", "no puedo parar", "adicto", "adicta", "adicción", "estoy endeudado", "estoy endeudada", "deuda", "pedí prestado para jugar",
    "ayúdenme a parar", "quiero dejar de jugar", "perdí el control", "recuperar lo que perdí", "perdí mi sueldo"],
};

export const DEFAULT_HARM: HarmSettings = {
  keywords: DEFAULT_HARM_KEYWORDS,
  dayMultiplier: 3,
  nightStartHour: 0,
  nightEndHour: 5,
  nightDays: 3,
  retryAttempts: 3,
  retryWindowMinutes: 30,
  ticketMultiplier: 3,
  releaseQuietDays: 30,
};

export function harmSettingsOf(s: BrandSettingsExt): HarmSettings {
  const h = ((s as any).money?.harm ?? {}) as Partial<HarmSettings>;
  return { ...DEFAULT_HARM, ...h, keywords: { ...DEFAULT_HARM_KEYWORDS, ...(h.keywords ?? {}) } };
}

const DAY = 86_400_000;
const norm = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Palavra de dano encontrada no texto (qualquer idioma da lista), ou null. */
export function harmKeywordIn(text: string | null | undefined, keywords: Record<string, string[]>): string | null {
  if (!text) return null;
  const t = norm(text);
  for (const list of Object.values(keywords)) for (const k of list) if (k && t.includes(norm(k))) return k;
  return null;
}

export interface DepositTx {
  /** Momento do estado atual (confirmado/falhou). */
  at: Date;
  /** Primeira vez visto (tentativa). */
  firstSeenAt: Date;
  status: "confirmado" | "falhou" | "iniciado";
  amountBase: number;
}

export interface DetectedSignal {
  type: Exclude<HarmSignalType, "saque_cancelado" | "palavra_dano">;
  at: Date;
  key: string;
  details: Record<string, unknown>;
}

function localDayHour(d: Date, tz: string): { day: string; hour: number } {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return { day: `${g("year")}-${g("month")}-${g("day")}`, hour: Number(g("hour")) };
}

/** Funcao pura: sinais de dano a partir dos depositos (ate 37 dias) do jogador, vistos em `now`. */
export function detectDepositSignals(deps: DepositTx[], now: Date, tz: string, cfg: HarmSettings = DEFAULT_HARM): DetectedSignal[] {
  const out: DetectedSignal[] = [];
  const since7 = now.getTime() - 7 * DAY;
  const confirmed = deps.filter((d) => d.status === "confirmado" && d.at.getTime() <= now.getTime());

  // deposito_dia_3x: cada dia dos ultimos 7 contra a media diaria dos 30 dias anteriores a ele.
  const byDay = new Map<string, { sum: number; last: Date }>();
  for (const d of confirmed) {
    const { day } = localDayHour(d.at, tz);
    const cur = byDay.get(day) ?? { sum: 0, last: d.at };
    cur.sum += d.amountBase;
    if (d.at > cur.last) cur.last = d.at;
    byDay.set(day, cur);
  }
  for (const [day, v] of byDay) {
    if (v.last.getTime() < since7) continue;
    const dayStart = Date.parse(`${day}T00:00:00Z`);
    const prior = [...byDay.entries()].filter(([d2]) => {
      const t = Date.parse(`${d2}T00:00:00Z`);
      return t < dayStart && t >= dayStart - 30 * DAY;
    });
    if (prior.length < 3) continue;
    const avg = prior.reduce((a, [, x]) => a + x.sum, 0) / prior.length;
    if (avg > 0 && v.sum > cfg.dayMultiplier * avg) {
      out.push({ type: "deposito_dia_3x", at: v.last, key: day, details: { day, total: round2(v.sum), mediaDiaria: round2(avg) } });
    }
  }

  // madrugada: >= N dias distintos (de 7) com deposito entre 00h e 05h no fuso do jogador.
  const nightDays = new Map<string, Date>();
  for (const d of confirmed) {
    if (d.at.getTime() < since7) continue;
    const { day, hour } = localDayHour(d.at, tz);
    if (hour >= cfg.nightStartHour && hour < cfg.nightEndHour) {
      const prev = nightDays.get(day);
      if (!prev || d.at > prev) nightDays.set(day, d.at);
    }
  }
  if (nightDays.size >= cfg.nightDays) {
    const last = [...nightDays.values()].sort((a, b) => b.getTime() - a.getTime())[0]!;
    out.push({ type: "madrugada", at: last, key: localDayHour(last, tz).day, details: { dias: [...nightDays.keys()].sort() } });
  }

  // repetido_apos_recusa: >= N tentativas em 30 min a partir de um deposito que falhou.
  const attempts = [...deps].sort((a, b) => a.firstSeenAt.getTime() - b.firstSeenAt.getTime());
  for (const f of attempts) {
    if (f.status !== "falhou" || f.firstSeenAt.getTime() < since7) continue;
    const end = f.firstSeenAt.getTime() + cfg.retryWindowMinutes * 60_000;
    const inWin = attempts.filter((a) => a.firstSeenAt.getTime() >= f.firstSeenAt.getTime() && a.firstSeenAt.getTime() <= end);
    if (inWin.length >= cfg.retryAttempts) {
      const at = inWin[cfg.retryAttempts - 1]!.firstSeenAt;
      out.push({ type: "repetido_apos_recusa", at, key: f.firstSeenAt.toISOString(), details: { tentativas: inWin.length, minutos: cfg.retryWindowMinutes } });
      break;
    }
  }

  // ticket_3x: media dos ultimos 7 dias > 3x a media dos 30 dias anteriores.
  const last7 = confirmed.filter((d) => d.at.getTime() >= since7);
  const base = confirmed.filter((d) => d.at.getTime() < since7 && d.at.getTime() >= since7 - 30 * DAY);
  if (last7.length && base.length >= 2) {
    const a7 = last7.reduce((a, d) => a + d.amountBase, 0) / last7.length;
    const a30 = base.reduce((a, d) => a + d.amountBase, 0) / base.length;
    if (a30 > 0 && a7 > cfg.ticketMultiplier * a30) {
      const at = last7.sort((x, y) => y.at.getTime() - x.at.getTime())[0]!.at;
      out.push({ type: "ticket_3x", at, key: localDayHour(at, tz).day, details: { media7d: round2(a7), media30d: round2(a30) } });
    }
  }
  return out;
}

/** Nivel alvo pelos tipos de sinal da janela de 7 dias (null = sem mudanca). */
export function harmLevelFor(types: Set<string>): 2 | 3 | null {
  if (types.has("palavra_dano")) return 3;
  const n = [...types].filter((t) => (HARM_SIGNAL_TYPES as readonly string[]).includes(t)).length;
  if (n >= 3) return 3;
  if (n >= 2) return 2;
  return null;
}
const round2 = (x: number) => Math.round(x * 100) / 100;

export interface HarmOutcome {
  playerId: string;
  brandId: string;
  from: number;
  level: number;
  changed: boolean;
  signals: string[];
}

/**
 * Avalia o jogador dentro da transacao: grava os sinais novos, sobe o nivel (nunca desce), registra historico, nota e alerta,
 * e suprime o que estava na fila (nivel 3: toda oferta; nivel 2: ofertas da regua).
 */
export async function evaluateHarm(tx: Tx, tenantId: string, playerId: string, now: Date, extra: { keyword?: string | null } = {}): Promise<HarmOutcome | null> {
  const p = await one(tx, sql`select p.id, p.brand_id, p.country, p.rg_level, b.settings from players p join brands b on b.id = p.brand_id where p.id = ${playerId}`);
  if (!p) return null;
  const settings = p.settings as BrandSettingsExt;
  const cfg = harmSettingsOf(settings);
  const tz = playerTimezone(p.country, settings);
  const deps = await rows(tx, sql`
    select occurred_at, first_seen_at, status, coalesce(amount_base, 0)::float8 as amount_base from transactions
    where player_id = ${playerId} and kind = 'deposit' and first_seen_at > ${now}::timestamptz - interval '38 days'`);
  const detected = detectDepositSignals(deps.map((d) => ({ at: new Date(d.occurred_at), firstSeenAt: new Date(d.first_seen_at), status: d.status, amountBase: Number(d.amount_base) })), now, tz, cfg);
  const add = async (type: string, at: Date, key: string, details: Record<string, unknown>) => {
    await tx.execute(sql`
      insert into rg_signals (tenant_id, brand_id, player_id, type, details, at)
      select ${tenantId}, ${p.brand_id}, ${playerId}, ${type}, ${JSON.stringify({ ...details, key })}::jsonb, ${at}
      where not exists (select 1 from rg_signals where player_id = ${playerId} and type = ${type} and details->>'key' = ${key})`);
  };
  for (const s of detected) await add(s.type, s.at, s.key, s.details);
  if (extra.keyword) await add("palavra_dano", now, `${now.toISOString()}:${extra.keyword}`, { palavra: extra.keyword });

  const recent = await rows(tx, sql`
    select distinct type from rg_signals where player_id = ${playerId} and at > ${now}::timestamptz - interval '7 days' and at <= ${now}
      and type = any(${`{${HARM_SIGNAL_TYPES.join(",")}}`}::text[])`);
  const types = new Set(recent.map((r) => r.type as string));
  const target = harmLevelFor(types);
  const from = Number(p.rg_level);
  const level = Math.max(from, target ?? 0);
  // Historico em sincronia (o processador sobe o nivel no saque_cancelado sem historico).
  const lastHist = await one(tx, sql`select value from player_state_history where player_id = ${playerId} and kind = 'risco_dano' order by at desc, id desc limit 1`);
  const changed = level !== from;
  if (changed || (level >= 2 && Number(lastHist?.value ?? -1) !== level)) {
    await tx.execute(sql`update players set rg_level = ${level}, rg_level_at = ${now}, updated_at = now() where id = ${playerId}`);
    await tx.execute(sql`
      insert into player_state_history (tenant_id, brand_id, player_id, kind, value, reason, at)
      values (${tenantId}, ${p.brand_id}, ${playerId}, 'risco_dano', ${level}, ${[...types].sort().join(",") || null}, ${now})`);
    if (level >= 2) {
      await tx.execute(sql`
        insert into player_notes (tenant_id, brand_id, player_id, author_id, author_name, text, kind, created_at)
        values (${tenantId}, ${p.brand_id}, ${playerId}, null, 'Jogo responsavel',
                ${level >= 3 ? `Risco de dano nivel 3 (${[...types].sort().join(", ")}): todas as ofertas suprimidas; contato de cuidado sem bonus.`
                             : `Risco de dano nivel 2 (${[...types].sort().join(", ")}): ofertas automaticas pausadas; gerente avisado.`},
                'system', ${now})`);
      await tx.execute(sql`
        insert into money_alerts (tenant_id, brand_id, kind, dedup_key, player_id, details, at)
        values (${tenantId}, ${p.brand_id}, 'risco_dano', ${`${playerId}:${level}`}, ${playerId}, ${JSON.stringify({ level, signals: [...types].sort() })}::jsonb, ${now})
        on conflict do nothing`);
      // O que ja estava na fila: nivel 3 -> toda oferta; nivel 2 -> ofertas da regua.
      await tx.execute(sql`
        update outbound_messages set status = 'suprimida', suppression_reason = 'trava_de_risco'
        where player_id = ${playerId} and status = 'na_fila' and category <> 'service'
          and (${level >= 3} and (is_offer or bonus_id is not null) or source_type = 'journey' and (is_offer or bonus_id is not null))`);
    }
  }
  return { playerId, brandId: p.brand_id, from, level, changed: level !== from, signals: [...types].sort() };
}

/** Liberacao manual (rg.release): volta ao nivel 1 so com N dias sem nenhum sinal. */
export async function lastHarmSignalAt(tx: Tx, playerId: string): Promise<Date | null> {
  const r = await one(tx, sql`select max(at) as at from rg_signals where player_id = ${playerId} and type = any(${`{${HARM_SIGNAL_TYPES.join(",")}}`}::text[])`);
  return r?.at ? new Date(r.at) : null;
}
