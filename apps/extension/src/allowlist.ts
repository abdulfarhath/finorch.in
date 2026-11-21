import { APP_ORIGIN } from "./config.ts";

// Portal hosts the extension may run on. The server owns the list; the extension keeps no copy in storage.
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const MAX_HOSTS = 500;

// shortcut: allowlist response checked by hand, not zod (zod is not an extension dependency) — upgrade: add zExtensionAllowlist to @orchesh/shared and parse with it here and in the route
function parseAllowlist(body: unknown): string[] | null {
  if (typeof body !== "object" || body === null) return null;
  const hosts = (body as { hosts?: unknown }).hosts;
  if (!Array.isArray(hosts) || hosts.length > MAX_HOSTS) return null;
  if (!hosts.every((h): h is string => typeof h === "string" && HOST.test(h))) return null;
  return [...new Set(hosts)];
}

/** Exact hostnames from `GET /api/extension/allowlist` (`{ hosts: string[] }`), or null on any failure (= allow nothing). */
export async function fetchAllowlist(): Promise<string[] | null> {
  try {
    // shortcut: authenticates with the app session cookie — upgrade: B5.2 sends the paired extension token instead
    const res = await fetch(`${APP_ORIGIN}/api/extension/allowlist`, {
      credentials: "include",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    return parseAllowlist(await res.json());
  } catch {
    return null;
  }
}

/** Host permission pattern for one allowlisted host: https only, except localhost (the simulator). */
export function originPattern(host: string): string {
  return host === "localhost" ? "http://localhost/*" : `https://${host}/*`;
}

/** True when the URL is on an allowlisted host with the scheme `originPattern` grants. */
export function isAllowedUrl(url: string | undefined, hosts: string[]): boolean {
  if (!url || !URL.canParse(url)) return false;
  const u = new URL(url);
  return hosts.includes(u.hostname) && u.protocol === (u.hostname === "localhost" ? "http:" : "https:");
}
