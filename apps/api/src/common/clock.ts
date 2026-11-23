/**
 * Relogio do motor (temperatura, metricas, agendador, validacao de occurred_at).
 *
 * Normal: e o relogio real.
 * Demonstracao: SO com DEMO_MODE=1, DEMO_CLOCK_SPEED=N acelera o tempo N vezes a partir de uma origem
 *   (ex.: 1440 = 1 dia simulado por minuto real), para a demo mostrar cards esfriando ao vivo.
 *   Origem: DEMO_CLOCK_START (ISO) se definida; senao a chave Redis "crm:demo-clock-origin" (compartilhada
 *   entre API e worker, criada pelo primeiro processo); senao o inicio do processo.
 *   agora_simulado = origem + (agora_real - origem) * N
 *
 * Seguranca, sessoes e auditoria continuam no relogio real (usam now() do banco).
 */
const DAY = 86_400_000;

interface ClockState {
  demo: boolean;
  speed: number;
  originMs: number;
}

function fromEnv(): ClockState {
  const demo = process.env.DEMO_MODE === "1";
  const raw = Number(process.env.DEMO_CLOCK_SPEED ?? 1);
  const speed = demo && Number.isFinite(raw) && raw > 0 ? Math.min(raw, 1_000_000) : 1;
  const start = process.env.DEMO_CLOCK_START ? Date.parse(process.env.DEMO_CLOCK_START) : NaN;
  return { demo, speed, originMs: Number.isFinite(start) ? start : Date.now() };
}

let state: ClockState = fromEnv();

/** Agora no relogio do motor (ms). */
export function nowMs(): number {
  if (state.speed === 1) return Date.now();
  return state.originMs + (Date.now() - state.originMs) * state.speed;
}

export function now(): Date {
  return new Date(nowMs());
}

/** Converte um intervalo do relogio do motor em ms reais (para atrasos de jobs e timers). */
export function toRealDelay(simMs: number): number {
  return Math.max(0, Math.round(simMs / state.speed));
}

export function clockInfo() {
  return {
    demoMode: state.demo,
    speed: state.speed,
    origin: new Date(state.originMs).toISOString(),
    now: now().toISOString(),
    realNow: new Date().toISOString(),
    simulatedDaysPerRealMinute: Math.round(((state.speed * 60_000) / DAY) * 1000) / 1000,
  };
}

export function isAccelerated(): boolean {
  return state.speed !== 1;
}

/**
 * Define a origem compartilhada (API e worker precisam do mesmo "agora").
 * Chamado na inicializacao; sem efeito fora do modo demonstracao ou com DEMO_CLOCK_START.
 */
export async function initClock(getRedis?: () => Promise<{ set: (...a: any[]) => Promise<unknown>; get: (k: string) => Promise<string | null> } | null>): Promise<void> {
  state = fromEnv();
  if (!state.demo || state.speed === 1 || process.env.DEMO_CLOCK_START || !getRedis) return;
  const r = await getRedis().catch(() => null);
  if (!r) return;
  const key = `crm:demo-clock-origin:${state.speed}`;
  await r.set(key, String(state.originMs), "NX");
  const v = Number(await r.get(key));
  if (Number.isFinite(v) && v > 0) state.originMs = v;
}

/** Somente testes. */
export function configureClockForTests(s: Partial<ClockState>): void {
  state = { ...state, ...s };
  // Os testes geram `occurred_at` relativo a este relogio (helpers.ago): com o relogio congelado em "meio-dia", usar a hora real
  // faria eventos de "30 min atras" cairem no futuro depois das 15:30 UTC e quebrar a suite conforme a hora do dia.
  (globalThis as { __crmTestNow?: () => Date }).__crmTestNow = () => now();
}
