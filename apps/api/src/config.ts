/** Configuracao lida do ambiente (.env na raiz do monorepo). */
function req(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new Error(`Variavel de ambiente obrigatoria ausente: ${name}`);
  return v;
}

const isProd = process.env.NODE_ENV === "production";
const truthy = (v: string | undefined) => !!v && /^(1|true|yes|on|hosted_trial)$/i.test(v);

/**
 * F3-10: o compose/install.sh usam SMTP_HOST/PORT/USER/PASSWORD (ou PASS); a API tambem aceita SMTP_URL.
 * Monta smtp(s)://usuario:senha@host:porta (porta 465 = TLS implicito).
 */
export function smtpUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SMTP_URL) return env.SMTP_URL;
  if (!env.SMTP_HOST) return "";
  const port = env.SMTP_PORT || "587";
  const user = env.SMTP_USER ?? "";
  const pass = env.SMTP_PASSWORD ?? env.SMTP_PASS ?? "";
  const auth = user ? `${encodeURIComponent(user)}${pass ? ":" + encodeURIComponent(pass) : ""}@` : "";
  return `${port === "465" || truthy(env.SMTP_SECURE) ? "smtps" : "smtp"}://${auth}${env.SMTP_HOST}:${port}`;
}

/** F3-10: DEPLOYMENT_MODE=hosted_trial ou TRIAL_MODE=1 (nome usado pelo compose e pelo install.sh --trial). */
export function deploymentModeFromEnv(env: NodeJS.ProcessEnv = process.env): "self_hosted" | "hosted_trial" {
  return env.DEPLOYMENT_MODE === "hosted_trial" || (!env.DEPLOYMENT_MODE && truthy(env.TRIAL_MODE)) ? "hosted_trial" : "self_hosted";
}

