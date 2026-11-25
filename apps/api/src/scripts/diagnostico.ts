/**
 * `pnpm diagnostico` — diagnostico gratuito OFFLINE. Roda no servidor do operador, sobre um export CSV/JSON de 30-90 dias
 * (layout em docs/DIAGNOSTICO.md) ou sobre o proprio banco do CAIYUAN. Nada sai da maquina: sem rede, sem telemetria.
 * Rejeita arquivos com telefone, e-mail, nome, documento ou IP (codigo de saida 2).
 *
 *   pnpm diagnostico --in ./export --lang all --out ./relatorio
 *   pnpm diagnostico --db --tenant <uuid> --days 60
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { analyze, type AnalysisOptions, type Diagnosis } from "../diagnostico/analysis.js";
import { LANGS, LANG_ALIASES, PII_MESSAGE, type Lang } from "../diagnostico/i18n.js";
import { LayoutError, PiiError } from "../diagnostico/pii.js";
import { guardTables, loadTables, toDataset } from "../diagnostico/parse.js";
import { renderReport } from "../diagnostico/report.js";
import { datasetFromDb } from "../diagnostico/db-source.js";
import type { Dataset } from "../diagnostico/types.js";

export interface RunOptions extends AnalysisOptions {
  input?: string;
  db?: { tenantId?: string; days: number };
  out: string;
  langs: Lang[];
  currency?: string;
  pdf?: boolean;
  checkOnly?: boolean;
  now?: Date;
}
export interface RunResult { dataset: Dataset; diagnosis: Diagnosis; files: string[]; pdfs: string[] }

const HELP = `
CAIYUAN 财源 — diagnostico gratuito (offline)

  pnpm diagnostico --in <pasta|arquivo.json> [--lang pt|en|zh|all] [--out <pasta>] [--pdf]
  pnpm diagnostico --db [--tenant <uuid>] [--days 60]        (usa DATABASE_OWNER_URL / DATABASE_URL, somente leitura)

  --in PATH        Pasta com players/deposits/withdrawals/bonuses/bets/costs (.csv ou .json) ou um JSON unico
  --db             Le o proprio banco do CAIYUAN (jogadores pseudonimizados na saida)
  --tenant ID      Tenant do banco (opcional se houver um so)
  --days N         Dias do banco (padrao 60; recomendado 30 a 90)
  --lang L         pt, en, zh ou all (padrao all)
  --out DIR        Pasta de saida (padrao ./diagnostico-out)
  --currency XXX   Moeda do export (padrao: coluna currency dos depositos, ou USD)
  --migrate LIST   % de GGR migrado para jogos sem royalty (padrao 10,25,50)
  --sla H          SLA de saque em horas (padrao 24 ou costs.csv)
  --pilot-days N   Duracao do piloto proposto (padrao 30)
  --holdout P      % de controle do piloto (padrao 10)
  --fee P          % do lucro incremental provado cobrado no piloto (padrao 15)
  --pdf            Tambem gera PDF se houver Chromium/Chrome instalado
  --check          So valida layout e dados pessoais (nao gera relatorio)
`;

function findChrome(): string | null {
  for (const b of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "chrome"]) {
    if (spawnSync(b, ["--version"], { stdio: "ignore" }).status === 0) return b;
  }
  return null;
}

/** Nucleo testavel: nao imprime nem encerra o processo. Lanca PiiError / LayoutError. */
export async function runDiagnostico(o: RunOptions, dbClient?: { query(q: string, p?: unknown[]): Promise<{ rows: any[] }> }): Promise<RunResult | null> {
  let ds: Dataset;
  if (o.input) {
    const t = loadTables(o.input);
    guardTables(t);
    ds = toDataset(t, o.currency);
  } else if (o.db && dbClient) {
    let tenant = o.db.tenantId;
    if (!tenant) {
      const ids = (await dbClient.query(`select id from tenants`)).rows;
      if (ids.length !== 1) throw new LayoutError([`informe --tenant (${ids.length} tenants no banco)`]);
      tenant = ids[0].id;
    }
    ds = await datasetFromDb(dbClient, tenant!, o.db.days);
  } else throw new LayoutError(["informe --in <pasta|arquivo> ou --db"]);
  if (o.currency) ds.currency = o.currency.toUpperCase();
  if (o.checkOnly) return null;
  const diagnosis = analyze(ds, o);
  mkdirSync(o.out, { recursive: true });
  const files: string[] = [], pdfs: string[] = [];
  const chrome = o.pdf ? findChrome() : null;
  for (const lang of o.langs) {
    const f = join(o.out, `diagnostico.${lang}.html`);
    writeFileSync(f, renderReport(diagnosis, lang, o.now));
    files.push(f);
    if (chrome) {
      const pdf = join(o.out, `diagnostico.${lang}.pdf`);
      const r = spawnSync(chrome, ["--headless", "--disable-gpu", ...(process.env.DIAGNOSTICO_CHROME_NO_SANDBOX === "1" ? ["--no-sandbox"] : []), "--no-first-run", "--disable-extensions", "--disable-sync", "--disable-background-networking", `--print-to-pdf=${pdf}`, "--no-pdf-header-footer", pathToFileURL(resolve(f)).href], { stdio: "ignore", timeout: 60_000 });
      if (r.status === 0) pdfs.push(pdf);
    }
  }
  const j = join(o.out, "diagnostico.json");
  writeFileSync(j, JSON.stringify(diagnosis, null, 2));
  files.push(j);
  return { dataset: ds, diagnosis, files, pdfs };
}

