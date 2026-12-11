/** infra/update.sh com um "docker" falso: sucesso, rollback (saude, migracao), recusa de downgrade, pacote inseguro e --dry-run. */
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../../../../infra/update.sh", import.meta.url));

const DOCKER_STUB = `#!/bin/bash
echo "$*" >> "$STUB_LOG"
a="$*"
case "$a" in
  "compose version"*) exit 0 ;;
  *" build"*)
    if [ "$STUB_BUILD_FAIL_ONCE" = 1 ] && [ ! -e "$STUB_BUILD_FAILED" ]; then
      : > "$STUB_BUILD_FAILED"
      exit 1
    fi
    exit 0 ;;
  *"run --rm migrate"*)
    [ "$STUB_MIGRATE_FAIL" = 1 ] && exit 1
    [ -z "$STUB_MIGRATE_MARKER" ] || : > "$STUB_MIGRATE_MARKER"
    exit 0 ;;
  *"pg_dump"*) echo "DUMPDATA"; exit 0 ;;
  *"pg_restore --list"*) cat >/dev/null; exit 0 ;;
  *"pg_restore"*) cat >/dev/null; echo "RESTORED" >> "$STUB_LOG"; exit 0 ;;
  *"select name from _migrations"*)
    [ "$STUB_MIGRATION_QUERY_FAIL" = 1 ] && exit 37
    printf '%s\\n' $STUB_APPLIED; exit 0 ;;
  *"wget"*)
    v=$(sed -n 's/.*"version": *"\\([^"]*\\)".*/\\1/p' "$CRM_ROOT/apps/api/package.json" | head -1)
    if [ "$v" = 2.0.0 ] && [ "$STUB_NEW_UNHEALTHY" = 1 ]; then exit 1; fi
    echo '{"ok":true}'; exit 0 ;;
esac
exit 0
`;

function mkRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "crm-upd-root-"));
  for (const d of ["apps/api/src", "apps/api/drizzle", "infra"]) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, "apps/api/package.json"), '{ "name": "@crm/api", "version": "1.0.0" }\n');
  writeFileSync(join(root, "apps/api/src/old.ts"), "old\n");
  writeFileSync(join(root, "apps/api/drizzle/0001_a.sql"), "select 1;\n");
  writeFileSync(join(root, "infra/docker-compose.yml"), "name: crm\n");
  writeFileSync(join(root, ".env"), "OWNER_DB_PASSWORD=secret\n");
  return root;
}

function mkPackage(): string {
  const dir = mkdtempSync(join(tmpdir(), "crm-upd-pkg-"));
  const src = join(dir, "crm-2.0.0");
  for (const d of ["apps/api/src", "apps/api/drizzle", "infra"]) mkdirSync(join(src, d), { recursive: true });
  writeFileSync(join(src, "apps/api/package.json"), '{ "name": "@crm/api", "version": "2.0.0" }\n');
  writeFileSync(join(src, "apps/api/src/new.ts"), "new\n");
  writeFileSync(join(src, "apps/api/drizzle/0001_a.sql"), "select 1;\n");
  writeFileSync(join(src, "apps/api/drizzle/0002_b.sql"), "select 2;\n");
  writeFileSync(join(src, "infra/docker-compose.yml"), "name: crm\n");
  const out = join(dir, "crm-2.0.0.tar.gz");
  assert.equal(spawnSync("tar", ["-czf", out, "-C", dir, "crm-2.0.0"]).status, 0);
  return out;
}

let bin: string;
before(() => {
  bin = mkdtempSync(join(tmpdir(), "crm-upd-bin-"));
  writeFileSync(join(bin, "docker"), DOCKER_STUB);
  chmodSync(join(bin, "docker"), 0o755);
});

