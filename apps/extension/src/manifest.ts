// The final manifest.json from static/manifest.json (build.mjs loads this file through esbuild: keep it free of imports).

/**
 * C3a TallyPrime (D-157): the origins of Tally's own HTTP server on this computer. Optional host permissions in every
 * build: asked only when the user presses "connect" for Tally, never at install (also not in site access `all`).
 * Note: in `all` (dev, localhost APP_URL) the simulator grant `http://localhost/*` matches every localhost port, so
 * `localhost:9000` is covered at install there; the worker only ever fetches `127.0.0.1:9000` (TALLY_URL), which no
 * install grant covers, and `tallyGranted` needs both origins, so the [connect] window still asks.
 */
export const TALLY_ORIGINS = ["http://localhost:9000/*", "http://127.0.0.1:9000/*"] as const;
/** `connect-src` sources for the same origins (the CSP of the extension pages and the worker). */
const TALLY_CONNECT = "http://localhost:9000 http://127.0.0.1:9000";

type Manifest = {
  host_permissions: string[];
  optional_host_permissions?: string[];
  content_security_policy: { extension_pages: string };
  [k: string]: unknown;
};

/**
 * Fills the app origins, then sets site access (D-96): `all` = https sites and the localhost simulator are granted at
 * install (never `<all_urls>`); `ask` = they stay optional. The Tally origins stay optional in both.
 */
export function finalManifest(raw: string, o: { appOrigin: string; wsOrigin: string; siteAccess: "all" | "ask" }): Manifest {
  const m = JSON.parse(raw.replaceAll("__APP_WS_ORIGIN__", o.wsOrigin).replaceAll("__APP_ORIGIN__", o.appOrigin)) as Manifest;
  const tally: readonly string[] = TALLY_ORIGINS;
  const sites = (m.optional_host_permissions ?? []).filter((p) => !tally.includes(p));
  if (o.siteAccess === "all") m.host_permissions = [...new Set([...m.host_permissions, ...sites])];
  m.optional_host_permissions = o.siteAccess === "all" ? [...TALLY_ORIGINS] : [...sites, ...TALLY_ORIGINS];
  const csp = m.content_security_policy.extension_pages;
  if (!csp.includes(TALLY_CONNECT)) m.content_security_policy.extension_pages = csp.replace(/connect-src ([^;]*)/, `connect-src $1 ${TALLY_CONNECT}`);
  return m;
}
