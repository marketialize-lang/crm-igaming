/**
 * CHEFE NO BOLSO — funcoes puras (sem banco nem rede): interpretacao de comandos, codigos curtos, limite de uso, janela de 24h do
 * WhatsApp, textos nos 3 idiomas e montagem do 日报 para o celular (sem dados pessoais de jogadores).
 */
import { randomBytes, randomInt } from "node:crypto";
import type { Locale } from "@crm/shared";

export const POCKET_CHANNELS = ["telegram", "whatsapp"] as const;
export type PocketChannel = (typeof POCKET_CHANNELS)[number];
export const POCKET_LOCALES: Locale[] = ["pt-BR", "en", "zh-CN", "es"];

/** Categorias de alerta que o usuario liga/desliga; cada uma agrupa tipos de money_alerts (ou eventos de auditoria). */
export const ALERT_CATEGORIES = ["autopausa", "liquidez", "baleia", "queda_depositos", "pagamentos", "saques", "vip"] as const;
export type AlertCategory = (typeof ALERT_CATEGORIES)[number];
export const DEFAULT_ALERTS: AlertCategory[] = ["autopausa", "liquidez", "baleia", "queda_depositos", "vip"];
export const ALERT_KIND_CATEGORY: Record<string, AlertCategory> = {
  auto_pausa: "autopausa", liquidez_saque: "liquidez", baleia_esfriando: "baleia", baleia_precoce: "baleia",
  gateway_caiu: "pagamentos", queda_aprovacao: "pagamentos", saque_vip: "saques", saque_sla: "saques",
};
export const CONFIRM_TTL_MS = 15 * 60_000;
export const LINK_CODE_TTL_MS = 10 * 60_000;
export const WA_WINDOW_MS = 24 * 3_600_000;

// ---------------------------------------------------------------- codigos
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // sem 0/O/1/I/L
export const confirmCode = (len = 5): string => Array.from({ length: len }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
export const linkCode = (): string => String(randomInt(0, 1_000_000)).padStart(6, "0");
export const hookId = (): string => randomBytes(24).toString("base64url");

// ---------------------------------------------------------------- limite de uso (janela deslizante, em memoria por processo)
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  /** Registra uma tentativa; false = estourou o limite (a tentativa NAO conta). */
  allow(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
    const arr = (this.hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (arr.length >= limit) { this.hits.set(key, arr); return false; }
    arr.push(now);
    this.hits.set(key, arr);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.some((t) => now - t < windowMs)) this.hits.delete(k);
    return true;
  }
  reset(): void { this.hits.clear(); }
}

/** WhatsApp: texto livre so ate 24h depois da ultima mensagem do usuario; fora disso, so template de utilidade aprovado. */
export const withinWaWindow = (lastInbound: Date | null | undefined, now = Date.now()): boolean => !!lastInbound && now - lastInbound.getTime() < WA_WINDOW_MS;

// ---------------------------------------------------------------- comandos
export type Command =
  | { cmd: "hoje" | "ontem" | "alertas" | "fila" | "saque" | "ajuda" | "voz" }
  | { cmd: "aprovar" | "recusar"; code: string }
  | { cmd: "link"; code: string }
  | { cmd: "ask"; text: string };

const ALIASES: Record<string, "hoje" | "ontem" | "alertas" | "fila" | "saque" | "ajuda"> = {
  hoje: "hoje", today: "hoje", hoy: "hoje", "今天": "hoje", "今日": "hoje",
  ontem: "ontem", yesterday: "ontem", ayer: "ontem", "昨天": "ontem", "昨日": "ontem",
  alertas: "alertas", alerts: "alertas", "警报": "alertas", "告警": "alertas",
  fila: "fila", queue: "fila", cola: "fila", "队列": "fila", "待办": "fila",
  saque: "saque", saques: "saque", retiro: "saque", retiros: "saque", withdrawal: "saque", withdrawals: "saque", withdraw: "saque", "提款": "saque", "提现": "saque",
  ajuda: "ajuda", ayuda: "ajuda", help: "ajuda", start: "ajuda", menu: "ajuda", "帮助": "ajuda",
};
const APPROVE = new Set(["aprovar", "aprobar", "approve", "批准", "确认"]);
const REJECT = new Set(["recusar", "rechazar", "reject", "refuse", "拒绝"]);

