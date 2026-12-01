/**
 * Guardas de jogo responsavel para texto escrito pela IA (pt / en / zh). Vale SEMPRE, em qualquer nivel de autonomia.
 * Regras: sem urgencia falsa, sem prometer ganho, sem mirar perdas do jogador, sem pressionar quem pode estar em risco.
 * Lista conservadora: na duvida, bloqueia (o atendente pode reescrever).
 */
export type RgViolation = "urgencia_falsa" | "promessa_de_ganho" | "mira_perdas" | "pressao_ou_vicio" | "link_ou_contato";

const RULES: { code: RgViolation; re: RegExp }[] = [
  {
    code: "urgencia_falsa",
    re: new RegExp(
      [
        "ultim[ao]s? (horas?|chance|vagas?|minutos?)", "so hoje", "somente hoje", "apenas hoje", "corra", "acaba (hoje|em)", "termina (hoje|em)", "nao perca", "expira (hoje|em)", "agora ou nunca", "oferta rel[aâ]mpago", "ultima oportunidade",
        "last chance", "hurry", "today only", "ends (today|tonight|soon|in)", "expires (today|tonight|soon|in)", "don'?t miss out", "now or never", "act now", "limited time", "running out",
        "ultima oportunidad", "solo hoy", "oferta relampago", "se acaba hoy", "ahora o nunca",
        "限时", "马上抢", "最后机会", "今天截止", "错过不再", "仅限今天", "赶紧",
      ].join("|"),
      "i",
    ),
  },
  {
    code: "promessa_de_ganho",
    re: new RegExp(
      [
        "ganho garantido", "garantid[oa]s?", "sem risco", "lucro (certo|garantido|facil)", "dinheiro facil", "voce vai ganhar", "vai ganhar", "ganhe dinheiro", "nao tem como perder", "vitoria certa", "multiplique (seu|o) (dinheiro|saldo)",
        "guaranteed", "risk[- ]free", "sure win", "easy money", "you will win", "you'?ll win", "can'?t lose", "make money fast", "double your money",
        "ganancia garantizada", "sin riesgo", "vas a ganar", "ganaras dinero", "no puedes perder",
        "稳赚", "必赢", "保证赢", "零风险", "轻松赚钱", "包赚",
      ].join("|"),
      "i",
    ),
  },
  {
    code: "mira_perdas",
    re: new RegExp(
      [
        "recuper(e|ar) (suas|as|seus|o que) (perdas?|prejuizos?|perdeu)", "ganhe de volta", "tire o prejuizo", "volte a ganhar o que perdeu", "se recupere", "compense (suas )?perdas", "perdeu (muito|tudo)", "desforra",
        "win (it |your money )?back", "recover your (losses|money)", "make up for (your )?(losses|what you lost)", "chase (your )?losses", "get your losses back", "you lost",
        "recuper(a|e|ar) (tus |sus |las )?perdidas", "recuper(a|e) (lo que perd(i[oó]|iste))",
        "追回(损失|输)", "翻本", "挽回损失", "把输的赢回来", "你输了",
      ].join("|"),
      "i",
    ),
  },
  {
    code: "pressao_ou_vicio",
    re: new RegExp(
      [
        "deposite (agora|ja|mais)", "nao pare", "continue jogando", "mais uma (aposta|rodada|chance)", "aposte (tudo|mais)", "ultima aposta",
        "deposit (now|more)", "don'?t stop", "keep (playing|betting)", "one more (bet|spin|round)", "bet (it )?all",
        "deposita (ahora|mas)", "deposite (ahora|mas)", "sigue (jugando|apostando)", "una (apuesta|ronda) mas",
        "继续下注", "再玩一把", "别停", "立即充值",
      ].join("|"),
      "i",
    ),
  },
  {
    // V15-3: texto escrito pela IA nunca leva link, e-mail nem telefone (vetor de phishing por injecao de prompt). Variaveis {link} sao permitidas.
    code: "link_ou_contato",
    re: new RegExp(
      [
        "https?:\\/\\/", "\\bwww\\.", "[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}",
        "\\b[a-z0-9][a-z0-9-]{1,}\\.(com|net|org|io|bet|br|co|info|xyz|app|me|link|ly|cn|top|vip|club|site|online|gl|cc|tk|ru)\\b",
        "(?<![\\w{])\\+?\\d[\\d\\s().-]{7,}\\d(?![\\w}])", "\\b(t\\.me|wa\\.me|bit\\.ly)\\b",
      ].join("|"),
      "i",
    ),
  },
];

