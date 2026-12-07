// Device pairing and auth. The device token lives in chrome.storage.session only: memory, cleared when the
// browser closes, kept across service-worker restarts, unreadable by content scripts (default TRUSTED_CONTEXTS).
// Nothing else is stored: no field values, no run data beyond the run id and connection state.
import { APP_ORIGIN } from "./config.ts";
import { idleExpired as idleExpiredAt } from "./idle.ts";
import { type PairError, zPairResponse } from "./messages.ts";

export type Conn = "connecting" | "open" | "retrying";

export interface Session {
  device?: { token: string; label: string };
  lastActivity?: number;
  runId?: string;
  conn?: Conn;
}

const KEYS = ["device", "lastActivity", "runId", "conn"] as const;

export function getSession(): Promise<Session> {
  return chrome.storage.session.get([...KEYS]) as Promise<Session>;
}

export function setSession(patch: Session): Promise<void> {
  return chrome.storage.session.set(patch);
}

/** Forget the device locally (token, run, activity). The worker closes the socket on this change. */
export function drop(): Promise<void> {
  return chrome.storage.session.remove([...KEYS]);
}

/**
 * A4: a run is over (or no longer this device's): forget it and restart the idle clock from now. Both ends of a run
 * (socket.ts endRun, background.ts endRunLocal) call this, so a run longer than IDLE_MS never logs the owner out after it.
 */
export async function endRunSession(extraKeys: string[] = []): Promise<void> {
  await chrome.storage.session.remove(["runId", "conn", ...extraKeys]);
  await setSession({ lastActivity: Date.now() });
}

/** T6 idle logout; A4: never while a run is live (idle.ts). */
export function idleExpired(s: Session): boolean {
  return idleExpiredAt(s);
}

/**
 * Default device name: the browser's name (Brave exposes `navigator.brave`; others name themselves in the
 * user-agent brands). Shown in the app's device list; the side panel lets the user change it.
 */
export function browserLabel(): string {
  const nav = navigator as Navigator & { brave?: unknown; userAgentData?: { brands?: { brand: string }[] } };
  if (nav.brave) return "Brave browser";
  const brand = nav.userAgentData?.brands?.map((b) => b.brand).find((b) => !/chromium|not.?a.?brand/i.test(b));
  return `${(brand ?? "Chrome").replace(/^Google /, "").slice(0, 40)} browser`;
}

/** POST /api/extension/pair. No auth: the one-time code is the proof. */
export async function pair(code: string, label: string): Promise<PairError | null> {
  try {
    const res = await fetch(`${APP_ORIGIN}/api/extension/pair`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, deviceLabel: label, extVersion: chrome.runtime.getManifest().version }),
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 429) return "rate_limited";
    if (res.status === 426) return "too_old";
    if (res.status === 403) return "not_allowed";
    if (res.status >= 400 && res.status < 500) return "bad_code";
    if (!res.ok) return "network";
    const body = zPairResponse.safeParse(await res.json());
    if (!body.success) return "network";
    await setSession({ device: { token: body.data.deviceToken, label }, lastActivity: Date.now() });
    return null;
  } catch {
    return "network";
  }
}

/**
 * Fetch an app route with the device token. 401 = token revoked or unknown: drop the device.
 * Returns null when not paired or on a network failure.
 */
export async function authFetch(
  path: string,
  method: "GET" | "POST" = "GET",
  send?: { body: BodyInit; headers: Record<string, string> },
): Promise<Response | null> {
  const token = (await getSession()).device?.token;
  if (!token) return null;
  try {
    const res = await fetch(`${APP_ORIGIN}${path}`, {
      method,
      headers: { ...send?.headers, authorization: `Bearer ${token}`, "x-ext-version": chrome.runtime.getManifest().version },
      body: send?.body,
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(send ? 30_000 : 10_000),
    });
    if (res.status === 401 && (await getSession()).device?.token === token) await drop();
    return res;
  } catch {
    return null;
  }
}

/** Unpair or idle logout: drop locally first, then tell the server (best effort) so the device list shows it. */
export async function logout(reason: "unpair" | "idle"): Promise<void> {
  const token = (await getSession()).device?.token;
  await drop();
  if (!token) return;
  await fetch(`${APP_ORIGIN}/api/extension/logout`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ reason }),
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}