export function parseCommand(raw: string): Command {
  const text = String(raw ?? "").trim().replace(/\s+/g, " ").slice(0, 1000);
  const t = text.replace(/^\/+/, "").replace(/@\w+/, ""); // "/hoje@MeuBot"
  const [w0 = "", ...rest] = t.split(" ");
  const w = w0.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (/^\d{6}$/.test(t)) return { cmd: "link", code: t };
  if (w === "start" && /^\d{6}$/.test(rest[0] ?? "")) return { cmd: "link", code: rest[0]! };
  if (APPROVE.has(w) || REJECT.has(w)) return { cmd: APPROVE.has(w) ? "aprovar" : "recusar", code: (rest[0] ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) };
  if (rest.length === 0 && ALIASES[w]) return { cmd: ALIASES[w]! };
  if (rest.length === 0 && (w === "voz" || w === "voice" || w === "语音")) return { cmd: "voz" };
  return { cmd: "ask", text };
}

/** Quais comandos exigem qual permissao (as mesmas das telas equivalentes do painel). */
export const COMMAND_PERMISSION = { hoje: "dashboard.read", ontem: "dashboard.read", alertas: "profit.read", fila: "profit.read", saque: "profit.read", aprovar: "profit.manage", recusar: "profit.manage", ask: "dashboard.read" } as const;

