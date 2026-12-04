import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { lookup } from "node:dns/promises";
import type { LookupAddress, LookupOptions } from "node:dns";

function ipv4Number(address: string): number | null {
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return (((octets[0]! << 24) | (octets[1]! << 16) | (octets[2]! << 8) | octets[3]!) >>> 0);
}

function inV4Range(address: string, base: string, bits: number): boolean {
  const ip = ipv4Number(address), net = ipv4Number(base);
  if (ip === null || net === null) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ip & mask) === (net & mask);
}

function v6Number(address: string): bigint | null {
  let value = address.toLowerCase().split("%")[0]!;
  if (value.includes(".")) {
    const i = value.lastIndexOf(":");
    const v4 = ipv4Number(value.slice(i + 1));
    if (i < 0 || v4 === null) return null;
    value = `${value.slice(0, i)}:${((v4 >>> 16) & 0xffff).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0]!.split(":") : [];
  const right = halves[1] ? halves[1]!.split(":") : [];
  const fill = 8 - left.length - right.length;
  if ((halves.length === 1 && fill !== 0) || (halves.length === 2 && fill < 1)) return null;
  const words = [...left, ...Array(fill).fill("0"), ...right];
  if (words.length !== 8 || words.some((word) => !/^[0-9a-f]{1,4}$/.test(word))) return null;
  return words.reduce((n, word) => (n << 16n) | BigInt(`0x${word}`), 0n);
}

/** True only for public unicast addresses. IPv4-mapped IPv6 is checked as its embedded IPv4. */
export function isPublicProviderAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const blocked: [string, number][] = [
      ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
      ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
      ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
    ];
    return !blocked.some(([base, bits]) => inV4Range(address, base, bits));
  }
  if (family !== 6) return false;
  const n = v6Number(address);
  if (n === null) return false;
  // IPv4-mapped ::ffff:0:0/96: inspect the embedded v4 address, rather than trusting the v6 prefix.
  if ((n >> 32n) === 0xffffn) {
    const v4 = Number(n & 0xffffffffn);
    return isPublicProviderAddress(`${v4 >>> 24}.${(v4 >>> 16) & 255}.${(v4 >>> 8) & 255}.${v4 & 255}`);
  }
  const first = Number(n >> 112n);
  if (first < 0x2000 || first > 0x3fff) return false; // global unicast 2000::/3 only
  const second = Number((n >> 96n) & 0xffffn);
  if ((first === 0x2001 && second <= 0x01ff) || first === 0x2002 || (first === 0x3fff && second <= 0x0fff)
    || (first === 0x64ff && second === 0x009b)) return false; // reserved NAT64 translation prefix
  return true;
}

export async function resolvePublicProviderAddresses(hostname: string, resolver = lookup): Promise<LookupAddress[]> {
  const addresses = isIP(hostname) ? [{ address: hostname, family: isIP(hostname) }] : await resolver(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicProviderAddress(address))) throw new Error("pollUrl must resolve only to public unicast addresses");
  return addresses;
}

export type PinnedLookupCallback = (hostname: string, options: LookupOptions,
  callback: (error: NodeJS.ErrnoException | null, result: string | LookupAddress[], family?: number) => void) => void;

export function createPinnedLookup(address: LookupAddress): PinnedLookupCallback {
  return (_hostname, options, callback) => {
    if (options.all) callback(null, [{ address: address.address, family: address.family }]);
    else callback(null, address.address, address.family);
  };
}

/** HTTPS JSON request with DNS pinning: socket lookup returns only the previously validated IPs, while TLS SNI stays on the URL host. */
export async function requestPinnedProviderJson(value: string, headers: Record<string, string> = {}, resolver = lookup): Promise<unknown> {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("pollUrl must be public HTTPS");
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const pinned = await resolvePublicProviderAddresses(hostname, resolver);
  const index = Math.floor(Math.random() * pinned.length);
  const selected = pinned[index]!;
  const body = await new Promise<string>((resolve, reject) => {
    let size = 0;
    const req = httpsRequest({
      protocol: "https:", hostname, port: url.port || 443, path: `${url.pathname}${url.search}`, method: "GET", headers,
      servername: isIP(hostname) ? undefined : hostname,
      lookup: createPinnedLookup(selected),
      timeout: 15_000,
    }, (res) => {
      if ((res.statusCode ?? 500) < 200 || (res.statusCode ?? 500) >= 300) { res.resume(); reject(new Error("provider returned non-success status")); return; }
      const declared = Number(res.headers["content-length"] ?? 0);
      if (declared > 2_000_000) { res.destroy(new Error("provider response too large")); return; }
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 2_000_000) { res.destroy(new Error("provider response too large")); return; }
        chunks.push(chunk);
      });
      res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("provider request timed out")));
    req.on("error", reject);
    req.end();
  });
  return JSON.parse(body);
}

/** HTTPS-only text/file request for scheduled report imports: DNS-pinned, no redirects, strict response cap and timeout. */
export async function requestPinnedProviderText(value: string, maxBytes = 5_000_000, resolver = lookup): Promise<Buffer> {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || /^(localhost|.*\.localhost|.*\.local|metadata\.google\.internal)$/i.test(url.hostname)) throw new Error("public HTTPS URL required");
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const pinned = await resolvePublicProviderAddresses(hostname, resolver);
  const selected = pinned[Math.floor(Math.random() * pinned.length)]!;
  return new Promise<Buffer>((resolve, reject) => {
    let size = 0;
    const req = httpsRequest({ protocol: "https:", hostname, port: url.port || 443, path: `${url.pathname}${url.search}`, method: "GET",
      servername: isIP(hostname) ? undefined : hostname, lookup: createPinnedLookup(selected), timeout: 15_000 }, (res) => {
      const status = res.statusCode ?? 500;
      if (status < 200 || status >= 300) { res.resume(); reject(new Error("report URL returned non-success status")); return; }
      const declared = Number(res.headers["content-length"] ?? 0);
      if (declared > maxBytes) { res.destroy(new Error("report URL response too large")); return; }
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) { res.destroy(new Error("report URL response too large")); return; }
        chunks.push(chunk);
      });
      res.on("end", () => resolve(Buffer.concat(chunks)));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("report URL request timed out")));
    req.on("error", reject);
    req.end();
  });
}
