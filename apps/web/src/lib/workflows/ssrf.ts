/**
 * #14 (D-wf1) SSRF guard for the HTTP block. The owner sets a URL; before ANY request the guard checks it:
 *  - https only, no user:password, a host on the user's allowlist (a port other than 443 only when the entry names it);
 *  - the host is resolved with ALL its addresses; one private / loopback / link-local / CGNAT / multicast / reserved /
 *    metadata address refuses the whole URL (IPv4, IPv6, IPv4-mapped, NAT64 and 6to4 are read as the IPv4 inside);
 *  - the checked address is RETURNED so the transport connects to THAT address (no second lookup, so no DNS rebinding),
 *    with the host name as TLS name and Host header; no redirect is followed (the transport never does).
 * The range table is lib/net/ssrf.ts `isBlockedIp` (one table for the app). IPv6 is parsed into groups, not matched as
 * text, so every spelling of an address ("::ffff:7f00:1", "0:0:0:0:0:ffff:127.0.0.1") is read alike.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isBlockedIp as netBlockedIp } from "../net/ssrf";

export type SsrfWhy = "bad_url" | "not_https" | "credentials" | "not_allowed" | "private" | "no_address";
export type Resolver = (host: string) => Promise<string[]>;
export const dnsResolver: Resolver = async (host) => (await lookup(host, { all: true, verbatim: true })).map((r) => r.address);

/** True for an address the HTTP block must never reach. Not an address at all: true (refuse). One range table: lib/net/ssrf.ts. */
export function isBlockedIp(ip: string): boolean {
  return netBlockedIp(ip.replace(/%.*$/, ""), { readMapped: true }); // the IPv4 inside a mapped / translated address decides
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
  if (ips.some((a) => isBlockedIp(a))) return { ok: false, why: "private" };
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