// ---------------------------------------------------------------- textos
type Dict = Record<string, string>;
export const MSG: Record<Locale, Dict> = {
  "pt-BR": {
    help: "Chefe no bolso. Comandos: hoje, ontem, alertas, fila, saque. Para agir: aprovar CODIGO / recusar CODIGO (o codigo vem na fila). Ou pergunte em texto livre (precisa da IA configurada).",
    linked: "Conta vinculada. Voce vai receber o relatorio diario e os alertas aqui. Envie ajuda para ver os comandos.",
    badLink: "Codigo invalido ou expirado. Gere outro no painel (Configuracoes > Chefe no bolso).",
    limited: "Muitas mensagens em pouco tempo. Aguarde um minuto.",
    denied: "Voce nao tem permissao para isso.",
    noCode: "Informe o codigo: aprovar CODIGO.",
    badCode: "Codigo invalido, expirado ou ja usado. Peca a fila de novo.",
    approved: "Feito. Acao executada",
    rejected: "Ok, acao recusada (codigo descartado)",
    openPanel: "Esta acao nao executa sozinha. Abra no painel",
    stale: "A situacao mudou e a acao saiu da fila. Nada foi executado.",
    queueTitle: "Melhores acoes da fila de dinheiro",
    queueEmpty: "Nenhuma acao na fila agora.",
    queueHow: "Para executar: aprovar CODIGO. Para descartar: recusar CODIGO (vale 15 min, uso unico).",
    expected: "ganho esperado", panelOnly: "so no painel",
    alertsTitle: "Alertas recentes", alertsNone: "Nenhum alerta nas ultimas 24h.",
    withdrawTitle: "Saques e liquidez", withdrawNone: "Nenhum canal de saque com risco agora.", hoursLeft: "horas ate o piso", topup: "recarga sugerida",
    todayTitle: "Hoje (parcial)", noAi: "A IA nao esta configurada. Use: hoje, ontem, alertas, fila, saque.",
    aiOff: "Nao consegui responder agora.", voiceOn: "Resposta em audio ligada.", voiceOff: "Resposta em audio desligada.", voiceNA: "Voz nao configurada pelo dono.",
    alertAutopausa: "Auto-pausa", alertLiquidez: "Liquidez de saque", alertBaleia: "Baleia", alertQueda: "Queda de depositos", alertPagamentos: "Pagamentos", alertSaques: "Saques", alertVip: "Atendimento VIP vencendo",
    dropText: "Depositos das ultimas 6h estao", below: "abaixo da media", openAlert: "Abra o painel para ver.", reportOpen: "Relatorio diario disponivel.",
    tplFallback: "Seu relatorio esta pronto. Responda qualquer mensagem para recebe-lo.",
    whales: "baleias esfriando/precoces", total: "Total esperado",
  },
  en: {
    help: "Pocket boss. Commands: today, yesterday, alerts, queue, withdrawals. To act: approve CODE / reject CODE (the code comes with the queue). Or ask in free text (needs AI configured).",
    linked: "Account linked. You will receive the daily report and alerts here. Send help to see the commands.",
    badLink: "Invalid or expired code. Generate another in the panel (Settings > Pocket boss).",
    limited: "Too many messages in a short time. Wait a minute.",
    denied: "You do not have permission for that.",
    noCode: "Give the code: approve CODE.",
    badCode: "Invalid, expired or already used code. Ask for the queue again.",
    approved: "Done. Action executed",
    rejected: "Ok, action rejected (code discarded)",
    openPanel: "This action does not run on its own. Open in the panel",
    stale: "The situation changed and the action left the queue. Nothing was executed.",
    queueTitle: "Best money-queue actions",
    queueEmpty: "No actions in the queue right now.",
    queueHow: "To run: approve CODE. To discard: reject CODE (valid 15 min, single use).",
    expected: "expected gain", panelOnly: "panel only",
    alertsTitle: "Recent alerts", alertsNone: "No alerts in the last 24h.",
    withdrawTitle: "Withdrawals and liquidity", withdrawNone: "No withdrawal channel at risk right now.", hoursLeft: "hours to floor", topup: "suggested top-up",
    todayTitle: "Today (so far)", noAi: "AI is not configured. Use: today, yesterday, alerts, queue, withdrawals.",
    aiOff: "I could not answer right now.", voiceOn: "Audio replies on.", voiceOff: "Audio replies off.", voiceNA: "Voice is not configured by the owner.",
    alertAutopausa: "Auto-pause", alertLiquidez: "Withdrawal liquidity", alertBaleia: "Whale", alertQueda: "Deposit drop", alertPagamentos: "Payments", alertSaques: "Withdrawals", alertVip: "VIP service deadline approaching",
    dropText: "Deposits in the last 6h are", below: "below the average", openAlert: "Open the panel to see.", reportOpen: "Daily report available.",
    tplFallback: "Your report is ready. Reply with any message to receive it.",
    whales: "whales cooling/early", total: "Total expected",
  },
  "zh-CN": {
    help: "口袋老板。指令：今天、昨天、警报、队列、提款。执行操作：批准 代码 / 拒绝 代码（代码随队列发送）。也可直接提问（需配置 AI）。",
    linked: "账号已绑定。日报和警报将发送到这里。发送“帮助”查看指令。",
    badLink: "代码无效或已过期。请在后台重新生成（设置 > 口袋老板）。",
    limited: "消息过多，请稍等一分钟。",
    denied: "你没有此权限。",
    noCode: "请提供代码：批准 代码。",
    badCode: "代码无效、已过期或已使用。请重新获取队列。",
    approved: "完成，已执行",
    rejected: "好的，已拒绝（代码作废）",
    openPanel: "此操作不能自动执行，请在后台打开",
    stale: "情况已变化，该操作已不在队列中，未执行任何操作。",
    queueTitle: "资金队列最佳操作",
    queueEmpty: "队列中暂无操作。",
    queueHow: "执行：批准 代码。放弃：拒绝 代码（15 分钟内有效，仅限一次）。",
    expected: "预期收益", panelOnly: "仅限后台",
    alertsTitle: "最近警报", alertsNone: "过去 24 小时没有警报。",
    withdrawTitle: "提款与流动性", withdrawNone: "目前没有风险的提款通道。", hoursLeft: "小时后触底", topup: "建议充值",
    todayTitle: "今日（截至目前）", noAi: "未配置 AI。可用：今天、昨天、警报、队列、提款。",
    aiOff: "暂时无法回答。", voiceOn: "语音回复已开启。", voiceOff: "语音回复已关闭。", voiceNA: "老板尚未配置语音。",
    alertAutopausa: "自动暂停", alertLiquidez: "提款流动性", alertBaleia: "大户", alertQueda: "充值下滑", alertPagamentos: "支付", alertSaques: "提款", alertVip: "VIP 客服时限即将到期",
    dropText: "最近 6 小时充值", below: "低于平均", openAlert: "请打开后台查看。", reportOpen: "日报已生成。",
    tplFallback: "你的日报已就绪。回复任意消息即可接收。",
    whales: "大户降温/潜力", total: "预期合计",
  },
  es: {
    help: "Jefe en el bolsillo. Comandos: hoy, ayer, alertas, cola, retiros. Para actuar: aprobar CODIGO / rechazar CODIGO (el código viene en la cola). O pregunte en texto libre (requiere IA configurada).",
    linked: "Cuenta vinculada. Recibirá aquí el informe diario y las alertas. Envíe ayuda para ver los comandos.",
    badLink: "Código inválido o vencido. Genere otro en el panel (Configuración > Jefe en el bolsillo).",
    limited: "Demasiados mensajes en poco tiempo. Espere un minuto.",
    denied: "No tiene permiso para eso.",
    noCode: "Indique el código: aprobar CODIGO.",
    badCode: "Código inválido, vencido o ya usado. Pida la cola de nuevo.",
    approved: "Listo. Acción ejecutada",
    rejected: "Ok, acción rechazada (código descartado)",
    openPanel: "Esta acción no se ejecuta sola. Ábrala en el panel",
    stale: "La situación cambió y la acción salió de la cola. No se ejecutó nada.",
    queueTitle: "Mejores acciones de la cola de dinero",
    queueEmpty: "Ninguna acción en la cola ahora.",
    queueHow: "Para ejecutar: aprobar CODIGO. Para descartar: rechazar CODIGO (vale 15 min, uso único).",
    expected: "ganancia esperada", panelOnly: "solo en el panel",
    alertsTitle: "Alertas recientes", alertsNone: "Ninguna alerta en las últimas 24 h.",
    withdrawTitle: "Retiros y liquidez", withdrawNone: "Ningún canal de retiro en riesgo ahora.", hoursLeft: "horas hasta el piso", topup: "recarga sugerida",
    todayTitle: "Hoy (parcial)", noAi: "La IA no está configurada. Use: hoy, ayer, alertas, cola, retiros.",
    aiOff: "No pude responder ahora.", voiceOn: "Respuesta en audio activada.", voiceOff: "Respuesta en audio desactivada.", voiceNA: "Voz no configurada por el dueño.",
    alertAutopausa: "Autopausa", alertLiquidez: "Liquidez de retiros", alertBaleia: "Ballena", alertQueda: "Caída de depósitos", alertPagamentos: "Pagos", alertSaques: "Retiros", alertVip: "Plazo de atención VIP próximo",
    dropText: "Los depósitos de las últimas 6 h están", below: "por debajo del promedio", openAlert: "Abra el panel para ver.", reportOpen: "Informe diario disponible.",
    tplFallback: "Su informe está listo. Responda cualquier mensaje para recibirlo.",
    whales: "ballenas enfriándose/tempranas", total: "Total esperado",
  },
};
export const tr = (l: Locale, k: string): string => (MSG[l] ?? MSG["pt-BR"])[k] ?? MSG["pt-BR"][k] ?? k;

