import pg from "pg";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../../../drizzle/", import.meta.url));

/** Aplica as migracoes SQL versionadas (drizzle/NNNN_nome.sql) em ordem, como DONO das tabelas. */
export async function runMigrations(ownerUrl = config.databaseOwnerUrl, log = true): Promise<string[]> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query(`create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())`);
    const done = new Set((await client.query(`select name from _migrations`)).rows.map((r) => r.name));
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
    const applied: string[] = [];
    for (const f of files) {
      if (done.has(f)) continue;
      const body = await readFile(MIGRATIONS_DIR + f, "utf8");
      await client.query("begin");
      try {
        await client.query(body);
        await client.query(`insert into _migrations (name) values ($1)`, [f]);
        await client.query("commit");
        applied.push(f);
        if (log) console.log(`migracao aplicada: ${f}`);
      } catch (e) {
        await client.query("rollback");
        throw new Error(`falha na migracao ${f}: ${(e as Error).message}`);
      }
    }
    if (log && !applied.length) console.log("banco ja esta atualizado");
    return applied;
  } finally {
    await client.end();
  }
}

/** Apaga e recria o schema (somente testes / ambiente local). */
export async function resetDatabase(ownerUrl: string): Promise<void> {
  if (config.isProd) throw new Error("resetDatabase bloqueado em producao");
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query("drop schema if exists public cascade");
    await client.query("create schema public");
  } finally {
    await client.end();
  }
  await runMigrations(ownerUrl, false);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runMigrations().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
