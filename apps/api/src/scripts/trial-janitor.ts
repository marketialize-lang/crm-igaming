/**
 * Tarefa diaria do teste gratis (servico `trial-janitor`, docs/OPERACAO-TRIAL.md §8). Idempotente:
 *  - lembretes D5/D6 (uma vez cada), expiracao no fim de TRIAL_DAYS (revoga chaves, pausa a regua, cancela a fila),
 *  - exclusao definitiva depois de TRIAL_RETENTION_DAYS (fica so o registro minimo do lead).
 * Uso: node dist/src/scripts/trial-janitor.js            (roda uma vez; codigo de saida != 0 se falhar)
 *      node dist/src/scripts/trial-janitor.js --daemon   (roda agora e todo dia na hora TRIAL_JANITOR_HOUR UTC)
 */
import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { fileURLToPath } from "node:url";
import { DbService } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { MailService } from "../common/mail.service.js";
import { AuditService } from "../audit/audit.service.js";
import { TrialService, type JanitorSummary } from "../license/trial.service.js";
import { config } from "../config.js";

@Module({ providers: [DbService, CryptoService, MailService, AuditService, TrialService] })
class JanitorModule {}

export async function runJanitorOnce(): Promise<JanitorSummary> {
  const app = await NestFactory.createApplicationContext(JanitorModule, { logger: ["log", "warn", "error"] });
  try {
    return await app.get(TrialService).runJanitor();
  } finally {
    await app.close();
  }
}

function msUntilNextRun(hour: number, now = new Date()): number {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, 0, 0));
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
}

async function main() {
  if (config.deploymentMode !== "hosted_trial") {
    console.log("trial-janitor: DEPLOYMENT_MODE nao e hosted_trial; nada a fazer");
    return;
  }
  const once = async () => {
    const s = await runJanitorOnce();
    console.log(`trial-janitor: ${JSON.stringify(s)}`);
    if (s.errors) throw new Error(`${s.errors} erro(s) no janitor`);
  };
  if (!process.argv.includes("--daemon")) return once();
  await once().catch((e) => console.error(`trial-janitor: ${(e as Error).message}`));
  for (;;) {
    await new Promise((r) => setTimeout(r, msUntilNextRun(config.trialJanitorHour)));
    await once().catch((e) => console.error(`trial-janitor: ${(e as Error).message}`));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`trial-janitor falhou: ${(e as Error).message}`);
    process.exit(1);
  });
}
