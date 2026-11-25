// Confere: (1) os 4 idiomas tem as mesmas chaves; (2) toda chave usada no codigo existe.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// Funciona de qualquer pasta (raiz do monorepo ou apps/web).
process.chdir(join(dirname(fileURLToPath(import.meta.url)), ".."));
const langs = ["pt-BR", "en", "zh-CN", "es"];
const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? flat(v, p + k + ".") : [p + k]));
const keys = Object.fromEntries(langs.map((l) => [l, new Set(flat(JSON.parse(readFileSync(`messages/${l}.json`, "utf8"))))]));
let errors = 0;
for (const l of langs) for (const k of keys["pt-BR"]) if (!keys[l].has(k)) (errors++, console.log(`[${l}] falta ${k}`));
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : /\.tsx?$/.test(f) ? [join(d, f)] : []));
for (const file of walk("src")) {
  const whole = readFileSync(file, "utf8");
  // cada funcao/componente tem o proprio escopo de variaveis
  for (const src of whole.split(/\n(?=(?:export )?(?:default )?(?:async )?function )/)) {
  const vars = {};
  for (const m of src.matchAll(/const (\w+) = useTranslations\((?:"([\w.]+)")?\)/g)) vars[m[1]] = m[2] ?? "";
  for (const [v, ns] of Object.entries(vars)) {
    for (const m of src.matchAll(new RegExp(`\\b${v}\\(\\s*"([\\w.]+)"`, "g"))) {
      const full = ns ? `${ns}.${m[1]}` : m[1];
      if (!keys["pt-BR"].has(full) && ![...keys["pt-BR"]].some((k) => k.startsWith(full + "."))) (errors++, console.log(`${file}: chave inexistente ${full}`));
    }
    // chaves dinamicas t(`grupo.${x}`): o grupo precisa existir
    for (const m of src.matchAll(new RegExp(`\\b${v}\\(\\s*\x60([\\w.]+)\\.\\$\\{`, "g"))) {
      const full = ns ? `${ns}.${m[1]}` : m[1];
      if (![...keys["pt-BR"]].some((k) => k.startsWith(full + "."))) (errors++, console.log(`${file}: grupo de chaves inexistente ${full}`));
    }
  }
  }
}
console.log(errors ? `${errors} problema(s)` : "i18n ok");
process.exit(errors ? 1 : 0);
