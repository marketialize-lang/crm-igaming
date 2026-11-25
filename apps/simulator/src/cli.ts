#!/usr/bin/env node
/**
 * Simulador de casa de apostas — CLI.
 *
 * Exemplos:
 *   # 300 jogadores com 30 dias de historico, envia e grava o gabarito
 *   crm-sim --brand-key brk_live_xxx --secret yyy --players 300 --seed-days 30 --check gabarito.json
 *
 *   # Ao vivo para demo: 1 dia simulado a cada 60 s, 80 jogadores novos, por 10 minutos
 *   crm-sim --brand-key brk_live_xxx --secret yyy --live --players 80 --speed 60 --duration 600
 *
 *   # So gerar (sem enviar) para inspecionar
 *   crm-sim --players 50 --out eventos.jsonl --check gabarito.json
 *
 *   # Alimentador do teste gratis (rede interna): dados de exemplo em cada casa de teste criada
 *   crm-sim --trial-feeder --api http://api:4000   (token em TRIAL_FEEDER_TOKEN)
 *
 * Variaveis de ambiente equivalentes: CRM_API, CRM_BRAND_KEY, CRM_SECRET.
 */
import { parseArgs } from "node:util";
import { writeFileSync } from "node:fs";
import { generateRadar } from "./radar.js";
import { exportDiagnostico } from "./export-diagnostico.js";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { generate, toWire, PROFILES, type SimEvent } from "./generator.js";
import { buildExpected } from "./expected.js";
import { sendAll, sendBatch, emptyStats, type SenderOptions } from "./sender.js";
import { withDuplicates, withOutOfOrder } from "./chaos.js";
import { SUPPORTED_COUNTRIES } from "./countries.js";
import { toZonedIso, localDate, DAY } from "./time.js";
import { fetchClock, localClock, clockNow, type ApiClock } from "./clock.js";
import { runTrialFeeder } from "./trial-feeder.js";

const HELP = `
Simulador de casa de apostas (contrato de eventos v1)

Conexao:
  --api URL            Endereco da API do CRM (padrao: $CRM_API ou http://localhost:4000)
  --brand-key KEY      Chave publica da casa (X-Brand-Key)  [$CRM_BRAND_KEY]
  --secret SECRET      Segredo da chave (HMAC)              [$CRM_SECRET]

Geracao:
  --players N          Jogadores a gerar (padrao 300)
  --seed-days N        Dias de historico no passado (padrao 30)
  --country XX         Pais da casa: ${SUPPORTED_COUNTRIES.join(", ")} (padrao BR)
  --currency XXX       Moeda da casa (padrao: do pais; aceita USDT)
  --timezone TZ        Fuso IANA (padrao: do pais)
  --influencers N      Influenciadores legitimos, 3 a 5 (padrao 4; +1 fraudulento)
  --bets-detail        Tambem gera eventos "aposta" individuais
  --export-diagnostico DIR  Grava o historico como export CSV do "pnpm diagnostico" (docs/DIAGNOSTICO.md) e nao envia nada
  --radar              Tambem gera saques por canal (PIX, e-wallet, USDT) + saldo_canal; a e-wallet zera no sabado a noite (demo do Radar de saque)
  --seed N             Semente (mesma semente = mesmos dados)
  --prefix P           Prefixo dos IDs (padrao: s<seed>)

Ao vivo (demo):
  --live               Modo ao vivo: eventos chegando continuamente.
                       Se a API estiver em modo demonstracao (DEMO_MODE=1), segue o relogio acelerado dela
                       (GET /api/v1/clock) e os cards tambem esfriam ao vivo. Senao, comprime o ritmo com --speed.
  --speed S            Segundos reais por dia simulado, so quando a API NAO esta em modo demonstracao (padrao 60)
  --live-days N        Dias simulados cobertos pelo modo ao vivo (padrao 7)
  --duration S         Para depois de S segundos reais (padrao: ate cobrir --live-days)

Testes:
  --check ARQ          Grava o gabarito JSON (o que o CRM deve mostrar)
  --out ARQ            Grava os eventos em JSONL e NAO envia (simulacao a seco)
  --duplicates R       Reenvia a fracao R dos eventos com o mesmo event_id (ex.: 0.05)
  --out-of-order       Embaralha a ordem de chegada e manda alguns depositos antes do cadastro
  --batch N            Eventos por lote (padrao 200, maximo 500)
  --trial-feeder       Alimentador do TESTE GRATIS: carrega dados de exemplo em cada casa de teste e mantem
                       um fluxo ao vivo (usa TRIAL_FEEDER_TOKEN; rotas internas da API, so rede interna)
  --interval S         Intervalo do alimentador em segundos (padrao 60)
  -h, --help           Esta ajuda
`;