const strip = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Violacoes encontradas (lista vazia = texto liberado). */
export function rgViolations(text: string): RgViolation[] {
  const plain = strip(text);
  const found = new Set<RgViolation>();
  for (const r of RULES) if (r.re.test(plain) || r.re.test(text)) found.add(r.code);
  return [...found];
}

/** Regras enviadas ao modelo (o filtro acima continua valendo mesmo que o modelo as ignore). */
export const RG_PROMPT = [
  "Regras obrigatorias de jogo responsavel (nao negociaveis):",
  "- Nunca crie urgencia falsa (prazos inventados, 'ultima chance', 'so hoje', contagem regressiva).",
  "- Nunca prometa ou sugira ganho, lucro ou 'sem risco'. Jogar e entretenimento e pode haver perdas.",
  "- Nunca mire perdas do jogador (nada de 'recupere o que perdeu', 'ganhe de volta').",
  "- Nunca pressione a depositar ou continuar jogando. Tom respeitoso, informativo e opcional.",
  "- Nao use dados pessoais do jogador alem do primeiro nome via variavel {nome}.",
  "- Mantenha as variaveis entre chaves exatamente como estao ({nome}, {bonus}, {codigo_bonus}, {link}).",
].join("\n");

const luhn = (d: string): boolean => {
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) { let n = Number(d[d.length - 1 - i]); if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; } sum += n; }
  return sum % 10 === 0;
};

// Nome proprio apos frase de apresentacao (pt/en/es): "meu nome e Ana Souza", "my name is John", "me llamo Juan Perez".
const NAME_INTRO = /\b((?:[Mm]eu nome (?:[eé]|é)|[Mm]e chamo|[Mm]y name is|[Mm]e llamo|[Mm]i nombre es|[Ii]'?m called)\s+)\p{Lu}[\p{L}'-]+(?:\s+(?:d[aeo]s?|de la|del|van|von)?\s*\p{Lu}[\p{L}'-]+){0,3}/gu;
// Endereco: logradouro + numero (pt/es), numero + via (en), 路/街/道/巷 + 号 (zh); CEP brasileiro.
const ADDRESS = [
  /\b(?:rua|r\.|avenida|av\.|avda\.|travessa|alameda|rodovia|estrada|pra[cç]a|calle|carrera|paseo|jir[oó]n)\s+[^\n,;:]{2,60}?,?\s*(?:n[º°o.]?\s*)?\d{1,5}\b/giu,
  /\b\d{1,5}\s+(?:[A-Z][a-z]+\.?\s+){1,3}(?:street|st\.?|avenue|ave\.?|road|rd\.?|boulevard|blvd\.?|lane|ln\.?|drive|dr\.?|barangay|brgy\.?)\b/gi,
  /[一-龥]{1,12}[路街道巷弄]\d{1,5}号(?:\d{1,5}室)?/gu,
  /\b\d{5}-\d{3}\b/g,
];

/**
 * Remove dados pessoais de um texto antes de envia-lo ao provedor de IA: e-mail, telefone, CPF/CNPJ (com ou sem pontuacao), cartao, IBAN, UUID (chave PIX aleatoria),
 * documento chines (18 posicoes), PAN indiano, endereco (pt/en/es/zh, CEP) e nome proprio logo apos "meu nome e" / "my name is" / "me llamo" / "我叫".
 */
export function redactPii(text: string): string {
  let t = text.replace(NAME_INTRO, "$1[nome]").replace(/(我叫|我的名字是)[一-龥]{2,4}/gu, "$1[姓名]");
  for (const re of ADDRESS) t = t.replace(re, "[endereco]");
  return t
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[chave]")
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, "[conta]")
    .replace(/(?<![\w])\d{6}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![\w])/g, "[doc]")
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, "[doc]")
    .replace(/(?<![\w])\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?![\w])/g, "[doc]")
    .replace(/(?<![\w])\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?![\w])/g, "[doc]")
    .replace(/(?<![\w+])(?:\d[ -]?){12,18}\d(?![\w])/g, (m) => (luhn(m.replace(/\D/g, "")) ? "[cartao]" : m))
    .replace(/(?<![\w])\+?\d[\d\s().-]{7,}\d(?![\w])/g, "[telefone]");
}

/** V15-3: rotulo vindo de fora (UTM, nome de campanha) tratado como dado nao confiavel: so letras, numeros e _ - . espaco, ate 40 caracteres. */
export function untrustedLabel(v: unknown): { text: string; tainted: boolean } {
  const raw = String(v ?? "");
  const clean = raw.normalize("NFKC").replace(/[^\p{L}\p{N} _.-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40);
  const tainted = clean !== raw.trim();
  return { text: tainted ? "origem_sanitizada" : clean, tainted }; // texto suspeito nao chega ao modelo (so o aviso de que existia)
}
