import ExcelJS from "exceljs";
import { createHash } from "node:crypto";
import { z } from "zod";

export const SPREADSHEET_REPORTS = ["players", "deposits", "withdrawals", "bets_ggr", "bonuses", "payment_transactions"] as const;
export type SpreadsheetReport = (typeof SPREADSHEET_REPORTS)[number];
export const SPREADSHEET_FIELDS: Record<SpreadsheetReport, string[]> = {
  players: ["player_id", "name", "phone", "email", "country", "currency", "occurred_at"],
  deposits: ["player_id", "transaction_id", "amount", "currency", "occurred_at", "status", "method", "gateway", "fee"],
  withdrawals: ["player_id", "transaction_id", "amount", "currency", "occurred_at", "status", "method", "fee"],
  bets_ggr: ["player_id", "bet_id", "stake", "payout", "currency", "occurred_at", "category", "game_id", "provider"],
  bonuses: ["player_id", "bonus_grant_id", "amount", "currency", "occurred_at", "status", "bonus_id", "bonus_type"],
  payment_transactions: ["player_id", "transaction_id", "type", "amount", "currency", "occurred_at", "status", "method", "gateway", "fee"],
};

export const spreadsheetMappingSchema = z.array(z.object({ from: z.string().min(1).max(200), to: z.string().min(1).max(40) }).strict()).max(100);
export type SpreadsheetMapping = z.infer<typeof spreadsheetMappingSchema>;

const aliases: Record<string, string[]> = {
  player_id: ["player_id", "playerid", "user_id", "userid", "member_id", "memberid", "玩家id", "玩家编号", "用户id", "会员id", "玩家账号", "账号", "id do jogador", "id do usuario", "id de jugador", "id de usuario", "jugador", "usuario", "用户编号", "会员编号"],
  name: ["name", "player_name", "username", "member_name", "姓名", "玩家姓名", "昵称", "名称", "nome", "nome do jogador", "nombre", "nombre del jugador"],
  phone: ["phone", "mobile", "telephone", "手机号", "电话", "手机号码", "telefone", "celular", "telefono", "móvil"],
  email: ["email", "e-mail", "邮箱", "电子邮件", "correo", "correo electronico"],
  amount: ["amount", "value", "金额", "金额(元)", "充值金额", "提现金额", "valor", "monto", "importe"],
  currency: ["currency", "currency_code", "币种", "货币", "moeda", "moneda"],
  occurred_at: ["occurred_at", "created_at", "date", "datetime", "time", "时间", "日期", "创建时间", "交易时间", "fecha", "fecha de creación", "data", "data e hora"],
  transaction_id: ["transaction_id", "transactionid", "order_id", "orderid", "txid", "交易id", "订单号", "交易编号", "流水号", "transacao_id", "id transaccion", "id de transacción"],
  status: ["status", "state", "状态", "交易状态", "订单状态", "situacao", "situação", "estado"],
  method: ["method", "payment_method", "pay_method", "支付方式", "付款方式", "metodo", "método", "método de pago"],
  gateway: ["gateway", "provider", "payment_provider", "支付渠道", "通道", "provedor", "pasarela"],
  fee: ["fee", "charge", "commission", "手续费", "费用", "taxa", "tarifa", "comisión"],
  bet_id: ["bet_id", "betid", "wager_id", "投注id", "注单号", "id aposta", "id de apuesta"],
  stake: ["stake", "bet_amount", "投注额", "下注金额", "valor aposta", "apuesta"],
  payout: ["payout", "win", "win_amount", "派彩金额", "奖金", "premio", "ganancia"],
  category: ["category", "game_category", "游戏类型", "分类", "categoria", "categoría"],
  game_id: ["game_id", "game", "游戏id", "游戏名称", "juego", "id del juego"],
  provider_name: ["game_provider", "provider_name", "游戏厂商", "运营商", "provedor de jogo"],
  bonus_grant_id: ["bonus_grant_id", "grant_id", "bonus_id", "赠送彩金id", "优惠编号", "id do bonus", "id de bono"],
  bonus_type: ["bonus_type", "类型", "优惠类型", "tipo de bonus", "tipo de bono"],
  country: ["country", "国家", "国籍", "pais", "país"],
};

const normalized = (value: string) => value.normalize("NFKC").toLocaleLowerCase().trim().replace(/[\s_\-./()（）:：]+/g, "");

export function suggestSpreadsheetMapping(headers: string[], report: SpreadsheetReport): SpreadsheetMapping {
  const fields = new Set(SPREADSHEET_FIELDS[report]);
  const used = new Set<string>();
  const out: SpreadsheetMapping = [];
  for (const header of headers) {
    const key = normalized(header);
    const target = Object.entries(aliases).find(([field, choices]) => fields.has(field) && !used.has(field) && choices.some((choice) => normalized(choice) === key))?.[0];
    if (target) { used.add(target); out.push({ from: header, to: target }); }
  }
  return out;
}

