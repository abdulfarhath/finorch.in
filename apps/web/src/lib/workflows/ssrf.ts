/**
 * #14 (D-wf1) SSRF guard for the HTTP block. The owner sets a URL; before ANY request the guard checks it:
 *  - https only, no user:password, a host on the user's allowlist (a port other than 443 only when the entry names it);
 *  - the host is resolved with ALL its addresses; one private / loopback / link-local / CGNAT / multicast / reserved /
 *    metadata address refuses the whole URL (IPv4, IPv6, IPv4-mapped, NAT64 and 6to4 are read as the IPv4 inside);
 *  - the checked address is RETURNED so the transport connects to THAT address (no second lookup, so no DNS rebinding),
 *    with the host name as TLS name and Host header; no redirect is followed (the transport never does).
 * The range table follows apps/browser-host/src/ssrf.ts (same repo; not imported across apps). IPv6 is parsed into
 * groups, not matched as text, so every spelling of an address ("::ffff:7f00:1", "0:0:0:0:0:ffff:127.0.0.1") is read alike.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export type SsrfWhy = "bad_url" | "not_https" | "credentials" | "not_allowed" | "private" | "no_address";
export type Resolver = (host: string) => Promise<string[]>;
export const dnsResolver: Resolver = async (host) => (await lookup(host, { all: true, verbatim: true })).map((r) => r.address);

type V4 = [number, number, number, number];

function blockedV4([a, b, c]: V4): boolean {
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 || // this network, 10/8, loopback, multicast + reserved (224/3)
    (a === 100 && b >= 64 && b <= 127) || // 100.64/10 carrier-grade NAT
    (a === 169 && b === 254) || // link-local, incl. the metadata service 169.254.169.254
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) || // 192.0.0/24 IETF, 192.0.2/24 documentation
    (a === 192 && b === 88 && c === 99) || // 6to4 relay
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) // documentation
  );
}

/** "a:b::c" or "::ffff:1.2.3.4" -> eight 16-bit groups, or null when it is not an IPv6 address. */
function groupsV6(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  const tail = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (tail) {
    const o = tail.slice(1).map(Number);
    if (o.some((n) => n > 255)) return null;
    s = s.slice(0, tail.index) + (((o[0]! << 8) | o[1]!).toString(16)) + ":" + (((o[2]! << 8) | o[3]!).toString(16));
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const part = (t: string) => (t === "" ? [] : t.split(":"));
  const head = part(halves[0]!);
  const rest = halves.length === 2 ? part(halves[1]!) : [];
  const fill = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 1) return null;
  const all = halves.length === 1 ? head : [...head, ...Array<string>(fill).fill("0"), ...rest];
  const g = all.map((x) => (/^[0-9a-f]{1,4}$/.test(x) ? parseInt(x, 16) : NaN));
  return g.length === 8 && g.every((n) => Number.isInteger(n)) ? g : null;
}

const v4In = (hi: number, lo: number): V4 => [hi >> 8, hi & 255, lo >> 8, lo & 255];

/** True for an address the HTTP block must never reach. Not an address at all: true (refuse). */
export function isBlockedIp(ip: string): boolean {
  const kind = isIP(ip.replace(/%.*$/, ""));
  if (kind === 4) return blockedV4(ip.split(".").map(Number) as V4);
  if (kind !== 6) return true;
  const g = groupsV6(ip);
  if (!g) return true;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [number, number, number, number, number, number, number, number];
  if (g.every((n) => n === 0) || (g.slice(0, 7).every((n) => n === 0) && g7 === 1)) return true; // :: and ::1
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) return blockedV4(v4In(g6, g7)); // ::ffff:a.b.c.d and ::a.b.c.d
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) return blockedV4(v4In(g6, g7)); // ::ffff:0:a.b.c.d IPv4-translated (SIIT, ::ffff:0:0:0/96)
  if (g0 === 0x64 && g1 === 0xff9b) return g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 ? blockedV4(v4In(g6, g7)) : true; // 64:ff9b::/96 NAT64 reads the IPv4 inside; 64:ff9b:1::/48 (local use) and the rest are refused
  if (g0 === 0x2002) return blockedV4(v4In(g1, g2)); // 2002::/16 6to4 (the IPv4 is in groups 1-2)
  if (g0 === 0x2001 && g1 === 0) return true; // 2001::/32 Teredo
  if (g0 === 0x2001 && g1 === 0xdb8) return true; // documentation
  if (g0 === 0x100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // 100::/64 discard
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local (AWS metadata fd00:ec2::254 too)
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

const BAD_NAME = /(^|\.)(localhost|local|internal|localdomain|home\.arpa)$/;

export type SsrfCheck = { ok: true; url: URL; ip: string } | { ok: false; why: SsrfWhy };

/**
 * Checks a URL for a request. `allowedHosts` = the user's allowlist entries ("hooks.example.com", or
 * "hooks.example.com:8443" to allow that port). Returns the address to connect to.
 */
export async function checkUrl(raw: string, o: { allowedHosts: readonly string[]; resolve?: Resolver }): Promise<SsrfCheck> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, why: "bad_url" };
  }
  if (url.protocol !== "https:") return { ok: false, why: "not_https" };
  if (url.username || url.password) return { ok: false, why: "credentials" };
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (!host) return { ok: false, why: "bad_url" };
  // url.host keeps the port only when it is not the scheme's own (443): "h:8443" must be named by the entry.
  const entry = (url.port ? `${host}:${url.port}` : host).toLowerCase();
  if (!o.allowedHosts.some((h) => h.trim().toLowerCase() === entry)) return { ok: false, why: "not_allowed" };
  if (isIP(host)) return isBlockedIp(host) ? { ok: false, why: "private" } : { ok: true, url, ip: host };
  if (BAD_NAME.test(host)) return { ok: false, why: "private" };
  let ips: string[];
  try {
    ips = await (o.resolve ?? dnsResolver)(host);
  } catch {
    return { ok: false, why: "no_address" };
  }
  if (!ips.length) return { ok: false, why: "no_address" };
  if (ips.some(isBlockedIp)) return { ok: false, why: "private" };
  return { ok: true, url, ip: ips[0]! };
}

/** A plain line for the run page (no URL, no address). */
export const SSRF_NOTES: Record<SsrfWhy, string> = {
  bad_url: "The web address is not valid.",
  not_https: "Only https addresses are allowed.",
  credentials: "A web address with a user name or password is not allowed.",
  not_allowed: "This website is not on your allowed list. Add it in Settings first.",
  private: "This address points inside a private network, so it was refused.",
  no_address: "The website could not be found.",
};
