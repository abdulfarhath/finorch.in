/**
 * D-core3-b5b: the one rule for "the same site" between the server (search templates) and the extension (the allow-list
 * check of OPEN). Two hosts are the same site when they are equal after lower-casing, removing a trailing dot and removing
 * ONE leading "www.". Nothing broader: no other subdomain (m.videos.test), no registrable-domain rule. A port, when
 * given ("host:8443"), must match.
 */
export function siteKey(host: string): string {
  const m = /^(.*?)(:\d+)?$/.exec(host.trim().toLowerCase());
  const name = (m?.[1] ?? "").replace(/\.$/, "").replace(/^www\./, "");
  return `${name}${m?.[2] ?? ""}`;
}

export function sameSite(a: string, b: string): boolean {
  const x = siteKey(a);
  return x !== "" && x === siteKey(b);
}

// ── Run 4 (15 Dec): one site across its subdomains ────────────────────────────────────────────────────────────────────
// Live run 4: an encyclopedia portal's search sent the tab from www.encyclopedia.test to en.encyclopedia.test, and a code-hosting site's page link to
// docs.code-host.test; both were treated as "the tab left the site" and handed to the user. `sameSite` above stays exact (search
// templates, the OPEN allow-list check); `sameRegistrableSite` is the run's own "still the same site" test.

/** Second-level labels under a two-letter country code that make a public suffix of two labels ("co.in", "gov.in", "com.au"). */
const CC_SECOND = new Set(["co", "com", "net", "org", "gov", "ac", "edu", "nic", "res", "firm", "gen", "ind", "ltd", "plc", "me", "or", "ne", "go", "mil", "sch", "nhs", "police", "info", "biz"]);
/**
 * Shared hosting suffixes: every subdomain is someone else's site (a.github.io and b.github.io are two sites). Not the whole
 * Public Suffix List, the hosts a browser agent meets.
 */
// shortcut: a built-in list of shared suffixes, not the Public Suffix List — upgrade: the PSL (psl package) for registrable domains
const SHARED_SUFFIX = new Set([
  "github.io", "gitlab.io", "blogspot.com", "appspot.com", "vercel.app", "netlify.app", "pages.dev", "workers.dev", "herokuapp.com",
  "web.app", "firebaseapp.com", "azurewebsites.net", "cloudfront.net", "amazonaws.com", "s3.amazonaws.com", "onrender.com", "fly.dev",
  "glitch.me", "repl.co", "replit.app", "wordpress.com", "wixsite.com", "myshopify.com", "substack.com", "notion.site", "webflow.io",
  "framer.app", "ngrok.io", "ngrok-free.app", "trycloudflare.com", "duckdns.org", "translate.goog", "sharepoint.com", "carrd.co",
]);

const hostName = (host: string) => (/^(.*?)(:\d+)?$/.exec(host.trim().toLowerCase())?.[1] ?? "").replace(/\.$/, "");

/**
 * The registrable domain of a host: "en.encyclopedia.test" -> "encyclopedia.test", "services.gst.gov.in" -> "gst.gov.in",
 * "docs.code-host.test" -> "code-host.test", "user.github.io" -> "user.github.io". Undefined for a bare public suffix ("co.in",
 * "github.io"), an IP address, "localhost" or an empty host: such a host is only ever the same site as itself.
 */
export function registrableDomain(host: string): string | undefined {
  const name = hostName(host);
  if (!name || !name.includes(".") || /^[\d.]+$/.test(name) || name.includes(":")) return undefined;
  const p = name.split(".");
  let suffix = 1;
  if (p.length >= 3 && SHARED_SUFFIX.has(p.slice(-3).join("."))) suffix = 3;
  else if (p.length >= 2 && SHARED_SUFFIX.has(p.slice(-2).join("."))) suffix = 2;
  else if (p.length >= 2 && p[p.length - 1]!.length === 2 && CC_SECOND.has(p[p.length - 2]!)) suffix = 2;
  if (p.length <= suffix) return undefined; // the suffix itself
  return p.slice(-(suffix + 1)).join(".");
}

/**
 * Run 4: two hosts are the same site for a run: equal (after `siteKey`), or the same registrable domain (a subdomain of the
 * run's site, or a sibling under its registrable domain: en.encyclopedia.test ~ www.encyclopedia.test, docs.code-host.test ~ code-host.test).
 * Never through a shared suffix (a.github.io !~ b.github.io, shop.co.in !~ other.co.in). A port must match.
 */
export function sameRegistrableSite(a: string, b: string): boolean {
  if (sameSite(a, b)) return true;
  const pa = /(:\d+)$/.exec(a.trim())?.[1] ?? "", pb = /(:\d+)$/.exec(b.trim())?.[1] ?? "";
  if (pa !== pb) return false;
  const x = registrableDomain(a);
  return x !== undefined && x === registrableDomain(b);
}
