import { readFileSync } from "node:fs";

let cached: string | undefined;

/** Versao instalada: APP_VERSION (se definida) ou o "version" do package.json da API. Aparece no painel e em /health. */
export function appVersion(): string {
  if (cached) return cached;
  const env = process.env.APP_VERSION?.trim();
  if (env) return (cached = env);
  try {
    const pkg = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version?: string };
    return (cached = pkg.version ?? "0.0.0");
  } catch {
    return (cached = "0.0.0");
  }
}
