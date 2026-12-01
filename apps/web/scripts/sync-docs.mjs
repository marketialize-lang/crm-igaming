// Copia o contrato de eventos e o guia de atualizacao (4 idiomas) para public/docs, de onde o painel os oferece como link (assistente, Licenca e atualizacoes).
// O contrato oficial continua em docs/; rode este script ao alterar o contrato:  node scripts/sync-docs.mjs
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const docs = join(web, "..", "..", "docs");
const map = {
  installation: { "pt-BR": "INSTALACAO.md", en: "en/INSTALLATION.md", "zh-CN": "zh/INSTALLATION.md", es: "es/INSTALACION.md" },
  "free-channels": { "pt-BR": "CANAIS-GRATIS.md", en: "en/FREE-CHANNELS.md", "zh-CN": "zh/FREE-CHANNELS.md", es: "es/CANALES-GRATIS.md" },
  "event-contract": { "pt-BR": "CONTRATO-DE-EVENTOS-V1.md", en: "en/EVENT-CONTRACT-V1.md", "zh-CN": "zh/EVENT-CONTRACT-V1.md", es: "es/CONTRATO-DE-EVENTOS-V1.md" },
  update: { "pt-BR": "ATUALIZACAO.md", en: "en/UPDATING.md", "zh-CN": "zh/UPDATING.md", es: "es/ACTUALIZACION.md" },
};
mkdirSync(join(web, "public", "docs"), { recursive: true });
for (const [name, files] of Object.entries(map)) {
  for (const [locale, file] of Object.entries(files)) {
    const from = join(docs, file);
    if (!existsSync(from)) { console.log(`ignorado (nao existe): ${from}`); continue; }
    copyFileSync(from, join(web, "public", "docs", `${name}.${locale}.md`));
    console.log(`ok: ${name}.${locale}.md`);
  }
}