function die(msg: string): never {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

async function main() {
  const { values } = parseArgs({
    options: {
      api: { type: "string" },
      "brand-key": { type: "string" },
      secret: { type: "string" },
      players: { type: "string" },
      "seed-days": { type: "string" },
      country: { type: "string" },
      currency: { type: "string" },
      timezone: { type: "string" },
      influencers: { type: "string" },
      "bets-detail": { type: "boolean" },
      radar: { type: "boolean" },
      "export-diagnostico": { type: "string" },
      seed: { type: "string" },
      prefix: { type: "string" },
      live: { type: "boolean" },
      speed: { type: "string" },
      "live-days": { type: "string" },
      duration: { type: "string" },
      check: { type: "string" },
      out: { type: "string" },
      duplicates: { type: "string" },
      "out-of-order": { type: "boolean" },
      batch: { type: "string" },
      "trial-feeder": { type: "boolean" },
      interval: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: false,
  });
  if (values.help) {
    console.log(HELP);
    return;
  }

  const num = (v: string | undefined, def: number) => (v === undefined ? def : Number(v));
  if (values["trial-feeder"]) {
    const token = process.env.TRIAL_FEEDER_TOKEN ?? "";
    if (token.length < 32) die("defina TRIAL_FEEDER_TOKEN (minimo 32 caracteres), o mesmo da API");
    const env = process.env;
    return runTrialFeeder({
      apiBase: values.api ?? env.CRM_API ?? "http://localhost:4000",
      token,
      samplePlayers: num(values.players ?? env.TRIAL_SAMPLE_PLAYERS, 150),
      seedDays: num(values["seed-days"] ?? env.TRIAL_SAMPLE_DAYS, 30),
      livePlayers: num(env.TRIAL_LIVE_PLAYERS, 60),
      intervalSec: num(values.interval ?? env.TRIAL_FEEDER_INTERVAL, 60),
      log: (m, x) => console.log(JSON.stringify({ at: new Date().toISOString(), svc: "trial-feeder", msg: m, ...(x ?? {}) })),
    });
  }
  const players = num(values.players, 300);
  const seedDays = num(values["seed-days"], 30);
  const seed = num(values.seed, Math.floor(Math.random() * 1e9));
  const country = (values.country ?? "BR").toUpperCase();
  const dryRun = Boolean(values.out) || Boolean(values["export-diagnostico"]);
  const sender: SenderOptions = {
    apiBase: values.api ?? process.env.CRM_API ?? "http://localhost:4000",
    brandKey: values["brand-key"] ?? process.env.CRM_BRAND_KEY ?? "",
    secret: values.secret ?? process.env.CRM_SECRET ?? "",
    batchSize: num(values.batch, 200),
    log: (m) => console.log(m),
  };
  if (!Number.isFinite(players) || players < 1) die("--players invalido");
  if (!dryRun && (!sender.brandKey || !sender.secret)) die("informe --brand-key e --secret (ou use --out para simulacao a seco)");

  // Relogio: o "agora" da API (no modo demonstracao ele e acelerado). A seco: relogio local.
  let clock: ApiClock = localClock();
  if (!dryRun) {
    try {
      clock = await fetchClock(sender.apiBase);
    } catch (e) {
      console.log(`! nao consegui ler ${sender.apiBase}/api/v1/clock (${(e as Error).message}); usando o relogio local`);
    }
  }
  if (clock.demoMode && clock.speed !== 1) console.log(`● API em MODO DEMONSTRACAO: relogio ${clock.speed}x (agora da API: ${new Date(clockNow(clock)).toISOString()})`);

  if (values.live) return runLive({ players, seed, country, values, sender, dryRun, clock });

  // ---------- Modo historico ----------
  const end = new Date(clockNow(clock));
  const start = new Date(end.getTime() - seedDays * DAY);
  const sim = generate({
    seed,
    players,
    country,
    currency: values.currency,
    timezone: values.timezone,
    start,
    end,
    influencers: num(values.influencers, 4),
    betsDetail: Boolean(values["bets-detail"]),
    idPrefix: values.prefix,
  });
  printProfileSummary(sim.players.map((p) => p.profile), sim);

  if (values["export-diagnostico"]) {
    const dir = values["export-diagnostico"];
    mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(exportDiagnostico(sim))) writeFileSync(join(dir, name), text);
    console.log(`export do diagnostico gravado em ${dir} (players, deposits, withdrawals, bonuses, bets, costs)`);
    return;
  }

  let events: SimEvent[] = sim.events;
  if (values.radar) {
    const rd = generateRadar({ seed, start, end, country, currency: values.currency, timezone: values.timezone, idPrefix: values.prefix });
    events = [...events, ...rd].sort((x, y) => x._t - y._t);
    console.log(`+ radar de saque: ${rd.length} eventos (PIX, e-wallet, USDT; e-wallet zera no sabado a noite)`);
  }
  if (values["out-of-order"]) {
    const r = withOutOfOrder(events, seed);
    events = r.events;
    console.log(`↯ fora de ordem: ${r.depositBeforeRegistration} depositos enviados antes do cadastro`);
  }
  const dupRatio = Number(values.duplicates ?? 0);
  if (dupRatio > 0) {
    const r = withDuplicates(events, dupRatio, seed);
    events = r.events;
    console.log(`↯ duplicados: ${r.duplicated} eventos reenviados com o mesmo event_id`);
  }

  if (values.out) {
    writeFileSync(values.out, events.map((e) => JSON.stringify(toWire(e))).join("\n") + "\n");
    console.log(`✔ ${events.length} eventos gravados em ${values.out} (nada foi enviado)`);
  } else {
    console.log(`→ enviando ${events.length} eventos para ${sender.apiBase} em lotes de ${sender.batchSize}...`);
    const t0 = Date.now();
    let lastPct = -1;
    const stats = await sendAll(events.map(toWire), sender, (done, total) => {
      const pct = Math.floor((done / total) * 10) * 10;
      if (pct !== lastPct) {
        lastPct = pct;
        process.stdout.write(`  ${pct}% `);
      }
    });
    console.log(`\n✔ concluido em ${((Date.now() - t0) / 1000).toFixed(1)}s — aceitos ${stats.accepted}, duplicados ${stats.duplicate}, rejeitados ${stats.rejected}, novas tentativas ${stats.retries}`);
    if (stats.rejected) console.log("  motivos de rejeicao:", stats.rejectedReasons);
  }

  if (values.check) {
    // Gabarito no "agora" da API depois do envio (os jogadores envelheceram enquanto enviavamos).
    const expected = buildExpected(sim, new Date(Math.max(end.getTime(), clockNow(clock))));
    writeFileSync(values.check, JSON.stringify({ influencers: sim.influencers, ...expected }, null, 2));
    console.log(`✔ gabarito gravado em ${values.check}`);
    console.log(`  cadastros ${expected.totals.registrations} · FTD ${expected.totals.ftd} · 2º depósito ${expected.totals.secondDepositors} · depósitos ${expected.totals.deposits} · soma ${expected.totals.depositedSum} ${expected.currency}`);
    console.log("  temperaturas:", expected.byTemperature);
  }
}

function printProfileSummary(profiles: string[], sim: ReturnType<typeof generate>) {
  const counts: Record<string, number> = {};
  for (const p of PROFILES) counts[p] = 0;
  for (const p of profiles) counts[p] = (counts[p] ?? 0) + 1;
  console.log(`● casa ${sim.options.country} · ${sim.options.currency} · ${sim.options.timezone} · semente ${sim.options.seed}`);
  console.log(`● ${profiles.length} jogadores:`, Object.entries(counts).filter(([, n]) => n > 0).map(([k, n]) => `${k}=${n}`).join(" "));
  console.log(`● influenciadores: ${sim.influencers.map((i) => `${i.refId}${i.fraudulent ? "(fraude)" : ""}`).join(", ")}`);
}

async function runLive(ctx: {
  players: number;
  seed: number;
  country: string;
  values: Record<string, string | boolean | undefined>;
  sender: SenderOptions;
  dryRun: boolean;
  clock: ApiClock;
}) {
  const { values, sender } = ctx;
  let clock = ctx.clock;
  const followApi = clock.speed > 1; // API em modo demonstracao: seguimos o relogio dela
  const speed = Number(values.speed ?? 60); // so sem modo demonstracao
  const liveDays = Number(values["live-days"] ?? 7);
  const realStart = Date.now();
  const simStartMs = clockNow(clock);
  const ratio = followApi ? clock.speed : DAY / (speed * 1000); // ms simulados por ms real
  const duration = values.duration ? Number(values.duration) : Math.ceil((liveDays * DAY) / ratio / 1000);
  const sim = generate({
    seed: ctx.seed,
    players: ctx.players,
    country: ctx.country,
    currency: values.currency as string | undefined,
    timezone: values.timezone as string | undefined,
    start: new Date(simStartMs),
    end: new Date(simStartMs + liveDays * DAY),
    influencers: Number(values.influencers ?? 4),
    betsDetail: Boolean(values["bets-detail"]),
    idPrefix: (values.prefix as string | undefined) ?? `live${ctx.seed}`,
  });
  printProfileSummary(sim.players.map((p) => p.profile), sim);
  const tz = sim.options.timezone;
  if (followApi) {
    console.log(`▶ ao vivo seguindo o relogio da API (${clock.speed}x = ${((clock.speed * 60_000) / DAY).toFixed(2)} dia(s) por minuto) · ${sim.events.length} eventos · parando em ${duration}s`);
  } else {
    console.log(`▶ ao vivo: 1 dia simulado = ${speed}s · ${sim.events.length} eventos em ${liveDays} dias simulados · parando em ${duration}s`);
    console.log("  (API sem modo demonstracao: os eventos saem com o horario atual da API; os cards nao esfriam ao vivo)");
  }

  const simNowFn = followApi ? () => clockNow(clock) : () => simStartMs + (Date.now() - realStart) * ratio;
  const stats = emptyStats();
  let idx = 0;
  const stopAt = realStart + duration * 1000;
  let lastClockRefresh = Date.now();
  let stopping = false;
  process.on("SIGINT", () => {
    stopping = true;
  });
  while (!stopping && idx < sim.events.length && Date.now() < stopAt) {
    if (followApi && !ctx.dryRun && Date.now() - lastClockRefresh > 60_000) {
      clock = await fetchClock(sender.apiBase).catch(() => clock);
      lastClockRefresh = Date.now();
    }
    const simNow = simNowFn();
    const batch: Record<string, unknown>[] = [];
    while (idx < sim.events.length && sim.events[idx]!._t <= simNow && batch.length < 500) {
      const e = { ...toWire(sim.events[idx]!) };
      if (!followApi) {
        const apiNow = new Date(clockNow(clock));
        e.occurred_at = toZonedIso(apiNow, tz);
        if (e.type === "resumo_apostas") e.date = localDate(apiNow, tz);
      }
      batch.push(e);
      idx++;
    }
    if (batch.length) {
      if (ctx.dryRun) {
        for (const e of batch) console.log(JSON.stringify(e));
      } else {
        try {
          await sendBatch(batch, sender, stats);
          const types = batch.reduce<Record<string, number>>((acc, e) => ((acc[String(e.type)] = (acc[String(e.type)] ?? 0) + 1), acc), {});
          console.log(`  ${new Date().toLocaleTimeString()} +${batch.length}`, types);
        } catch (err) {
          console.error("  ✖ lote perdido:", (err as Error).message);
        }
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log(`■ fim: enviados ${stats.sent} (aceitos ${stats.accepted}, duplicados ${stats.duplicate}, rejeitados ${stats.rejected})`);
  if (stats.rejected) console.log("  motivos:", stats.rejectedReasons);
}

main().catch((e) => die((e as Error).message));
