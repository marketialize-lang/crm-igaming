/** Regressions do instalador em uma fixture temporária com Docker simulado. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const INSTALL = fileURLToPath(new URL("../../../../infra/install.sh", import.meta.url));
const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

test("rejects tunnel tokens passed as command-line arguments without echoing them", () => {
  const root = mkdtempSync(join(tmpdir(), "crm-install-token-"));
  const infra = join(root, "infra");
  mkdirSync(infra, { recursive: true });
  const script = join(infra, "install.sh");
  writeFileSync(script, readFileSync(INSTALL));
  const secret = "test-tunnel-secret-must-not-appear";
  const result = spawnSync("bash", [script, "--tunnel", secret, "--host", "crm.example.test"], {
    cwd: root,
    encoding: "utf8",
    timeout: 5_000,
  });
  assert.equal(result.status, 2, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /opcao desconhecida/i);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, new RegExp(secret));
});

test("active install examples never put a Cloudflare token in argv", () => {
  const examples = [
    readFileSync(join(ROOT, "scripts/tutorials/scripts/install-cloud.json"), "utf8"),
    readFileSync(join(ROOT, "scripts/tutorials/scripts/installation.json"), "utf8"),
    readFileSync(join(ROOT, "docs/INSTALACAO.md"), "utf8"),
    readFileSync(join(ROOT, "apps/web/src/lib/tutorials/guides.ts"), "utf8"),
    readFileSync(join(ROOT, "site/i18n/source.json"), "utf8"),
    readFileSync(join(ROOT, "site/i18n/tr_c.py"), "utf8"),
    readFileSync(join(ROOT, "site/index.html"), "utf8"),
    readFileSync(join(ROOT, "site/en/index.html"), "utf8"),
    readFileSync(join(ROOT, "site/zh/index.html"), "utf8"),
    readFileSync(join(ROOT, "site/es/index.html"), "utf8"),
  ].join("\n");
  assert.doesNotMatch(examples, /--tunnel\s+(?:TOKEN|<TOKEN>|SEU_TOKEN|YOUR_TOKEN|TU_TOKEN)\b/i);
});

test("mudar uma instalacao de Tunnel para local limpa o token e para a entrada publica", () => {
  const root = mkdtempSync(join(tmpdir(), "crm-install-local-"));
  const infra = join(root, "infra");
  const bin = join(root, "bin");
  mkdirSync(infra, { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(infra, "docker-compose.yml"), "name: crm-test\n");
  writeFileSync(join(infra, "install.sh"), readFileSync(INSTALL));
  writeFileSync(join(root, ".env"), [
    "BOOTSTRAP_ADMIN_EMAIL=admin@example.test",
    "INSTALL_LANGUAGE=pt-BR",
    "CRM_PROXY_MODE=tunnel",
    "TUNNEL_TOKEN=old-secret-token",
    "HTTP_BIND=127.0.0.1",
    "HTTP_PORT=8080",
    "HTTPS_BIND=127.0.0.1",
    "HTTPS_PORT=8443",
    "PUBLIC_BASE_URL=https://crm.example.test",
    "",
  ].join("\n"));
  const log = join(root, "commands.log");
  writeFileSync(join(bin, "docker"), `#!/bin/sh
printf '%s\\n' "$*" >> "$STUB_LOG"
case "$*" in
  *"exec -T proxy wget"*) echo '{"ok":true}'; exit 0 ;;
  *"run --rm --no-deps migrate node dist/src/scripts/bootstrap-owner.js"*) echo 'BOOTSTRAP_OWNER_EXISTS'; exit 0 ;;
esac
exit 0
`);
  writeFileSync(join(bin, "ss"), "#!/bin/sh\nexit 0\n");
  writeFileSync(join(bin, "df"), "#!/bin/sh\nprintf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n/dev/mock 100000000 1000000 99000000 1%% /\\n'\n");
  chmodSync(join(bin, "docker"), 0o755);
  chmodSync(join(bin, "ss"), 0o755);
  chmodSync(join(bin, "df"), 0o755);

  const result = spawnSync("bash", [join(infra, "install.sh"), "--local", "--admin-email", "admin@example.test"], {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_LOG: log },
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const env = readFileSync(join(root, ".env"), "utf8");
  assert.match(env, /^CRM_PROXY_MODE=local$/m);
  assert.match(env, /^TUNNEL_TOKEN=$/m);
  assert.match(env, /^HTTP_BIND=127\.0\.0\.1$/m);
  const calls = readFileSync(log, "utf8");
  assert.match(calls, /--profile tunnel stop cloudflared/);
  const composeUp = calls.split("\n").find((line) => / up -d --build/.test(line));
  assert.ok(composeUp, calls);
  assert.doesNotMatch(composeUp, /--profile tunnel/);
});
