import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFile, unlink, writeFile } from "node:fs/promises";
import ts from "typescript";

const sourcePath = fileURLToPath(new URL("../src/lib/data/query.ts", import.meta.url));
const compiledPath = join(dirname(sourcePath), `.query-test-${randomUUID()}.mjs`);
const source = await readFile(sourcePath, "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
await writeFile(compiledPath, compiled, { flag: "wx" });
let query;
try { query = await import(pathToFileURL(compiledPath).href); }
finally { await unlink(compiledPath); }

test("a consulta de métricas do proprietário mantém os parâmetros de período", () => {
  const path = query.appendQuery("/product-owner/overview", {
    from: "2026-12-12",
    to: "2026-12-12",
    timezone: "America/Sao_Paulo",
  });
  const url = new URL(path, "http://localhost");
  assert.equal(url.pathname, "/product-owner/overview");
  assert.equal(url.searchParams.get("from"), "2026-12-12");
  assert.equal(url.searchParams.get("to"), "2026-12-12");
  assert.equal(url.searchParams.get("timezone"), "America/Sao_Paulo");
});

test("parâmetros vazios não deixam um separador de query solto", () => {
  assert.equal(query.appendQuery("/product-owner/overview", {}), "/product-owner/overview");
});