const KIND_LABEL: Record<Locale, Record<string, string>> = {
  "pt-BR": { parar_bonus_desperdicado: "Parar bonus desperdicado", pausar_automacao_prejuizo: "Pausar automacao com prejuizo", levar_automacao_provada: "Levar automacao provada", reativar_segmento: "Reativar segmento", recarregar_canal: "Recarregar canal de saque", priorizar_jogos_sem_royalty: "Priorizar jogos sem royalty", contatar_baleia: "Contatar baleias" },
  en: { parar_bonus_desperdicado: "Stop wasted bonus", pausar_automacao_prejuizo: "Pause losing automation", levar_automacao_provada: "Bring proven automation", reativar_segmento: "Reactivate segment", recarregar_canal: "Top up withdrawal channel", priorizar_jogos_sem_royalty: "Prioritize no-royalty games", contatar_baleia: "Contact whales" },
  "zh-CN": { parar_bonus_desperdicado: "停止浪费的优惠", pausar_automacao_prejuizo: "暂停亏损的自动化", levar_automacao_provada: "复制已验证的自动化", reativar_segmento: "唤醒人群", recarregar_canal: "给提款通道充值", priorizar_jogos_sem_royalty: "优先无版税游戏", contatar_baleia: "联系大户" },
  es: { parar_bonus_desperdicado: "Detener bono desperdiciado", pausar_automacao_prejuizo: "Pausar automatización con pérdida", levar_automacao_provada: "Llevar automatización probada", reativar_segmento: "Reactivar segmento", recarregar_canal: "Recargar canal de retiros", priorizar_jogos_sem_royalty: "Priorizar juegos sin regalías", contatar_baleia: "Contactar ballenas" },
};
export const kindLabel = (l: Locale, kind: string): string => KIND_LABEL[l]?.[kind] ?? KIND_LABEL["pt-BR"][kind] ?? kind;

