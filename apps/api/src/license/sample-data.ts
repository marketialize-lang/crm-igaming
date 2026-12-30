/**
 * Dados de exemplo para o teste gratis ("comecar com dados de exemplo"): jogadores e depositos ficticios realistas,
 * gerados no proprio servidor (sem o simulador externo). Todos marcados com tag "exemplo" via ref/utm e celulares da
 * faixa ficticia do pais (nunca numeros reais conhecidos).
 */
import { randomInt, randomUUID } from "node:crypto";

const FIRST = ["Ana", "Bruno", "Carla", "Diego", "Eduarda", "Felipe", "Gabriela", "Hugo", "Isabela", "João", "Larissa", "Marcos", "Natália", "Otávio", "Paula", "Rafael", "Sofia", "Tiago", "Vitória", "Wesley", "Mei", "Joy", "Arjun", "Priya", "Kenji", "Linh"];
const LAST = ["Silva", "Souza", "Oliveira", "Santos", "Lima", "Costa", "Reyes", "Cruz", "Sharma", "Patel", "Chen", "Nguyen", "Tanaka", "Garcia", "Mendes", "Rocha"];
const SOURCES = [
  { utm_source: "facebook", utm_campaign: "Exemplo · Lookalike" },
  { utm_source: "google", utm_campaign: "Exemplo · Marca" },
  { ref_id: "INF-EXEMPLO-1" },
  { ref_id: "INF-EXEMPLO-2" },
  {},
];
/** Prefixos ficticios por pais (faixas reservadas/ilustrativas). */
const PHONE_PREFIX: Record<string, string> = { BR: "+5511900", PH: "+639990", IN: "+919990", US: "+1555010", MX: "+5255900" };

const pick = <T>(a: readonly T[]): T => a[randomInt(a.length)]!;

export function buildSampleEvents(opts: { players: number; currency: string; country: string | null; now: Date }): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const prefix = PHONE_PREFIX[opts.country ?? ""] ?? "+1555010";
  const base = opts.currency === "USD" || opts.currency === "USDT" ? 20 : opts.currency === "BRL" ? 50 : opts.currency === "PHP" ? 500 : opts.currency === "INR" ? 800 : 30;
  for (let i = 0; i < opts.players; i++) {
    const pid = `exemplo-${i + 1}`;
    const regAt = new Date(opts.now.getTime() - randomInt(1, 45 * 24 * 60) * 60_000);
    out.push({
      event_id: `ex-reg-${i}-${randomUUID().slice(0, 8)}`,
      type: "cadastro",
      occurred_at: regAt.toISOString(),
      player_id: pid,
      name: `${pick(FIRST)} ${pick(LAST)}`,
      phone: `${prefix}${String(randomInt(1000, 9999))}`,
      ...(opts.country ? { country: opts.country } : {}),
      currency: opts.currency,
      marketing_consent: { whatsapp: true },
      ...pick(SOURCES),
    });
    // Perfis: 30% nunca deposita; 25% so 1 deposito; resto recorrente (alguns baleias)
    const r = randomInt(100);
    if (r < 30) {
      if (randomInt(4) === 0) {
        out.push({ event_id: `ex-pend-${i}`, type: "deposito_iniciado", occurred_at: new Date(regAt.getTime() + 20 * 60_000).toISOString(), player_id: pid, transaction_id: `ex-t-${i}-p`, amount: String(base), currency: opts.currency });
      }
      continue;
    }
    const deposits = r < 55 ? 1 : r < 95 ? randomInt(2, 12) : randomInt(12, 40);
    const whale = r >= 95;
    let t = regAt.getTime() + randomInt(5, 240) * 60_000;
    for (let d = 0; d < deposits && t < opts.now.getTime(); d++) {
      const amount = (base * (whale ? randomInt(10, 60) : randomInt(1, 6))).toFixed(2);
      out.push({ event_id: `ex-dep-${i}-${d}`, type: "deposito", occurred_at: new Date(t).toISOString(), player_id: pid, transaction_id: `ex-t-${i}-${d}`, amount, currency: opts.currency, method: "exemplo" });
      t += randomInt(6, 6 * 24 * 60) * 60_000 * (randomInt(5) === 0 ? 4 : 1);
    }
  }
  return out;
}
