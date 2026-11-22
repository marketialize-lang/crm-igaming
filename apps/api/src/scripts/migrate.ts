import pg from "pg";
import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";

/**
 * 0003b: protege dados pessoais ja gravados antes da correcao A1 / A-2 e B-1:
 * eventos brutos (celular, e-mail, IP, aparelho, campos extras, original do mapeamento) e IP/aparelho dos jogadores.
 */
const DATA_MIGRATIONS: { name: string; run: (c: pg.Client) => Promise<number> }[] = [
  {
    name: "0003b_protege_dados_pessoais.js",
    run: async (c) => {
      const { CryptoService } = await import("../common/crypto.service.js");
      const { protectPayload } = await import("../ingest/pii.js");
      const crypto = new CryptoService();
      let n = 0;
      const tenants = (await c.query(`select id from tenants`)).rows;
      for (const t of tenants) {
        await c.query(`select set_config('app.tenant_id', $1, true)`, [t.id]);
        const ev = await c.query(
          `select id, payload from events_raw where payload ?| array['phone','email','ip','device_id','document_hash','_original']`,
        );
        for (const r of ev.rows) {
          const { _original, ...rest } = r.payload;
          const p = protectPayload(crypto, rest, { original: _original ?? null });
          await c.query(`update events_raw set payload = $2::jsonb where id = $1`, [r.id, JSON.stringify(p)]);
          n++;
        }
        const pl = await c.query(`select id, ip, device_id from players where (ip is not null and length(ip) <> 32) or (device_id is not null and length(device_id) <> 32)`);
        for (const r of pl.rows) {
          await c.query(`update players set ip = $2, device_id = $3 where id = $1`, [
            r.id,
            r.ip && r.ip.length !== 32 ? crypto.lookupHash("ip:" + r.ip).slice(0, 32) : r.ip,
            r.device_id && r.device_id.length !== 32 ? crypto.lookupHash("dev:" + r.device_id).slice(0, 32) : r.device_id,
          ]);
          n++;
        }
      }
      return n;
    },
  },
  {
    // Pendencia da Fase 2: texto (e variaveis, que tem o nome do jogador) das mensagens de saida so criptografado.
    name: "0010b_criptografa_mensagens.js",
    run: async (c) => {
      const { CryptoService } = await import("../common/crypto.service.js");
      const crypto = new CryptoService();
      let n = 0;
      const tenants = (await c.query(`select id from tenants`)).rows;
      for (const t of tenants) {
        await c.query(`select set_config('app.tenant_id', $1, true)`, [t.id]);
        const r = await c.query(`select id, body, variables from outbound_messages where body is not null`);
        for (const m of r.rows) {
          await c.query(`update outbound_messages set body_enc = $2, variables_enc = $3, body = null, variables = '{}'::jsonb where id = $1`, [
            m.id, crypto.encrypt(m.body), crypto.encrypt(JSON.stringify(m.variables ?? {})),
          ]);
          n++;
        }
      }
      return n;
    },
  },
];

export function migrationChecksum(body: string): string {
  return createHash("sha256").update(body.replace(/\r\n/g, "\n")).digest("hex");
}

export const MIGRATIONS_DIR = fileURLToPath(new URL("../../../drizzle/", import.meta.url));

/** Aplica as migracoes SQL versionadas (drizzle/NNNN_nome.sql) em ordem, como DONO das tabelas. */
export async function runMigrations(ownerUrl = config.databaseOwnerUrl, log = true): Promise<string[]> {
  if (!ownerUrl) throw new Error("DATABASE_OWNER_URL e obrigatoria para rodar migracoes");
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query(`create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())`);
    await client.query(`alter table _migrations add column if not exists checksum text`);
    const rows = (await client.query(`select name, checksum from _migrations`)).rows as { name: string; checksum: string | null }[];
    const done = new Set(rows.map((r) => r.name));
    const sums = new Map(rows.map((r) => [r.name, r.checksum]));
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
    const applied: string[] = [];
    // Falha se um arquivo ja aplicado foi editado depois (checksum diferente). Linhas antigas sem checksum recebem o atual.
    for (const f of files) {
      if (!done.has(f)) continue;
      const sum = migrationChecksum(await readFile(MIGRATIONS_DIR + f, "utf8"));
      const old = sums.get(f);
      if (!old) await client.query(`update _migrations set checksum = $2 where name = $1`, [f, sum]);
      else if (old !== sum) {
        throw new Error(
          `A migracao ${f} ja foi aplicada neste banco, mas o arquivo mudou depois (checksum gravado ${old.slice(0, 12)}..., atual ${sum.slice(0, 12)}...). ` +
            `Nao edite migracoes aplicadas: crie uma nova migracao. Para reparar um banco de desenvolvimento, veja o README da API (secao "Reparar banco com migracao alterada").`,
        );
      }
    }
    for (const f of files) {
      if (done.has(f)) continue;
      const body = await readFile(MIGRATIONS_DIR + f, "utf8");
      await client.query("begin");
      try {
        await client.query(body);
        await client.query(`insert into _migrations (name, checksum) values ($1, $2)`, [f, migrationChecksum(body)]);
        await client.query("commit");
        applied.push(f);
        if (log) console.log(`migracao aplicada: ${f}`);
      } catch (e) {
        await client.query("rollback");
        throw new Error(`falha na migracao ${f}: ${(e as Error).message}`);
      }
    }
    // Migracoes de dados em JS (precisam da chave de criptografia da aplicacao).
    for (const dm of DATA_MIGRATIONS) {
      if (done.has(dm.name)) continue;
      await client.query("begin");
      try {
        const n = await dm.run(client);
        await client.query(`insert into _migrations (name) values ($1)`, [dm.name]);
        await client.query("commit");
        applied.push(dm.name);
        if (log) console.log(`migracao de dados aplicada: ${dm.name} (${n} registro(s))`);
      } catch (e) {
        await client.query("rollback");
        throw new Error(`falha na migracao ${dm.name}: ${(e as Error).message}`);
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
