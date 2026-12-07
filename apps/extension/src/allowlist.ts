import { z } from "zod";
import { authFetch } from "./device.ts";
import { sameSite } from "@orchesh/shared";
import { APP_ORIGIN } from "./config.ts";

// Portal hosts the extension may run on. The server owns the list; the extension keeps no copy in storage.
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const zAllowlist = z.object({ hosts: z.array(z.string().regex(HOST)).max(500) });

/**
 * Exact hostnames from `GET /api/extension/allowlist` (`{ hosts: string[] }`, device token as Bearer),
 * or null when not paired or on any failure (= allow nothing).
 */
export async function fetchAllowlist(): Promise<string[] | null> {
  const res = await authFetch("/api/extension/allowlist");
  if (!res?.ok) return null;
  try {
    const body = zAllowlist.safeParse(await res.json());
    return body.success ? [...new Set(body.data.hosts)] : null;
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
  // Never the Orchesh app itself: in dev it is on `localhost` like the simulator (other port), and the run tab
  // picker took the app tab as the portal (first real-browser run). The app is not a portal on any host.
  if (u.origin === APP_ORIGIN) return false;
  // D-core3-b5b: www and bare are one site (the shared rule; the server's search templates use it too), nothing broader.
  return hosts.some((h) => sameSite(h, u.hostname)) && u.protocol === (u.hostname === "localhost" ? "http:" : "https:");
}
