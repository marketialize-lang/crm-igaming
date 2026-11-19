#!/usr/bin/env node
/**
 * Ferramenta do VENDEDOR para gerar licencas. Fica FORA do bundle de producao (pasta scripts/, fora de src/,
 * nao compilada para dist e nao copiada para a imagem Docker). Nunca envie a chave privada ao cliente.
 *
 * Uso (Node 22+):
 *   node --experimental-strip-types scripts/license-sign.ts keygen --out ~/crm-licencas
 *   node --experimental-strip-types scripts/license-sign.ts sign --key ~/crm-licencas/vendor-private.pem \
 *        --customer "Empresa X" --email dono@x.com --plan trial --days 7 --installation <ID>
 *   node --experimental-strip-types scripts/license-sign.ts sign --key ... --plan multi5 --lifetime \
 *        --modules influencers_advanced,money_layer --installation <ID>
 *   node --experimental-strip-types scripts/license-sign.ts inspect <arquivo-ou-texto-da-licenca>
 *
 * O ID da instalacao aparece no painel (Configuracoes > Licenca) ou em GET /api/v1/license/installation.
 */
import { createPrivateKey, generateKeyPairSync, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLAN_MAX_BRANDS, PLANS, PREMIUM_MODULES, loadPublicKey, signLicense, verifyLicense, type LicensePayload, type Plan } from "../src/license/license-format.ts";
import { VENDOR_PUBLIC_KEY_PEM } from "../src/license/public-key.ts";

function args(argv: string[]): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[a.slice(2)] = true;
    else {
      out[a.slice(2)] = next;
      i++;
    }
  }
  return out;
}

function die(msg: string): never {
  console.error(`erro: ${msg}`);
  process.exit(1);
}

const [cmd, ...rest] = process.argv.slice(2);
const o = args(rest);

if (cmd === "keygen") {
  const dir = typeof o.out === "string" ? o.out : die("--out <pasta> obrigatorio");
  if (existsSync(join(dir, "vendor-private.pem")) && !o.force) die("ja existe uma chave nessa pasta (use --force para sobrescrever)");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(join(dir, "vendor-private.pem"), privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  writeFileSync(join(dir, "vendor-public.pem"), publicKey.export({ type: "spki", format: "pem" }));
  console.log(`chaves geradas em ${dir}. GUARDE a privada com seguranca (backup offline).`);
  console.log("Cole a publica em apps/api/src/license/public-key.ts:\n");
  console.log(publicKey.export({ type: "spki", format: "pem" }));
} else if (cmd === "sign") {
  const keyFile = typeof o.key === "string" ? o.key : die("--key <vendor-private.pem> obrigatorio");
  const plan = (typeof o.plan === "string" ? o.plan : die(`--plan obrigatorio (${PLANS.join("|")})`)) as Plan;
  if (!PLANS.includes(plan)) die(`plano invalido: ${plan}`);
  const installationId = typeof o.installation === "string" ? o.installation : die("--installation <ID> obrigatorio");
  const customer = typeof o.customer === "string" ? o.customer : die("--customer obrigatorio");
  const days = typeof o.days === "string" ? Number(o.days) : plan === "trial" ? 7 : null;
  if (o.lifetime && plan === "trial") die("licenca de teste nao pode ser vitalicia");
  const modules = typeof o.modules === "string" ? o.modules.split(",").map((m) => m.trim()).filter(Boolean) : plan === "trial" ? [...PREMIUM_MODULES] : [];
  for (const m of modules) if (!(PREMIUM_MODULES as readonly string[]).includes(m)) die(`modulo desconhecido: ${m} (validos: ${PREMIUM_MODULES.join(", ")})`);
  const maxBrands = typeof o["max-brands"] === "string" ? Number(o["max-brands"]) : PLAN_MAX_BRANDS[plan];
  const now = new Date();
  const payload: LicensePayload = {
    v: 1,
    licenseId: typeof o["license-id"] === "string" ? o["license-id"] : randomUUID(),
    customer: { name: customer, ...(typeof o.email === "string" ? { email: o.email } : {}) },
    plan,
    maxBrands,
    modules: modules as LicensePayload["modules"],
    issuedAt: now.toISOString(),
    expiresAt: o.lifetime || days === null ? null : new Date(now.getTime() + days * 86_400_000).toISOString(),
    installationId,
  };
  const text = signLicense(payload, createPrivateKey(readFileSync(keyFile)));
  if (typeof o.out === "string") {
    writeFileSync(o.out, text + "\n");
    console.log(`licenca gravada em ${o.out}`);
  }
  console.log(text);
} else if (cmd === "inspect") {
  const src = rest[0] ?? die("informe o arquivo ou o texto da licenca");
  const text = existsSync(src) ? readFileSync(src, "utf8") : src;
  const body = text.trim().split(".")[1] ?? "";
  console.log(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
  const pub = typeof o.pub === "string" ? readFileSync(o.pub, "utf8") : VENDOR_PUBLIC_KEY_PEM;
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  const r = verifyLicense(text, loadPublicKey(pub), payload.installationId);
  console.log(r.ok ? "assinatura: VALIDA" : `assinatura: INVALIDA (${r.reason})`);
} else {
  console.log("comandos: keygen | sign | inspect   (veja o cabecalho deste arquivo)");
  process.exit(cmd ? 1 : 0);
}