const nf = (x: number | string | null | undefined) => Number(x ?? 0).toFixed(2);

// ---------------------------------------------------------------- 日报 no celular
interface Kpi { value: string | number | null; vsYesterdayPct: number | null; vsLastWeekPct: number | null }
export interface ReportContent {
  date: string; currency: string; scopeLabel?: string | null;
  kpis: Record<"deposits" | "ftd" | "secondDeposits" | "withdrawals" | "ngr" | "registrations", Kpi>;
  revenueAtRiskBase: string; alerts: Record<string, number>; movements: { kind: string }[];
}
export interface AgentReport {
  paused: boolean;
  pendingApprovals: number;
  agents: { enabled: boolean; dayTokens: number }[];
}
const LABELS: Record<Locale, Record<string, string>> = {
  "pt-BR": { title: "Relatorio diario", deposits: "Depositos", ftd: "1o deposito", second: "2o deposito", withdrawals: "Saques pagos", ngr: "NGR", registrations: "Cadastros", risk: "Receita em risco", alerts: "Alertas", none: "nenhum", vs: "vs ontem", agents: "Agentes IA", paused: "pausados", running: "ativos", idle: "sem agente ativo", pending: "aprovacoes pendentes", tokens: "tokens hoje" },
  en: { title: "Daily report", deposits: "Deposits", ftd: "First deposit", second: "2nd deposit", withdrawals: "Withdrawals paid", ngr: "NGR", registrations: "Sign-ups", risk: "Revenue at risk", alerts: "Alerts", none: "none", vs: "vs yesterday", agents: "AI agents", paused: "paused", running: "active", idle: "none active", pending: "pending approvals", tokens: "tokens today" },
  "zh-CN": { title: "日报", deposits: "充值", ftd: "首充", second: "二充", withdrawals: "已付提款", ngr: "净游戏收入", registrations: "注册", risk: "风险收入", alerts: "警报", none: "无", vs: "较昨日", agents: "AI 智能体", paused: "已暂停", running: "运行中", idle: "无活动智能体", pending: "待批准", tokens: "今日 Tokens" },
  es: { title: "Informe diario", deposits: "Depósitos", ftd: "1.er depósito", second: "2.º depósito", withdrawals: "Retiros pagados", ngr: "NGR", registrations: "Registros", risk: "Ingresos en riesgo", alerts: "Alertas", none: "ninguno", vs: "vs ayer", agents: "Agentes de IA", paused: "pausados", running: "activos", idle: "sin agentes activos", pending: "aprobaciones pendientes", tokens: "tokens hoy" },
};
const pctTxt = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${v}%`);

/** Texto curto do 日报para o celular: so numeros agregados e contagens (nunca ID, nome, telefone ou e-mail de jogador). */
export function pocketReportText(c: ReportContent, locale: Locale, topActions: string[] = [], agentReport?: AgentReport): string {
  const L = LABELS[locale] ?? LABELS["pt-BR"]!;
  const k = (label: string, x: Kpi, money: boolean) => `${label}: ${x.value === null ? "—" : money ? `${nf(x.value)} ${c.currency}` : x.value} (${L.vs} ${pctTxt(x.vsYesterdayPct)})`;
  const whales = c.movements.filter((m) => m.kind === "baleia_esfriando" || m.kind === "baleia_precoce").length;
  const alerts = Object.entries(c.alerts).map(([a, n]) => `${a} x${n}`).join(", ") || L.none;
  const activeAgents = agentReport?.agents.filter((a) => a.enabled).length ?? 0;
  const agents = agentReport ? `${L.agents}: ${agentReport.paused ? L.paused : activeAgents ? L.running : L.idle} · ${activeAgents}/${agentReport.agents.length} · ${agentReport.agents.reduce((sum, a) => sum + a.dayTokens, 0).toLocaleString(locale)} ${L.tokens} · ${agentReport.pendingApprovals} ${L.pending}` : null;
  return [
    `${L.title} — ${c.date}${c.scopeLabel ? ` — ${c.scopeLabel}` : ""}`,
    k(L.deposits!, c.kpis.deposits, true), k(L.ftd!, c.kpis.ftd, false), k(L.second!, c.kpis.secondDeposits, false),
    k(L.withdrawals!, c.kpis.withdrawals, true), k(L.ngr!, c.kpis.ngr, true), k(L.registrations!, c.kpis.registrations, false),
    `${L.risk}: ${nf(c.revenueAtRiskBase)} ${c.currency}`,
    ...(whales ? [`${tr(locale, "whales")}: ${whales}`] : []),
    ...(agents ? [agents] : []),
    `${L.alerts}: ${alerts}`,
    ...(topActions.length ? ["", `${tr(locale, "queueTitle")}:`, ...topActions] : []),
  ].join("\n");
}

export function actionLine(l: Locale, a: { kind: string; brandName: string | null; value: { low: number; mid: number; high: number } }, currency: string, code: string | null): string {
  const where = a.brandName ? ` (${a.brandName})` : "";
  const tail = code ? ` — ${code}` : ` — ${tr(l, "panelOnly")}`;
  return `${kindLabel(l, a.kind)}${where}: ${tr(l, "expected")} ${nf(a.value.mid)} ${currency} [${nf(a.value.low)}–${nf(a.value.high)}]${tail}`;
}

export function splitText(t: string, max = 3800): string[] {
  if (t.length <= max) return [t];
  const out: string[] = [];
  let cur = "";
  for (const line of t.split("\n")) {
    if ((cur + "\n" + line).length > max && cur) { out.push(cur); cur = line; } else cur = cur ? `${cur}\n${line}` : line;
  }
  if (cur) out.push(cur);
  return out;
}

/** Comparacao em tempo constante para segredos de webhook. */
export { timingSafeEqual } from "node:crypto";
