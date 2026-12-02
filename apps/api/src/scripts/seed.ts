import pg from "pg";
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { DEFAULT_TEMPERATURE_RULES } from "@crm/shared";
import { config } from "../config.js";
import { CryptoService } from "../common/crypto.service.js";
import { hashPassword } from "../auth/auth.service.js";
import { defaultSettings, slugify } from "../brands/brands.service.js";
import { SEED_RATES_USD } from "../fx/fx.controller.js";
import { seedDemoContent } from "./seed-demo.js";

export interface SeedOutput {
  tenantId: string;
  apiUrl: string;
  webhookUrl: string;
  users: { email: string; password: string; role: string }[];
  brands: { id: string; name: string; currency: string; timezone: string; country: string; publicKey: string; secret: string }[];
}

type SeedBrand = { name: string; currency: string; timezone: string; country: string; locale: "pt-BR" | "en" | "zh-CN" | "es" };

const DEMO_BRANDS = [
  { name: "Casa Colômbia", currency: "COP", timezone: "America/Bogota", country: "CO", locale: "es" as const },
  { name: "Lucky Manila", currency: "PHP", timezone: "Asia/Manila", country: "PH", locale: "en" as const },
  { name: "Golden Vegas", currency: "USD", timezone: "America/New_York", country: "US", locale: "en" as const },
];

/**
 * Seed de demonstracao: APAGA e recria o tenant "Demo Group" (somente ele).
 * Imprime senhas e chaves de API (uma por casa) e grava apps/api/.demo-credentials.json (fora do git).
 */