export const config = {
  isProd,
  port: Number(process.env.API_PORT ?? 4000),
  databaseUrl: req("DATABASE_URL", isProd ? undefined : "postgres://crm_app:crm_app_dev@localhost:5432/crm"),
  /** So migracao/seed usam (A1 / M-3): em producao a API e o worker NAO precisam desta variavel. */
  databaseOwnerUrl: process.env.DATABASE_OWNER_URL ?? (isProd ? "" : "postgres://crm_owner:crm_owner_dev@localhost:5432/crm"),
  redisUrl: req("REDIS_URL", "redis://localhost:6379"),
  // Em dev existe um padrao para facilitar; em producao e obrigatorio.
  encryptionKey: req("APP_ENCRYPTION_KEY", isProd ? undefined : "ZGV2LW9ubHktZW5jcnlwdGlvbi1rZXktMzItYnl0ZXM="),
  sessionSecret: req("SESSION_SECRET", isProd ? undefined : "dev-only-session-secret"),
  publicBaseUrl: req("PUBLIC_BASE_URL", "http://localhost:3000"),
  baseCurrency: process.env.BASE_CURRENCY ?? "USD",
  /** Processa eventos na propria requisicao (testes) em vez de usar a fila BullMQ. */
  inlineQueue: process.env.QUEUE_INLINE === "1",
  /** Liga workers BullMQ neste processo (padrao: sim). */
  runWorkers: process.env.RUN_WORKERS !== "0",
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? 12),
  /** B-5: expiracao por inatividade (minutos; 0 = desligado). */
  sessionIdleMinutes: Number(process.env.SESSION_IDLE_MINUTES ?? 120),
  /** B-4: intervalo de revalidacao das conexoes WebSocket (ms). */
  wsRevalidateMs: Number(process.env.WS_REVALIDATE_MS ?? 300_000),
  /** Janela (min) de "evento fresco" para automacao (regua/Pixel). */
  freshMinutes: Number(process.env.FRESH_EVENT_MINUTES ?? 120),
  trustProxy: process.env.TRUST_PROXY ?? "loopback, linklocal, uniquelocal",
  /**
   * self_hosted (padrao): instalacao do cliente, vale a licenca da instalacao (sem licenca = modo demonstracao).
   * hosted_trial: instancia do VENDEDOR com cadastro publico de teste gratis (multi-tenant).
   */
  deploymentMode: deploymentModeFromEnv(),
  /** Licenca por variavel ou arquivo (alternativa ao envio pelo painel). */
  licenseKey: process.env.LICENSE_KEY ?? "",
  licenseFile: process.env.LICENSE_FILE ?? "",
  /** Chave publica alternativa (so fora de producao: testes e ambiente do vendedor). */
  licensePublicKeyOverride: isProd ? "" : (process.env.LICENSE_PUBLIC_KEY ?? ""),
  trialDays: Number(process.env.TRIAL_DAYS ?? 2),
  /** Dias de somente leitura + exportacao depois do fim do teste, antes da exclusao automatica. */
  trialGraceDays: Number(process.env.TRIAL_GRACE_DAYS ?? process.env.TRIAL_RETENTION_DAYS ?? 7),
  /** Segredo entre a API e o trial-feeder (rotas /internal/trial/*). Vazio = rotas desligadas. */
  trialFeederToken: process.env.TRIAL_FEEDER_TOKEN ?? "",
  /** Teto de testes novos (verificados) por dia na instancia. */
  trialMaxSignupsPerDay: Number(process.env.TRIAL_MAX_SIGNUPS_PER_DAY ?? 50),
  trialMaxUsers: Number(process.env.TRIAL_MAX_USERS ?? 5),
  trialMaxPlayers: Number(process.env.TRIAL_MAX_PLAYERS ?? 20_000),
  /** Teste gratis: eventos aceitos por tenant e dia (UTC). */
  trialMaxEventsPerDay: Number(process.env.TRIAL_MAX_EVENTS_PER_DAY ?? 200_000),
  /**
   * F3-1: o UNICO tenant que ve o painel "Testes gratis" (/vendor/trials*). Vazio = painel DESLIGADO (falha fechada).
   * Em producao no modo hosted_trial a API nao sobe sem ele (bootstrap).
   */
  trialVendorTenantId: process.env.TRIAL_VENDOR_TENANT_ID ?? "",
  /** Identidade global do proprietário do produto; vazio = central administrativa desligada. */
  productOwnerAdminEmail: (process.env.PRODUCT_OWNER_ADMIN_EMAIL ?? "").trim().toLowerCase(),
  /** Carteira de creditos (modo revenda): tenant do vendedor da instancia (recarrega e configura qualquer carteira). Vazio = rotas de vendedor e recarga DESLIGADAS (falha fechada). */
  get walletVendorTenantId(): string { return process.env.WALLET_VENDOR_TENANT_ID ?? ""; },
  /** V11-2: robo de primeira resposta, por casa. Teto de contatos esqueleto novos e de respostas por hora e por dia (tambem lidos na hora, para teste). */
  get botMaxPerHour(): number { return Number(process.env.WA_BOT_MAX_PER_HOUR ?? 200); },
  get botMaxPerDay(): number { return Number(process.env.WA_BOT_MAX_PER_DAY ?? 1000); },
  /** V11-6: limite do site (chave+IP) por minuto, no Redis. */
  get siteRatePerMinute(): number { return Number(process.env.SITE_RATE_PER_MINUTE ?? 120); },
  /** V11-8: validade padrao do token do jogador (segundos). */
  get siteTokenDefaultTtlSec(): number { return Number(process.env.SITE_TOKEN_TTL_SEC ?? 86_400); },
  /** V11-5: maximo de inscricoes de push por jogador. */
  get pushMaxPerPlayer(): number { return Number(process.env.PUSH_MAX_PER_PLAYER ?? 5); },
  /** V11-3: janela (minutos) em que um cadastro pode adotar a conversa esqueleta do mesmo celular. */
  get skeletonAdoptWindowMin(): number { return Number(process.env.SKELETON_ADOPT_WINDOW_MIN ?? 30); },
  /** Casa de demonstracao (sem licenca): maximo de jogadores. */
  demoMaxPlayers: Number(process.env.DEMO_MAX_PLAYERS ?? 2000),
  /** Envio de e-mail: smtp | log (so mostra no log; dev) | memory (testes). */
  mailTransport: (process.env.MAIL_TRANSPORT ?? (isProd ? "smtp" : "log")) as "smtp" | "log" | "memory",
  smtpUrl: smtpUrlFromEnv(),
  mailFrom: process.env.MAIL_FROM ?? process.env.SMTP_FROM ?? "no-reply@localhost",
  /** Limites anti-abuso do cadastro de teste. */
  signupPerIpPerDay: Number(process.env.SIGNUP_PER_IP_PER_DAY ?? 3),
  signupPerDomainPerDay: Number(process.env.SIGNUP_PER_DOMAIN_PER_DAY ?? 3),
};

/** F3-1/F3-10: em producao, a instancia hospedada de teste nao sobe sem o tenant do vendedor nem sem SMTP. */
export function assertDeploymentConfig(c: typeof config = config): void {
  if (c.deploymentMode !== "hosted_trial" || !c.isProd) return;
  const missing: string[] = [];
  if (!/^[0-9a-f-]{36}$/i.test(c.trialVendorTenantId)) missing.push("TRIAL_VENDOR_TENANT_ID");
  if (c.mailTransport === "smtp" && !c.smtpUrl) missing.push("SMTP_HOST (ou SMTP_URL)");
  if (missing.length) throw new Error(`Modo hosted_trial em producao exige: ${missing.join(", ")}`);
}
