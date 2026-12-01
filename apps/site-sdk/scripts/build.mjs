// Sem dependencias: copia os arquivos prontos para dist/ (o que a casa publica no site).
import { cp, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
await rm(join(root, "dist"), { recursive: true, force: true });
await mkdir(join(root, "dist"), { recursive: true });
for (const [from, to] of [["src/crm-site.js", "crm-site.js"], ["src/crm-site.d.ts", "crm-site.d.ts"], ["src/crm-sw.js", "crm-sw.js"], ["server/sign-token.mjs", "sign-token.mjs"]]) {
  await cp(join(root, from), join(root, "dist", to));
}
console.log("site-sdk: dist/crm-site.js, dist/crm-site.d.ts, dist/crm-sw.js, dist/sign-token.mjs");