function run(root: string, args: string[], env: Record<string, string> = {}) {
  mkdirSync(join(root, "infra"), { recursive: true });
  cpSync(SCRIPT, join(root, "infra/update.sh"));
  const log = join(root, "docker.log");
  writeFileSync(log, "");
  const r = spawnSync("bash", [join(root, "infra/update.sh"), ...args], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CRM_ROOT: root, STUB_LOG: log, STUB_BUILD_FAILED: join(root, "build.failed"), STUB_MIGRATE_MARKER: join(root, "migration-applied.marker"), STUB_APPLIED: "0001_a.sql", UPDATE_HEALTH_SLEEP: "0", UPDATE_HEALTH_TRIES: "2", UPDATE_LANG: "en", ...env },
  });
  return { status: r.status, out: r.stdout + r.stderr, log: readFileSync(log, "utf8") };
}
const version = (root: string) => /"version": "([^"]+)"/.exec(readFileSync(join(root, "apps/api/package.json"), "utf8"))![1];
const backups = (root: string) => (existsSync(join(root, "backups")) ? readdirSync(join(root, "backups")) : []);

describe("infra/update.sh", () => {
  test("sucesso: backup, aplica pacote, migra, reinicia e confere a saude; preserva .env", () => {
    const root = mkRoot();
    const r = run(root, [mkPackage(), "--yes"]);
    assert.equal(r.status, 0, r.out);
    assert.equal(version(root), "2.0.0");
    assert.ok(existsSync(join(root, "apps/api/src/new.ts")));
    assert.ok(!existsSync(join(root, "apps/api/src/old.ts")), "arquivo removido na versao nova nao fica para tras");
    assert.ok(existsSync(join(root, "apps/api/drizzle/0002_b.sql")));
    assert.equal(readFileSync(join(root, ".env"), "utf8"), "OWNER_DB_PASSWORD=secret\n");
    const names = backups(root);
    const dump = names.find((n) => /^db-.*-v1\.0\.0\.dump$/.test(n));
    assert.ok(dump, `backup do banco: ${names}`);
    assert.equal(readFileSync(join(root, "backups", dump!), "utf8").trim(), "DUMPDATA");
    assert.ok(names.some((n) => /^code-.*\.tar\.gz$/.test(n)));
    assert.ok(r.log.indexOf("pg_dump") < r.log.indexOf("run --rm migrate"), "backup antes da migracao");
    assert.ok(r.log.indexOf("run --rm migrate") < r.log.indexOf("up -d"), "migra antes de reiniciar");
    assert.ok(!r.log.includes("RESTORED"));
  });

  test("rollback automatico quando a saude falha: restaura codigo e banco", () => {
    const root = mkRoot();
    const r = run(root, [mkPackage(), "--yes"], { STUB_NEW_UNHEALTHY: "1" });
    assert.equal(r.status, 1, r.out);
    assert.equal(version(root), "1.0.0");
    assert.ok(existsSync(join(root, "apps/api/src/old.ts")));
    assert.ok(!existsSync(join(root, "apps/api/src/new.ts")));
    assert.ok(!existsSync(join(root, "apps/api/drizzle/0002_b.sql")), "rollback must remove package migrations absent from the saved code snapshot");
    assert.equal(readFileSync(join(root, "apps/api/drizzle/0001_a.sql"), "utf8"), "select 1;\n");
    assert.match(r.log, /drop schema public cascade/);
    assert.match(r.log, /RESTORED/);
    assert.match(r.out, /Rolled back/);
  });

  test("rollback automatico quando a migracao falha", () => {
    const root = mkRoot();
    const r = run(root, [mkPackage(), "--yes"], { STUB_MIGRATE_FAIL: "1" });
    assert.equal(r.status, 1, r.out);
    assert.equal(version(root), "1.0.0");
    assert.match(r.log, /RESTORED/);
  });

  test("--no-backup: falha de health apos migrar restaura codigo, mas deixa claro que schema/dados podem continuar novos", () => {
    const root = mkRoot();
    const r = run(root, [mkPackage(), "--yes", "--no-backup"], { STUB_NEW_UNHEALTHY: "1", UPDATE_HEALTH_TRIES: "1" });
    assert.equal(r.status, 3, r.out);
    assert.equal(version(root), "1.0.0", "o codigo anterior deve voltar quando possivel");
    assert.ok(existsSync(join(root, "apps/api/src/old.ts")));
    assert.ok(!existsSync(join(root, "apps/api/src/new.ts")));
    assert.ok(existsSync(join(root, "migration-applied.marker")), "o stub confirma que a migracao executou antes da falha de health");
    assert.ok(r.log.indexOf("run --rm migrate") < r.log.indexOf("wget"), "health falha somente depois da migracao");
    assert.ok(!r.log.includes("pg_dump"), "--no-backup nao cria dump");
    assert.ok(!r.log.includes("pg_restore") && !r.log.includes("drop schema public cascade"), "sem dump nao ha restauracao do banco");
    assert.equal(backups(root).filter((n) => n.endsWith(".dump")).length, 0);
    assert.match(r.out, /no database backup existed/i);
    assert.match(r.out, /schema\/data may remain in the new state/i);
    assert.doesNotMatch(r.out, /Your data is as in the backup|data are as in the backup/i);
  });

  test("recusa pacote mais antigo que o banco (migracao desconhecida) sem alterar nada", () => {
    const root = mkRoot();
    const r = run(root, [mkPackage(), "--yes"], { STUB_APPLIED: "0001_a.sql 0003_c.sql" });
    assert.equal(r.status, 2, r.out);
    assert.equal(version(root), "1.0.0");
    assert.equal(backups(root).filter((n) => n.endsWith(".dump")).length, 0);
  });

  test("interrompe sem alterar nada quando nao consegue consultar migracoes aplicadas", () => {
    const root = mkRoot();
    const r = run(root, [mkPackage(), "--yes"], { STUB_MIGRATION_QUERY_FAIL: "1" });
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /Could not read applied migrations/i);
    assert.equal(version(root), "1.0.0");
    assert.equal(backups(root).length, 0, "falha na checagem acontece antes dos backups e da mutacao");
    assert.doesNotMatch(r.log, /pg_dump|run --rm migrate|up -d/);
  });

  test("modo local nao ativa Tunnel por causa de um token antigo no .env", () => {
    const root = mkRoot();
    writeFileSync(join(root, ".env"), "OWNER_DB_PASSWORD=secret\nCRM_PROXY_MODE=local\nTUNNEL_TOKEN=stale-token\n");
    const r = run(root, [mkPackage(), "--yes"]);
    assert.equal(r.status, 0, r.out);
    assert.match(r.log, /--profile tunnel stop cloudflared/);
    assert.doesNotMatch(r.log, /--profile tunnel (?:up|run)/);
  });

  test("modo tunnel mantem o perfil quando ha token configurado", () => {
    const root = mkRoot();
    writeFileSync(join(root, ".env"), "OWNER_DB_PASSWORD=secret\nCRM_PROXY_MODE=tunnel\nTUNNEL_TOKEN=token\n");
    const r = run(root, [mkPackage(), "--yes"]);
    assert.equal(r.status, 0, r.out);
    assert.match(r.log, /--profile tunnel/);
  });

  test("recusa pacote com caminho inseguro e hash errado", () => {
    const root = mkRoot();
    const dir = mkdtempSync(join(tmpdir(), "crm-upd-evil-"));
    writeFileSync(join(dir, "x"), "x");
    const evil = join(dir, "evil.tar.gz");
    assert.equal(spawnSync("tar", ["-czf", evil, "-C", dir, "--transform", "s,^,../,", "x"]).status, 0);
    const r = run(root, [evil, "--yes"]);
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /unsafe paths/);
    const h = run(root, [mkPackage(), "--yes", "--sha256", "0".repeat(64)]);
    assert.equal(h.status, 2, h.out);
    assert.match(h.out, /hash mismatch/i);
    assert.equal(version(root), "1.0.0");
  });

  test("--dry-run nao altera nada", () => {
    const root = mkRoot();
    const r = run(root, [mkPackage(), "--dry-run"]);
    assert.equal(r.status, 0, r.out);
    assert.equal(version(root), "1.0.0");
    assert.ok(!r.log.includes("pg_dump"));
  });
});