function csvRows(text: string): string[][] {
  const firstLine = text.slice(0, Math.min(text.length, 16_384)).split(/\r?\n/, 1)[0] ?? "";
  const delimiters = [",", ";", "\t"];
  let delimiter = ",", maxCount = -1;
  for (const candidate of delimiters) {
    let count = 0, inQuotes = false;
    for (let i = 0; i < firstLine.length; i++) {
      if (firstLine[i] === '"' && firstLine[i + 1] === '"') i++;
      else if (firstLine[i] === '"') inQuotes = !inQuotes;
      else if (firstLine[i] === candidate && !inQuotes) count++;
    }
    if (count > maxCount) { delimiter = candidate; maxCount = count; }
  }
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell.length === 0) quoted = true;
    else if (ch === delimiter) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (quoted) throw new Error("csv_unclosed_quote");
  if (cell.length || row.length) { row.push(cell); if (row.some((v) => v.trim())) rows.push(row); }
  return rows;
}

/** Reject malformed ZIP directories and spreadsheets with extreme expanded size before ExcelJS inflates them. */
export function validateXlsxArchive(buffer: Buffer): void {
  const min = Math.max(0, buffer.length - 65_557);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= min; i--) if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("xlsx_invalid_archive");
  const count = buffer.readUInt16LE(eocd + 10), dirSize = buffer.readUInt32LE(eocd + 12), dirOffset = buffer.readUInt32LE(eocd + 16);
  if (count > 2_000 || dirSize > 2_000_000 || dirOffset + dirSize > buffer.length) throw new Error("xlsx_archive_limits");
  let pos = dirOffset, total = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > buffer.length || buffer.readUInt32LE(pos) !== 0x02014b50) throw new Error("xlsx_invalid_archive");
    const compressed = buffer.readUInt32LE(pos + 20), expanded = buffer.readUInt32LE(pos + 24);
    const nameLength = buffer.readUInt16LE(pos + 28), extraLength = buffer.readUInt16LE(pos + 30), commentLength = buffer.readUInt16LE(pos + 32);
    total += expanded;
    if (expanded > 12_000_000 || total > 32_000_000) throw new Error("xlsx_archive_limits");
    pos += 46 + nameLength + extraLength + commentLength;
    if (pos > dirOffset + dirSize || compressed > buffer.length) throw new Error("xlsx_invalid_archive");
  }
}

export async function parseSpreadsheet(filename: string, buffer: Buffer): Promise<{ headers: string[]; rows: Record<string, unknown>[] }> {
  if (!buffer.length || buffer.length > 5_000_000) throw new Error("spreadsheet_file_size");
  const ext = filename.toLowerCase().split(".").pop();
  let grid: unknown[][];
  if (ext === "csv") {
    const text = buffer.toString("utf8").replace(/^\uFEFF/, "");
    const parsed = csvRows(text);
    if (parsed.length > 30_001) throw new Error("spreadsheet_row_limit");
    if (parsed.reduce((total, row) => total + row.length, 0) > 500_000) throw new Error("spreadsheet_cell_limit");
    grid = parsed;
  } else if (ext === "xlsx") {
    validateXlsxArchive(buffer);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new Error("spreadsheet_empty");
    if (sheet.rowCount > 30_001 || sheet.columnCount > 100 || sheet.rowCount * sheet.columnCount > 500_000) throw new Error("spreadsheet_row_limit");
    grid = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const values = row.values;
      const cells = Array.isArray(values) ? values.slice(1) : Object.values(values);
      grid.push(cells.map((v: unknown) => {
        if (!v || typeof v !== "object") return v;
        if (v instanceof Date) return v;
        if ("text" in v) return (v as { text: string }).text;
        if ("result" in v) return (v as { result?: unknown }).result ?? null;
        return null;
      }));
    });
  } else throw new Error("spreadsheet_unsupported_format");
  if (grid.length < 2) throw new Error("spreadsheet_empty");
  const headers = grid[0]!.map((v, i) => String(v ?? `column_${i + 1}`).trim()).slice(0, 100);
  if (headers.some((h) => !h) || new Set(headers).size !== headers.length) throw new Error("spreadsheet_headers_invalid");
  const rows = grid.slice(1).map((cells) => Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? null])));
  return { headers, rows };
}

