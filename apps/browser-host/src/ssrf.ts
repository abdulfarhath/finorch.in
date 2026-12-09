// D-srv: the server browser must not reach the host's own network: the metadata service, the app's database, other
// services in the VPC. Every request Chrome makes is paused (CDP Fetch domain, in every target) and refused when its
// host is, or resolves to, a private / loopback / link-local address. Only http(s), ws(s), data, blob and about are allowed.
// This is the first layer (by URL). The second is the egress proxy (egress-proxy.ts): it checks the CONNECTED address, so DNS
// rebinding and WebSocket handshakes (CONNECT through the proxy) cannot reach a private address either.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** An IPv6 address as eight 16-bit groups (handles `::` and a dotted IPv4 tail), or null when it is not one. */
export function v6Groups(ip: string): number[] | null {
  let a = ip.toLowerCase().split("%")[0]!;
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(a);
  if (dotted) {
    const [x, y, z, w] = dotted.slice(1).map(Number) as [number, number, number, number];
    if ([x, y, z, w].some((n) => n > 255)) return null;
    a = a.slice(0, dotted.index) + ((x << 8) | y).toString(16) + ":" + ((z << 8) | w).toString(16);
  }
  const halves = a.split("::");
  if (halves.length > 2) return null;
  const part = (t: string) => (t ? t.split(":") : []);
  const head = part(halves[0]!);
  const tail = halves.length === 2 ? part(halves[1]!) : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const all = [...head, ...Array<string>(fill).fill("0"), ...tail];
  const g = all.map((x) => (/^[0-9a-f]{1,4}$/.test(x) ? parseInt(x, 16) : NaN));
  return g.length === 8 && g.every((n) => !Number.isNaN(n)) ? g : null;
}

/** True for an IPv4 or IPv6 address in a range the browser must never reach. */
export function isBlockedIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return blockedV4(ip.split(".").map(Number) as [number, number, number, number]);
  if (v === 6) {
    const g = v6Groups(ip);
    if (!g) return true;
    const v4 = (hi: number, lo: number) => blockedV4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
    const high = g.slice(0, 5).every((x) => x === 0);
    if (high && g[5] === 0) return true; // ::/96 (unspecified, loopback ::1, IPv4-compatible ::a.b.c.d): nothing public lives here
    if (high && g[5] === 0xffff) return v4(g[6]!, g[7]!); // ::ffff:0:0/96 IPv4-mapped: judge the IPv4 inside
    if (g.slice(0, 4).every((x) => x === 0) && g[4] === 0xffff && g[5] === 0) return v4(g[6]!, g[7]!); // ::ffff:0:a.b.c.d SIIT: the IPv4 inside
    if (g[0] === 0x64 && g[1] === 0xff9b) return g[2] === 0 && g.slice(2, 6).every((x) => x === 0) ? v4(g[6]!, g[7]!) : true; // 64:ff9b::/96 NAT64: the IPv4 inside; 64:ff9b:1::/48 local-use: blocked
    if (g[0] === 0x2002) return true; // 2002::/16 6to4: the embedded IPv4 is the relay's choice, never trusted
    if (g[0] === 0x2001 && g[1] === 0) return true; // 2001::/32 Teredo
    if ((g[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((g[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((g[0]! & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    return false;
  }
  return true; // not an address at all: refuse
}

function blockedV4([a, b]: [number, number, number, number]): boolean {
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 || // this, 10/8, loopback, multicast + reserved
    (a === 100 && b >= 64 && b <= 127) || // 100.64/10 carrier-grade NAT
    (a === 169 && b === 254) || // link-local, the metadata service 169.254.169.254 / .170.2
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) // benchmarking
  );
}

const BAD_NAME = /(^|\.)(localhost|local|internal|localdomain|home\.arpa)$/;

export type Resolve = (host: string) => Promise<string[]>;
export const dnsResolve: Resolve = async (host) => (await lookup(host, { all: true })).map((r) => r.address);

/** True when the browser must NOT load this URL. A name that does not resolve is left to Chrome (it will fail by itself). */
export async function blockedUrl(raw: string, resolve: Resolve = dnsResolve): Promise<boolean> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return true;
  }
  if (["data:", "blob:", "about:"].includes(u.protocol)) return false;
  if (!["http:", "https:", "ws:", "wss:"].includes(u.protocol)) return true; // file:, ftp:, chrome:, ...
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (!host) return true;
  if (isIP(host)) return isBlockedIp(host);
  if (BAD_NAME.test(host)) return true;
  try {
    return (await resolve(host)).some(isBlockedIp);
  } catch {
    return false;
  }
}
