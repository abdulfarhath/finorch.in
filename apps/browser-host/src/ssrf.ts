// D-srv: the server browser must not reach the host's own network: the metadata service, the app's database, other
// services in the VPC. Every request Chrome makes is paused (CDP Fetch domain, in every target) and refused when its
// host is, or resolves to, a private / loopback / link-local address. Only http(s), ws(s), data, blob and about are allowed.
// shortcut: the check resolves the name itself, so a DNS answer that changes between the check and Chrome's own lookup (rebinding), and WebSocket handshakes (the Fetch domain does not see them), are NOT covered here — upgrade: a filtering egress proxy (Chrome --proxy-server) that checks the connected IP, plus a network firewall rule on the task
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** True for an IPv4 or IPv6 address in a range the browser must never reach. */
export function isBlockedIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return blockedV4(ip.split(".").map(Number) as [number, number, number, number]);
  if (v === 6) {
    const a = ip.toLowerCase();
    const mapped = /^(?:0{0,4}:){0,5}(?:0{0,4}:)?ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a) ?? /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
    if (mapped) return isBlockedIp(mapped[1]!);
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(a); // ::ffff:7f00:1
    if (hex) {
      const hi = parseInt(hex[1]!, 16);
      const lo = parseInt(hex[2]!, 16);
      return blockedV4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
    }
    if (a === "::" || a === "::1") return true;
    const first = parseInt(a.split(":")[0] || "0", 16);
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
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