export function mappedSpreadsheetEvents(report: SpreadsheetReport, rows: Record<string, unknown>[], mapping: SpreadsheetMapping, timezone = "UTC") {
  return rows.map((row, index) => {
    const mapped: Record<string, unknown> = {};
    for (const field of mapping) mapped[field.to] = row[field.from];
    const scalar = (name: string, fallback = "") => String(mapped[name] ?? fallback).trim();
    const external = scalar(report === "players" ? "player_id" : report === "bets_ggr" ? "bet_id" : report === "bonuses" ? "bonus_grant_id" : "transaction_id");
    const occurredValue = mapped.occurred_at;
    let occurred = occurredValue instanceof Date ? occurredValue.toISOString() : scalar("occurred_at");
    if (typeof occurredValue === "number" && Number.isFinite(occurredValue)) {
      const excelDate = new Date(Date.UTC(1899, 11, 30) + occurredValue * 86_400_000);
      occurred = timestampForWallTime(`${excelDate.toISOString().slice(0, 19)}`, timezone);
    }
    if (occurred && !/(?:Z|[+-]\d{2}:\d{2})$/i.test(occurred)) occurred = timestampForWallTime(occurred.replace(" ", "T"), timezone);
    const eventBase: Record<string, unknown> = {
      event_id: external ? `sheet:${report}:${createHash("sha256").update(external).digest("hex").slice(0, 32)}` : `sheet:${report}:${createHash("sha256").update(JSON.stringify(row) + index).digest("hex").slice(0, 32)}`,
      occurred_at: occurred,
      player_id: scalar("player_id"),
    };
    for (const field of ["name", "phone", "email", "country", "currency", "transaction_id", "amount", "method", "gateway", "fee", "bet_id", "stake", "payout", "category", "game_id", "provider", "bonus_grant_id", "bonus_id", "bonus_type"])
      if (mapped[field] !== undefined && mapped[field] !== null && mapped[field] !== "") eventBase[field] = ["amount", "fee", "stake", "payout"].includes(field) ? decimal(mapped[field]) : String(mapped[field]).trim();
    if (eventBase.currency) eventBase.currency = String(eventBase.currency).toUpperCase();
    if (report === "players") eventBase.type = "cadastro";
    else if (report === "deposits") eventBase.type = mapDepositStatus(scalar("status"));
    else if (report === "withdrawals") eventBase.type = mapWithdrawalStatus(scalar("status"));
    else if (report === "bets_ggr") {
      eventBase.type = "aposta";
      eventBase.category = mapCategory(String(mapped.category ?? ""));
    }
    else if (report === "bonuses") eventBase.type = mapBonusStatus(scalar("status"));
    else eventBase.type = mapPaymentType(scalar("type"), scalar("status"));
    return eventBase;
  });
}

function decimal(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return value.toFixed(8).replace(/\.?0+$/, "");
  return String(value).trim().replace(/,/g, ".");
}
function mapCategory(value: string): string {
  const v = normalized(value);
  if (["sports", "sport", "esporte", "apostaesportiva", "体育", "体育博彩"].includes(v)) return "esporte";
  if (["casino", "cassino", "slots", "老虎机", "赌场"].includes(v)) return "cassino";
  if (["crash", "crashgame", "爆炸游戏"].includes(v)) return "crash";
  if (["live", "livecasino", "aovivo", "ao vivo", "真人", "真人娱乐"].includes(v)) return "ao_vivo";
  return "outro";
}

const normStatus = (value: string) => normalized(value);
const mapDepositStatus = (s: string) => /fail|reject|cancel|失敗|失败|拒绝|取消|recusad/.test(normStatus(s)) ? "deposito_falhou" : /pend|process|待处理|处理中|待支付|iniciado/.test(normStatus(s)) ? "deposito_iniciado" : /paid|complete|success|approve|confirm|成功|已完成|已支付|已到账|aprovad|confirmad|concluido|pagado/.test(normStatus(s)) ? "deposito" : "unknown_status";
const mapWithdrawalStatus = (s: string) => /fail|reject|拒绝|失败|recusad/.test(normStatus(s)) ? "saque_recusado" : /cancel|取消/.test(normStatus(s)) ? "saque_cancelado" : /paid|complete|success|成功|已完成|已支付|aprovad|pagado|completado/.test(normStatus(s)) ? "saque_pago" : /pend|process|待处理|处理中|待支付|request|solicit/.test(normStatus(s)) ? "saque_solicitado" : "unknown_status";
const mapBonusStatus = (s: string) => /cancel|取消/.test(normStatus(s)) ? "bonus_cancelado" : /complete|fulfilled|cumprido|已完成|已达成/.test(normStatus(s)) ? "bonus_cumprido" : /grant|issue|conced|received|发放|已领取/.test(normStatus(s)) ? "bonus_concedido" : "unknown_status";
function mapPaymentType(type: string, status: string) {
  const t = normStatus(type);
  return /withdraw|saque|提现/.test(t) ? mapWithdrawalStatus(status) : mapDepositStatus(status);
}

function timestampForWallTime(input: string, timezone: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/.exec(input);
  if (!m) return input;
  const [year, month, day, hour, minute, second, millis] = m.slice(1).map((v) => Number(v ?? 0));
  const wanted = Date.UTC(year!, month! - 1, day!, hour!, minute!, second!, Number(String(millis ?? 0).padEnd(3, "0")));
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    const localParts = (at: number) => Object.fromEntries(fmt.formatToParts(new Date(at)).map((p) => [p.type, Number(p.value)]));
    const p = localParts(wanted);
    const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
    const instant = wanted - (asUtc - Math.floor(wanted / 1000) * 1000);
    const check = localParts(instant);
    if (check.year !== year || check.month !== month || check.day !== day || check.hour !== hour || check.minute !== minute || check.second !== second) return "";
    return new Date(instant).toISOString();
  } catch { return ""; }
}
