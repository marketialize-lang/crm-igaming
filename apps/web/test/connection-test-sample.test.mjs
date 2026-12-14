import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFile, unlink, writeFile } from "node:fs/promises";
import ts from "typescript";
import { crmEventSchema } from "@crm/shared";

const sourcePath = fileURLToPath(new URL("../src/components/code-samples.ts", import.meta.url));
const compiledPath = join(dirname(sourcePath), `.code-samples-test-${randomUUID()}.mjs`);
const source = await readFile(sourcePath, "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
await writeFile(compiledPath, compiled, { flag: "wx" });
let sample;
try { sample = (await import(pathToFileURL(compiledPath).href)).SAMPLE_EVENT; }
finally { await unlink(compiledPath); }

test("o exemplo inicial do teste de conexão é um depósito válido no contrato v1", () => {
  assert.equal(crmEventSchema.safeParse(sample).success, true);
  assert.equal(sample.type, "deposito");
  assert.equal(sample.occurred_at, "2026-11-18T14:21:13-03:00", "timestamp fixo evita divergência entre SSR e hydration");
  assert.equal(typeof sample.amount, "string");
  assert.equal("user_id" in sample, false);
  assert.equal("amount_cents" in sample, false);
});