export async function seed(
  ownerUrl = config.databaseOwnerUrl,
  opts: { quiet?: boolean; writeFile?: boolean; tenantName?: string; emailDomain?: string; brands?: SeedBrand[]; /** Fases 2 e 3 preenchidas na 1a casa (CLI liga por padrao; testes nao). */ demo?: boolean } = {},
): Promise<SeedOutput> {
  if (!ownerUrl) throw new Error("DATABASE_OWNER_URL e obrigatoria para o seed");
  // A1 / B-7: em producao o seed (que imprime senhas e segredos) so roda em modo demonstracao.
  if (config.isProd && process.env.DEMO_MODE !== "1" && process.env.SEED_ALLOW !== "1") {
    throw new Error("seed bloqueado em producao: use DEMO_MODE=1 (demonstracao) ou SEED_ALLOW=1");
  }
  const tenantName = opts.tenantName ?? "Demo Group";
  const domain = opts.emailDomain ?? "demo.local";
  const configuredBrands = opts.brands ?? DEMO_BRANDS;
  const defaultLocale = configuredBrands[0]?.locale ?? "pt-BR";
  const crypto = new CryptoService();
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query("begin");
    const old = await client.query(`select id from tenants where name = $1`, [tenantName]);
    for (const o of old.rows) {
      await client.query(`select set_config('app.tenant_id', $1, true)`, [o.id]);
      await client.query(`delete from tenants where id = $1`, [o.id]);
    }
    const t = await client.query(`insert into tenants (name, base_currency, created_via) values ($1, $2, 'seed') returning id`, [tenantName, config.baseCurrency]);
    const tenantId: string = t.rows[0].id;
    await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);

    const users = [
      { name: "Dono Demo", email: `owner@${domain}`, role: "owner", password: randomBytes(9).toString("base64url") },
      { name: "Atendente Demo", email: `agente@${domain}`, role: "agent", password: randomBytes(9).toString("base64url") },
    ];
    const userIds: string[] = [];
    for (const u of users) {
      await client.query(`delete from users where lower(email) = lower($1)`, [u.email]);
      const r = await client.query(
        `insert into users (tenant_id, name, email, password_hash, role, brand_ids, locale) values ($1,$2,$3,$4,$5,null,$6) returning id`,
        [tenantId, u.name, u.email, await hashPassword(u.password), u.role, defaultLocale],
      );
      userIds.push(r.rows[0].id);
    }

    const today = new Date().toISOString().slice(0, 10);
    const yearAgo = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
    const base = config.baseCurrency;
    const baseRate = Number(SEED_RATES_USD[base] ?? "1");
    for (const [cur, usd] of Object.entries(SEED_RATES_USD)) {
      const rate = (Number(usd) / baseRate).toPrecision(12);
      for (const d of [yearAgo, today]) {
        await client.query(`insert into fx_rates (tenant_id, currency, date, rate_to_base) values ($1,$2,$3,$4)`, [tenantId, cur, d, rate]);
      }
    }

    const brands: SeedOutput["brands"] = [];
    for (const b of configuredBrands) {
      const settings = defaultSettings(b.name, {
        currency: b.currency,
        timezone: b.timezone,
        defaultLocale: b.locale,
        countries: [b.country],
        temperatureRules: { ...DEFAULT_TEMPERATURE_RULES },
        chineseMetricsMode: false,
      });
      const r = await client.query(
        `insert into brands (tenant_id, name, slug, settings, is_demo) values ($1,$2,$3,$4::jsonb,true) returning id`,
        [tenantId, b.name, slugify(b.name), JSON.stringify(settings)],
      );
      const brandId: string = r.rows[0].id;
      await client.query(`insert into field_mappings (brand_id, tenant_id) values ($1,$2)`, [brandId, tenantId]);
      const publicKey = "brk_live_" + randomBytes(18).toString("base64url").replace(/[-_]/g, "x").slice(0, 24);
      const secret = randomBytes(32).toString("base64url");
      await client.query(
        `insert into api_keys (tenant_id, brand_id, name, public_key, secret_enc, secret_hash, created_by) values ($1,$2,'Simulador',$3,$4,$5,$6)`,
        [tenantId, brandId, publicKey, crypto.encrypt(secret), CryptoService.sha256(secret), userIds[0]],
      );
      brands.push({ id: brandId, name: b.name, currency: b.currency, timezone: b.timezone, country: b.country, publicKey, secret });
    }
    if (opts.demo && brands[0]) {
      const d = await seedDemoContent(client, { tenantId, brandId: brands[0].id, ownerId: userIds[0]!, agentId: userIds[1]!, emailDomain: domain, locale: defaultLocale, crypto });
      users.push(...d.extraUsers.map((u) => ({ name: u.email, ...u })));
    }
    await client.query(
      `insert into audit_log (tenant_id, user_name, action, details) values ($1, 'seed', 'seed.demo', '{}'::jsonb)`,
      [tenantId],
    );
    await client.query("commit");

    const apiUrl = `http://localhost:${config.port}/api/v1`;
    const out: SeedOutput = {
      tenantId,
      apiUrl,
      webhookUrl: `${config.publicBaseUrl.replace(/\/$/, "")}/api/v1/events`,
      users: users.map((u) => ({ email: u.email, password: u.password, role: u.role })),
      brands,
    };
    // Em producao (container) so grava o arquivo se SEED_WRITE_FILE=1; as credenciais saem no console.
    const shouldWrite = opts.writeFile ?? (!config.isProd || process.env.SEED_WRITE_FILE === "1");
    if (shouldWrite) {
      await writeFile(fileURLToPath(new URL("../../../.demo-credentials.json", import.meta.url)), JSON.stringify(out, null, 2), { mode: 0o600 }).catch(
        (e) => console.warn(`aviso: nao gravei .demo-credentials.json (${e.message})`),
      );
    }
    if (!opts.quiet) {
      console.log("\n=== Seed de demonstracao criado (tenant 'Demo Group') ===");
      for (const u of out.users) console.log(`login: ${u.email}  senha: ${u.password}  (${u.role})`);
      for (const b of out.brands) {
        console.log(`\ncasa: ${b.name} [${b.currency} · ${b.timezone}]\n  brandId:   ${b.id}\n  X-Brand-Key: ${b.publicKey}\n  segredo:   ${b.secret}`);
      }
      console.log(`\nwebhook: POST ${out.apiUrl}/events   (credenciais tambem em apps/api/.demo-credentials.json)`);
      console.log("ATENCAO: estas senhas e segredos sao de DEMONSTRACAO. Nao use em producao; apague o arquivo e os logs depois.\n");
    }
    return out;
  } catch (e) {
    await client.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  seed(undefined, { demo: process.env.SEED_DEMO !== "0" }).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
