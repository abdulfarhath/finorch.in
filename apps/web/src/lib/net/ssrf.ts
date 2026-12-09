/**
 * Outbound HTTP guard for the web app (webhooks now, HTTP blocks later). Why: a user (or a key holder) gives us a URL
 * and our server calls it. It must never reach our own network: the cloud metadata service, the database, other services.
 *
 * Three layers: (1) isBlockedIp = which addresses are never allowed; (2) checkOutboundUrl = look at the URL and at every
 * address its name resolves to; (3) pinnedLookup = the check again at connect time, so a DNS answer that changes between
 * the check and the connection (rebinding) still cannot reach a private address. safePost uses all three and follows
 * no redirects (a redirect could point inside). Our own code; the same idea as apps/browser-host/src/ssrf.ts.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import https from "node:https";

export type Resolve = (host: string) => Promise<string[]>;
export const dnsResolve: Resolve = async (host) => (await dnsLookup(host, { all: true })).map((r) => r.address);

type V4 = [number, number, number, number];

function blockedV4([a, b, c, d]: V4): boolean {
  return (
    a === 0 || a === 10 || a === 127 || a >= 240 || a >= 224 || // this-net, 10/8, loopback, multicast, reserved, broadcast
    (a === 100 && b >= 64 && b <= 127) || // 100.64/10 carrier-grade NAT
    (a === 169 && b === 254) || // link-local incl. the metadata service
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) || // 192.0.0.0/24
    (a === 192 && b === 88 && c === 99) || // 192.88.99.0/24 6to4 relay anycast (deprecated)
    (a === 192 && b === 0 && c === 2) || // TEST-NET-1
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3
    (a === 255 && b === 255 && c === 255 && d === 255)
  );
}

/** The eight 16-bit groups of an IPv6 address, or null. */
function groupsV6(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (dotted) {
    const n = dotted.slice(1).map(Number);
    if (n.some((x) => x > 255)) return null;
    s = s.slice(0, dotted.index) + ((n[0]! << 8) | n[1]!).toString(16) + ":" + ((n[2]! << 8) | n[3]!).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? fill : 0).fill("0"), ...tail];
  const out = all.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return out.length === 8 && out.every((g) => !Number.isNaN(g)) ? out : null;
}

/** Strict IPv4: exactly 4 plain decimal octets 0-255 (no hex, octal, dword or short forms), else null. */
export function parseV4(s: string): V4 | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const n = m.slice(1).map(Number);
  if (n.some((x) => x > 255)) return null;
  // a leading zero is octal to some parsers (017 = 15): not a plain decimal form
  if (m.slice(1).some((x) => x.length > 1 && x.startsWith("0"))) return null;
  return n as V4;
}

const v4Of = (hi: number, lo: number): V4 => [hi >> 8, hi & 255, lo >> 8, lo & 255];

/**
 * True for an IPv4 or IPv6 address in a range we must never call (and for anything that is not an address). The ONE range
 * table of the app: the HTTP block (workflows/ssrf.ts) and the MCP / password-manager guard (connections/mcp.ts) call it.
 * `readMapped`: an IPv4-mapped / -compatible / -translated address is judged by the IPv4 inside (the HTTP block's rule)
 * instead of refused whole. `refuseNat64`: a NAT64 address (64:ff9b::/32) is refused whole, not read by the IPv4 inside.
 */
export function isBlockedIp(ip: string, o: { readMapped?: boolean; refuseNat64?: boolean } = {}): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const q = parseV4(ip);
    return q ? blockedV4(q) : true;
  }
  if (v !== 6) return true;
  const g = groupsV6(ip);
  if (!g) return true;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [number, number, number, number, number, number, number, number];
  if (o.readMapped && g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && ((g4 === 0 && (g5 === 0xffff || g5 === 0)) || (g4 === 0xffff && g5 === 0))) return blockedV4(v4Of(g6, g7));
  if (g.slice(0, 5).every((x) => x === 0)) {
    if (g5 === 0xffff) return true; // ::ffff:0:0/96 IPv4-mapped: never a real destination for us
    if (g5 === 0) return true; // ::, ::1 and IPv4-compatible ::a.b.c.d
  }
  if (g0 === 0x64 && g1 === 0xff9b) {
    if (g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && !o.refuseNat64) return blockedV4(v4Of(g6, g7)); // 64:ff9b::/96 NAT64 reads the IPv4 inside
    return true; // the rest of 64:ff9b::/32 (local-use 64:ff9b:1::/48 and others), or every NAT64 when refused whole
  }
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) return true; // ::ffff:0:a.b.c.d SIIT
  if (g0 === 0x100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // 100::/64 discard-only
  if (g0 === 0x2001 && g1 === 0) return true; // 2001::/32 Teredo
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // documentation
  if (g0 === 0x2002) return blockedV4(v4Of(g1, g2)); // 6to4 embeds a v4
  if ((g0 & 0xfe00) === 0xfc00) return true; // unique local
  if ((g0 & 0xffc0) === 0xfe80) return true; // link-local
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
  if ((g0 & 0xff00) === 0xff00) return true; // multicast
  return false;
}

const BAD_NAME = /(^|\.)(localhost|local|internal|localdomain|home\.arpa)$/;
const MAX_URL = 2048;

export type OutboundCheck = { ok: true; url: URL } | { ok: false; reason: string };

