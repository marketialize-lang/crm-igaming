/** Configuracao lida do ambiente (.env na raiz do monorepo). */
function req(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new Error(`Variavel de ambiente obrigatoria ausente: ${name}`);
  return v;
}

const isProd = process.env.NODE_ENV === "production";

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
  /** Janela (min) de "evento fresco" para automacao (regua/Pixel). */
  freshMinutes: Number(process.env.FRESH_EVENT_MINUTES ?? 120),
  trustProxy: process.env.TRUST_PROXY ?? "loopback, linklocal, uniquelocal",
  /**
   * self_hosted (padrao): instalacao do cliente, vale a licenca da instalacao (sem licenca = modo demonstracao).
   * hosted_trial: instancia do VENDEDOR com cadastro publico de teste gratis (multi-tenant).
   */
  deploymentMode: (process.env.DEPLOYMENT_MODE === "hosted_trial" ? "hosted_trial" : "self_hosted") as "self_hosted" | "hosted_trial",
  /** Licenca por variavel ou arquivo (alternativa ao envio pelo painel). */
  licenseKey: process.env.LICENSE_KEY ?? "",
  licenseFile: process.env.LICENSE_FILE ?? "",
  /** Chave publica alternativa (so fora de producao: testes e ambiente do vendedor). */
  licensePublicKeyOverride: isProd ? "" : (process.env.LICENSE_PUBLIC_KEY ?? ""),
  trialDays: Number(process.env.TRIAL_DAYS ?? 7),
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
  /** Hora UTC da tarefa diaria do janitor (modo --daemon). */
  trialJanitorHour: Number(process.env.TRIAL_JANITOR_HOUR ?? 4),
  /** Opcional: so este tenant ve o painel "Testes gratis" (senao, qualquer dono de tenant nao-teste da instancia hospedada). */
  trialVendorTenantId: process.env.TRIAL_VENDOR_TENANT_ID ?? "",
  /** Casa de demonstracao (sem licenca): maximo de jogadores. */
  demoMaxPlayers: Number(process.env.DEMO_MAX_PLAYERS ?? 2000),
  /** Envio de e-mail: smtp | log (so mostra no log; dev) | memory (testes). */
  mailTransport: (process.env.MAIL_TRANSPORT ?? (isProd ? "smtp" : "log")) as "smtp" | "log" | "memory",
  smtpUrl: process.env.SMTP_URL ?? "",
  mailFrom: process.env.MAIL_FROM ?? "no-reply@localhost",
  /** Limites anti-abuso do cadastro de teste. */
  signupPerIpPerDay: Number(process.env.SIGNUP_PER_IP_PER_DAY ?? 3),
  signupPerDomainPerDay: Number(process.env.SIGNUP_PER_DOMAIN_PER_DAY ?? 3),
};
