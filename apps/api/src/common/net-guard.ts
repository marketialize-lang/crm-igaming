import { isIP } from "node:net";
import { lookup } from "node:dns/promises";

/** Bloqueio de rede interna (SSRF): RFC 6890 + metadados de nuvem + IPv4-mapeado/NAT64. */
const V4_BLOCKS: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
  ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
  ["168.63.129.16", 32], ["100.100.100.200", 32],
];
const v4num = (ip: string): number => ip.split(".").reduce((a, o) => a * 256 + Number(o), 0);
const inV4 = (n: number, base: string, bits: number) => { const sz = 2 ** (32 - bits); const b = v4num(base); return n >= b && n < b + sz; };

function v6bytes(ip: string): number[] | null {
  let s = ip.toLowerCase().split("%")[0]!;
  let tail: number[] = [];
  const m = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m) { const o = m[1]!.split(".").map(Number); tail = o; s = s.slice(0, -m[1]!.length) + "0:0"; }
  const parts = s.split("::");
  if (parts.length > 2) return null;
  const head = parts[0] ? parts[0].split(":") : [];
  const rest = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
  const fill = 8 - head.length - rest.length;
  if (parts.length === 1 ? head.length !== 8 : fill < 0) return null;
  const groups = [...head, ...Array(parts.length === 2 ? fill : 0).fill("0"), ...rest].map((g) => parseInt(g, 16));
  if (groups.length !== 8 || groups.some((g) => !Number.isFinite(g))) return null;
  const out = groups.flatMap((g) => [g >> 8, g & 255]);
  if (tail.length) out.splice(12, 4, ...tail);
  return out;
}

export function isBlockedIp(ip: string): boolean {
  const k = isIP(ip);
  if (k === 4) { const n = v4num(ip); return V4_BLOCKS.some(([b, bits]) => inV4(n, b, bits)); }
  if (k !== 6) return true;
  const b = v6bytes(ip);
  if (!b) return true;
  const first96Zero = b.slice(0, 12).every((x) => x === 0);
  if (first96Zero) return true; // ::, ::1, IPv4-compativel
  const mapped = b.slice(0, 10).every((x) => x === 0) && b[10] === 255 && b[11] === 255;
  const nat64 = b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b.slice(4, 12).every((x) => x === 0);
  if (mapped || nat64) return isBlockedIp(b.slice(12).join("."));
  if ((b[0]! & 0xfe) === 0xfc) return true; // ULA fc00::/7
  if (b[0] === 0xfe && (b[1]! & 0xc0) === 0x80) return true; // link-local fe80::/10
  if (b[0] === 0xfe && (b[1]! & 0xc0) === 0xc0) return true; // site-local
  if (b[0] === 0xff) return true; // multicast
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true; // doc
  if (b[0] === 0x20 && b[1] === 0x02) return isBlockedIp(b.slice(2, 6).join(".")); // 6to4
  return false;
}

/** Host literal ou nome: bloqueia nomes internos, IPs bloqueados e formas numericas nao canonicas (127.1, 2130706433, 0x7f...). */
export function isPrivateHost(h: string): boolean {
  const x = h.trim().toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  if (!x) return true;
  if (x === "localhost" || x.endsWith(".localhost") || x.endsWith(".internal") || x.endsWith(".local") || x.endsWith(".localdomain")) return true;
  if (isIP(x)) return isBlockedIp(x);
  if (/^[0-9a-fx.]+$/.test(x) && /^[0-9x]/.test(x) && /^(0x[0-9a-f]+|\d+)(\.(0x[0-9a-f]+|\d+))*$/.test(x)) return true;
  return false;
}

/** Resolve TODOS os enderecos e devolve um IP verificado (null = nenhum permitido). Use o IP devolvido para conectar. */
export async function resolveSafeIp(host: string, allowPrivate = false): Promise<string> {
  const x = host.replace(/^\[|\]$/g, "");
  const addrs = isIP(x) ? [x] : (await lookup(x, { all: true, verbatim: true }).catch(() => [])).map((r) => r.address);
  if (!addrs.length) throw new Error("host nao resolvido");
  if (!allowPrivate && addrs.some(isBlockedIp)) throw new Error("host resolve para endereco interno");
  return addrs[0]!;
}
