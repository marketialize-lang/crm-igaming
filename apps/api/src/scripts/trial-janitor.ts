/**
 * Tarefa de hora em hora do teste gratis (servico `trial-janitor`, docs/OPERACAO-TRIAL.md §8). Idempotente:
 *  - lembretes a 24 h e 3 h do fim (uma vez cada), expiracao no fim de TRIAL_DAYS (revoga chaves, pausa a regua, cancela a fila),
 *  - exclusao definitiva depois de TRIAL_RETENTION_DAYS (fica so o registro minimo do lead).
 * Uso: node dist/src/scripts/trial-janitor.js            (roda uma vez; codigo de saida != 0 se falhar)
 *      node dist/src/scripts/trial-janitor.js --daemon   (roda agora e a cada virada de hora UTC)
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

function msUntilNextRun(now = Date.now()): number {
  const hour = 60 * 60 * 1000;
  return hour - (now % hour);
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
    await new Promise((r) => setTimeout(r, msUntilNextRun()));
    await once().catch((e) => console.error(`trial-janitor: ${(e as Error).message}`));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`trial-janitor falhou: ${(e as Error).message}`);
    process.exit(1);
  });
}