function parseLangs(v: string | undefined): Lang[] {
  if (!v || v === "all") return LANGS;
  const l = LANG_ALIASES[v.toLowerCase()];
  if (!l) throw new LayoutError([`--lang invalido: ${v} (pt, en, zh ou all)`]);
  return [l];
}

export async function main(argv: string[]): Promise<number> {
  let values: Record<string, any>;
  try {
    ({ values } = parseArgs({ args: argv, allowPositionals: false, options: {
      in: { type: "string" }, db: { type: "boolean" }, tenant: { type: "string" }, days: { type: "string" }, lang: { type: "string" }, out: { type: "string" }, currency: { type: "string" },
      migrate: { type: "string" }, sla: { type: "string" }, "pilot-days": { type: "string" }, holdout: { type: "string" }, fee: { type: "string" }, pdf: { type: "boolean" }, check: { type: "boolean" }, help: { type: "boolean", short: "h" },
    } }));
  } catch (e) { console.error((e as Error).message); console.error(HELP); return 1; }
  if (values.help) { console.log(HELP); return 0; }
  const num = (v: unknown) => (v === undefined ? undefined : Number(v));
  // `pnpm diagnostico` roda dentro de apps/api: caminhos relativos valem a partir de onde o operador digitou o comando
  const cwd = process.env.INIT_CWD ?? process.cwd();
  try {
    const opts: RunOptions = {
      input: values.in ? resolve(cwd, values.in) : undefined, out: resolve(cwd, values.out ?? "diagnostico-out"), langs: parseLangs(values.lang), currency: values.currency, pdf: !!values.pdf, checkOnly: !!values.check,
      migratePcts: values.migrate ? String(values.migrate).split(",").map(Number).filter((x) => x > 0 && x <= 100) : undefined, slaHours: num(values.sla), pilotDays: num(values["pilot-days"]), holdoutPct: num(values.holdout), pilotFeePct: num(values.fee),
    };
    let client: import("pg").Client | undefined;
    if (values.db) {
      const { default: pg } = await import("pg");
      client = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL ?? process.env.DATABASE_URL });
      await client.connect();
      opts.db = { tenantId: values.tenant, days: Math.min(Math.max(num(values.days) ?? 60, 7), 180) };
    }
    try {
      const r = await runDiagnostico(opts, client as never);
      if (!r) { console.log("OK: layout valido e sem dados pessoais."); return 0; }
      console.log(`Diagnostico gerado em ${opts.out}`);
      for (const f of [...r.files, ...r.pdfs]) console.log(`  ${f}`);
      if (values.pdf && !r.pdfs.length) console.log("  (PDF: Chromium/Chrome nao encontrado; abra o HTML e use Imprimir > Salvar como PDF)");
      console.log("Nada saiu deste servidor.");
      return 0;
    } finally { await client?.end(); }
  } catch (e) {
    if (e instanceof PiiError) {
      for (const l of LANGS) console.error(`\n[${l}] ${PII_MESSAGE[l]}`);
      console.error("");
      for (const f of e.findings) console.error(`  - ${f.file}${f.column ? ` · ${f.column}` : ""} · ${f.reason} (${f.rows})`);
      return 2;
    }
    if (e instanceof LayoutError) { console.error(`ERRO de layout:\n  - ${e.issues.join("\n  - ")}\n(ver docs/DIAGNOSTICO.md)`); return 3; }
    console.error((e as Error).message);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c));
}
