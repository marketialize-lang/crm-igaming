import { Injectable, OnModuleDestroy } from "@nestjs/common";
import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { sql, type SQL } from "drizzle-orm";
import { config } from "../config.js";

// numeric -> string (nunca float); timestamptz -> Date (padrao); int8 -> string
pg.types.setTypeParser(1700, (v) => v);

export type Tx = NodePgDatabase<Record<string, never>>;
export type Row = Record<string, any>;

/**
 * Acesso ao banco. A aplicacao usa o papel `crm_app` (sujeito a RLS).
 * Todo acesso a dados de negocio passa por `withTenant`, que abre transacao e faz SET LOCAL app.tenant_id.
 */
@Injectable()
export class DbService implements OnModuleDestroy {
  readonly pool: pg.Pool;
  readonly db: Tx;

  constructor() {
    this.pool = new pg.Pool({ connectionString: config.databaseUrl, max: Number(process.env.DB_POOL_MAX ?? 20) });
    this.db = drizzle(this.pool);
  }

  async onModuleDestroy() {
    await this.pool.end();
  }

  /** Executa `fn` numa transacao com o tenant definido (RLS). */
  async withTenant<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new Error("tenantId invalido");
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
      return fn(tx as unknown as Tx);
    });
  }

  /** Consulta sem tenant: so para funcoes SECURITY DEFINER (login, sessao, chave de ingestao, agendador). */
  async rawRows<T extends Row = Row>(q: SQL): Promise<T[]> {
    const r = await this.db.execute(q);
    return r.rows.map(reviveRow) as T[];
  }
}

// O driver node-postgres do Drizzle devolve timestamptz como texto ("2026-11-18 15:31:53.123+00").
// Convertemos para Date nas linhas lidas (so valores de primeiro nivel; jsonb fica intacto).
const TS_RE = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z|[+-]\d{2}(?::?\d{2})?)$/;
function reviveRow(row: Record<string, unknown>): Row {
  for (const k in row) {
    const v = row[k];
    if (typeof v === "string" && v.length >= 19 && v.length <= 35) {
      const m = TS_RE.exec(v);
      if (m) {
        let off = m[3]!;
        if (off !== "Z") off = off.length === 3 ? `${off}:00` : off.includes(":") ? off : `${off.slice(0, 3)}:${off.slice(3)}`;
        row[k] = new Date(`${m[1]}T${m[2]}${off}`);
      }
    }
  }
  return row as Row;
}

export async function rows<T extends Row = Row>(tx: Tx, q: SQL): Promise<T[]> {
  const r = await tx.execute(q);
  return r.rows.map(reviveRow) as T[];
}

export async function one<T extends Row = Row>(tx: Tx, q: SQL): Promise<T | undefined> {
  const r = await tx.execute(q);
  return r.rows[0] ? (reviveRow(r.rows[0]) as T) : undefined;
}

/** Array JS como UM parametro (o Drizzle expandiria `${array}` em lista). Use com cast: `${arr(x)}::text[]`. */
export function arr(values: readonly unknown[]): SQL {
  return sql`${sql.param([...values])}`;
}