export async function checkOutboundUrl(
  raw: string,
  opts: { resolve?: Resolve; allowHttp?: boolean } = {},
): Promise<OutboundCheck> {
  const resolve = opts.resolve ?? dnsResolve;
  const no = (reason: string): OutboundCheck => ({ ok: false, reason });
  if (typeof raw !== "string" || raw.length > MAX_URL) return no("url too long or not text");
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return no("not a valid url");
  }
  if (u.protocol !== "https:" && !(opts.allowHttp && u.protocol === "http:")) return no("only https is allowed");
  if (u.username || u.password) return no("user and password in the url are not allowed");
  const okPorts = u.protocol === "https:" ? ["", "443", "8443"] : ["", "80", "8080"];
  if (!okPorts.includes(u.port)) return no("port not allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (!host) return no("no host");
  if (isIP(host)) return isBlockedIp(host) ? no("address not allowed") : { ok: true, url: u };
  // Looks like a number in some form (hex 0x.., octal, dword, short dotted) but is not a plain dotted-decimal address:
  // an old resolver could read it as an address. A real name ends in a top-level part of letters (cafe.de is fine).
  const labels = host.split(".");
  if (!/^[a-z][a-z0-9-]*[a-z0-9]$/.test(labels.at(-1) ?? "") || labels.some((l) => /^0x[0-9a-f]*$/.test(l))) return no("host name not allowed");
  if (BAD_NAME.test(host) || !host.includes(".")) return no("host name not allowed");
  let addrs: string[];
  try {
    addrs = await resolve(host);
  } catch {
    return no("host does not resolve");
  }
  if (addrs.length === 0) return no("host does not resolve");
  if (addrs.some((a) => isBlockedIp(a))) return no("host resolves to an address not allowed");
  return { ok: true, url: u };
}

type LookupCb = (err: NodeJS.ErrnoException | null, address?: string | { address: string; family: number }[], family?: number) => void;

/** A `lookup` for node:https / net.connect that resolves the name itself and refuses any blocked address (code ESSRF). */
export function pinnedLookup(resolveImpl: Resolve = dnsResolve) {
  return (hostname: string, options: unknown, cb?: LookupCb): void => {
    const done = (typeof options === "function" ? options : cb) as LookupCb;
    const all = typeof options === "object" && options !== null && (options as { all?: boolean }).all === true;
    const fail = (msg: string) => done(Object.assign(new Error(msg), { code: "ESSRF" }));
    const host = hostname.replace(/^\[|\]$/g, "");
    const p = isIP(host) ? Promise.resolve([host]) : resolveImpl(host);
    p.then(
      (addrs) => {
        if (addrs.length === 0) return fail("host does not resolve");
        if (addrs.some((a) => isBlockedIp(a))) return fail("address not allowed");
        const list = addrs.map((address) => ({ address, family: isIP(address) }));
        if (all) done(null, list);
        else done(null, list[0]!.address, list[0]!.family);
      },
      () => fail("host does not resolve"),
    );
  };
}

export type SafePostOptions = {
  body: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxResponseBytes?: number;
  resolve?: Resolve;
  /** Test seam: replaces node:https request. */
  transport?: typeof https.request;
};

/** POST to a checked URL. Never follows redirects (a 3xx is returned as the status). Never throws. */
export async function safePost(raw: string, o: SafePostOptions): Promise<{ status: number } | { error: string }> {
  const timeoutMs = o.timeoutMs ?? 10_000;
  // The name lookup of the check counts inside the same time limit (a slow resolver cannot hold a send open).
  const check = await Promise.race([
    checkOutboundUrl(raw, { resolve: o.resolve }),
    new Promise<{ ok: false; reason: string }>((r) => setTimeout(() => r({ ok: false, reason: "timeout" }), timeoutMs).unref?.()),
  ]);
  if (!check.ok) return { error: check.reason };
  const u = check.url;
  const cap = o.maxResponseBytes ?? 64 * 1024;
  const transport = o.transport ?? https.request;
  const payload = Buffer.from(o.body, "utf8");
  return new Promise((resolvePromise) => {
    let settled = false;
    let req: ReturnType<typeof https.request> | undefined;
    const finish = (r: { status: number } | { error: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(r);
    };
    const timer = setTimeout(() => {
      finish({ error: "timeout" });
      req?.destroy();
    }, timeoutMs);
    try {
      req = transport(
        {
          protocol: "https:",
          hostname: u.hostname.replace(/^\[|\]$/g, ""),
          port: u.port || undefined,
          path: u.pathname + u.search,
          method: "POST",
          headers: { ...o.headers, "content-length": String(payload.length) },
          lookup: pinnedLookup(o.resolve) as never,
        },
        (res) => {
          const status = res.statusCode ?? 0;
          let seen = 0;
          res.on("data", (chunk: Buffer) => {
            seen += chunk.length;
            if (seen > cap) {
              res.destroy();
              finish({ status });
            }
          });
          res.on("end", () => finish({ status }));
          res.on("error", () => finish({ status }));
          res.on("close", () => finish({ status }));
        },
      );
      req.on("error", (e: NodeJS.ErrnoException) => finish({ error: e.code === "ESSRF" ? "address not allowed" : (e.code ?? "connection failed").slice(0, 60) }));
      req.end(payload);
    } catch {
      finish({ error: "request failed" });
    }
  });
}
