import { randomBytes } from "node:crypto";
import pg from "pg";
import { hashPassword } from "../auth/auth.service.js";

/** Cria o primeiro tenant/dono uma única vez. Reruns nunca redefinem credenciais existentes. */
const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
const connectionString = process.env.DATABASE_OWNER_URL;
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("BOOTSTRAP_ADMIN_EMAIL ausente ou inválido");
if (!connectionString) throw new Error("DATABASE_OWNER_URL ausente");

const client = new pg.Client({ connectionString });
await client.connect();
try {
  await client.query("BEGIN");
  await client.query("LOCK TABLE users IN EXCLUSIVE MODE");
  const existing = await client.query("SELECT id FROM users LIMIT 1");
  if (existing.rowCount) {
    await client.query("COMMIT");
    console.log("BOOTSTRAP_OWNER_EXISTS: nenhuma conta foi alterada");
  } else {
    if (!password || password.length < 20) throw new Error("BOOTSTRAP_ADMIN_PASSWORD ausente ou fraca para o primeiro usuário");
    const emailUsed = await client.query("SELECT id FROM users WHERE lower(email) = lower($1) LIMIT 1", [email]);
    if (emailUsed.rowCount) throw new Error("O e-mail informado já pertence a uma conta");
    const tenantId = randomBytes(16).toString("hex").replace(/^(........)(....)(....)(....)(............)$/, "$1-$2-4$3-a$4-$5");
    const passwordHash = await hashPassword(password);
    await client.query("INSERT INTO tenants (id, name, base_currency) VALUES ($1, $2, 'USD')", [tenantId, "Minha empresa"]);
    await client.query(
      "INSERT INTO users (tenant_id, name, email, password_hash, role, locale) VALUES ($1, $2, $3, $4, 'owner', $5)",
      [tenantId, email.split("@")[0]?.slice(0, 120) || "Administrador", email, passwordHash, process.env.INSTALL_LANGUAGE || "pt-BR"],
    );
    await client.query("COMMIT");
    console.log("BOOTSTRAP_OWNER_CREATED: usuário administrador inicial criado; troque a senha no primeiro acesso");
  }
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
