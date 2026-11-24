/**
 * Guardas de jogo responsavel para texto escrito pela IA (pt / en / zh). Vale SEMPRE, em qualquer nivel de autonomia.
 * Regras: sem urgencia falsa, sem prometer ganho, sem mirar perdas do jogador, sem pressionar quem pode estar em risco.
 * Lista conservadora: na duvida, bloqueia (o atendente pode reescrever).
 */
export type RgViolation = "urgencia_falsa" | "promessa_de_ganho" | "mira_perdas" | "pressao_ou_vicio";

const RULES: { code: RgViolation; re: RegExp }[] = [
  {
    code: "urgencia_falsa",
    re: new RegExp(
      [
        "ultim[ao]s? (horas?|chance|vagas?|minutos?)", "so hoje", "somente hoje", "apenas hoje", "corra", "acaba (hoje|em)", "termina (hoje|em)", "nao perca", "expira (hoje|em)", "agora ou nunca", "oferta rel[aâ]mpago", "ultima oportunidade",
        "last chance", "hurry", "today only", "ends (today|tonight|soon|in)", "expires (today|tonight|soon|in)", "don'?t miss out", "now or never", "act now", "limited time", "running out",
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
        "继续下注", "再玩一把", "别停", "立即充值",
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

/** Remove telefone e e-mail de um texto antes de envia-lo ao provedor de IA. */
export function redactPii(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/(?<![\w])\+?\d[\d\s().-]{7,}\d(?![\w])/g, "[telefone]");
}
