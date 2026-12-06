// D-158 (P5b): keep files the site downloads during a run as evidence for the run's current step (CONTRACT.md §10).
// Optional: the `downloads` permission is in `optional_permissions` and is asked for only when the user turns the
// setting on in the app (Settings › this browser). The browser shows its own prompt; off = chrome.permissions.remove.
// Pure parts here (tested in downloads.test.ts); background.ts wires them to chrome.downloads and the upload route.
// Value-blind (R2/R3): the file bytes go only to the app's evidence store; the server tells the AI the file name
// (digit parts masked) and type, never the content.
import { type DownloadsReply, type DownloadSkip, type DownloadType, DOWNLOAD_MAX_BYTES, DOWNLOAD_TYPES, bytesMatchType, checkDownload } from "@orchesh/shared";

/** The one optional API permission this feature needs. */
export const DOWNLOADS_PERMISSION: chrome.permissions.Permissions = { permissions: ["downloads"] };

/** The parts of chrome.permissions used here (a fake in tests). */
export type PermissionsApi = {
  contains(p: chrome.permissions.Permissions): Promise<boolean>;
  remove(p: chrome.permissions.Permissions): Promise<boolean>;
};

/** Is keeping downloads on (the browser holds `downloads`)? A failing call counts as off. */
export async function downloadsOn(api: PermissionsApi): Promise<boolean> {
  try {
    return await api.contains(DOWNLOADS_PERMISSION);
  } catch {
    return false;
  }
}

/**
 * The reply to the app's `downloads {on}` / `downloads_status`. Off: remove the permission (no user gesture needed).
 * On: already held → on; else `ask()` opens the small grant window (chrome.permissions.request needs a click in an
 * extension page, so the worker cannot ask by itself) and the reply is the state when that window closes.
 */
export async function downloadsReply(
  api: PermissionsApi,
  want: boolean | undefined,
  ask: () => Promise<"closed" | "no_window">,
): Promise<DownloadsReply> {
  try {
    if (want === false) {
      if (await downloadsOn(api)) await api.remove(DOWNLOADS_PERMISSION);
      return { ok: true, on: await downloadsOn(api) };
    }
    if (want === undefined || (await downloadsOn(api))) return { ok: true, on: await downloadsOn(api) };
    if ((await ask()) === "no_window") return { ok: false, error: "no_window" };
    return { ok: true, on: await downloadsOn(api) };
  } catch {
    return { ok: false, error: "failed" };
  }
}

/** Host of an http(s) URL, or of the origin inside a `blob:https://host/uuid` URL. */
export function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const inner = url.startsWith("blob:") ? url.slice(5) : url;
  if (!URL.canParse(inner)) return undefined;
  const u = new URL(inner);
  return /^https?:$/.test(u.protocol) ? u.hostname.toLowerCase() : undefined;
}

/** The DownloadItem fields read here. */
export type DownloadInfo = Pick<chrome.downloads.DownloadItem, "id" | "url" | "finalUrl" | "referrer" | "filename" | "mime" | "fileSize" | "totalBytes" | "byExtensionId">;

/**
 * Did this download come from the run's site? Chrome's DownloadItem names no tab, so: the page that started it
 * (referrer), or the file's own URL (a blob/data file made by the page has the page's origin or none), is on the
 * run tab's host. Never a download another extension started. No run host = no run = nothing is kept.
 */
// shortcut: a download from another tab on the same host as the run tab is also kept (DownloadItem has no tab id) — upgrade: chrome.webRequest on the run tab to tie the response to the tab
export function belongsToRun(item: { url: string; finalUrl?: string; referrer?: string; byExtensionId?: string }, runHost: string | undefined): boolean {
  if (!runHost || item.byExtensionId) return false;
  const hosts = [item.referrer, item.finalUrl, item.url].map(hostOf);
  if (hosts.includes(runHost)) return true;
  // A data: URL carries no host: it counts only when the referrer is the run's site (checked above).
  return false;
}

/**
 * How to read the finished file's bytes. An extension cannot read the Downloads folder (file:// needs a separate
 * user switch), so the file is fetched again: `data` = decode the URL itself; `page` = fetch inside the run tab's
 * top frame (same origin: the page's cookies go with it; a blob: URL can only be read from its own origin, while the
 * page has not revoked it); `worker` = fetch from the service worker with cookies (other https host); `none` = no way.
 */
export type ReadWay = "data" | "page" | "worker" | "none";
/**
 * `allowed` = is this URL on the fresh server allow-list (isAllowedUrl: never the app itself). The worker fetches
 * with cookies only from an allowed host (CONTRACT.md: the extension acts only on allow-listed hosts): a run page
 * must not make the extension send credentialed requests to any other site (or to the app) by naming it as a download.
 */
export function readWay(url: string, tabOrigin: string | undefined, allowed: (url: string) => boolean): ReadWay {
  if (url.startsWith("data:")) return "data";
  if (url.startsWith("blob:")) {
    const inner = url.slice(5);
    return tabOrigin && URL.canParse(inner) && new URL(inner).origin === tabOrigin ? "page" : "none";
  }
  if (!URL.canParse(url)) return "none";
  const u = new URL(url);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && u.hostname === "localhost")) return "none";
  if (tabOrigin && u.origin === tabOrigin) return "page";
  return allowed(u.href) ? "worker" : "none";
}

/**
 * The body of a fetch, at most `max` bytes: null when the response is not ok, says (content-length) or turns out
 * (while streaming) to be bigger, or fails. Nothing bigger than `max` is ever held in memory.
 */
export async function readCapped(res: Response | null, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!res?.ok || !res.body) return null;
  const said = Number(res.headers.get("content-length"));
  if (Number.isFinite(said) && said > max) {
    await res.body.cancel().catch(() => undefined);
    return null;
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > max) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      parts.push(value);
    }
  } catch {
    return null;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Bytes of a base64 `data:` URL (or of a plain percent-encoded one). null when it is not a data URL. */
export function decodeDataUrl(url: string): Uint8Array<ArrayBuffer> | null {
  const m = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(url);
  if (!m) return null;
  if (m[2]) {
    const bin = atob(m[3]!);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(new TextEncoder().encode(decodeURIComponent(m[3]!)));
}

/** Base64 to bytes (the page read returns base64: executeScript results must be JSON). */
export function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** What to do with one finished download: upload these bytes, or note why it was skipped. */
export type DownloadPlan =
  | { upload: true; type: DownloadType; name: string; bytes: Uint8Array<ArrayBuffer>; headers: Record<string, string> }
  | { upload: false; skip: DownloadSkip };

/**
 * The filter run on the finished file: type and size from the browser's record first (nothing is read for a file
 * that cannot be kept), then the bytes: not read, too big, or not really of that type (a re-fetch that returned an
 * error page) = skipped. `read` fetches the bytes (null = could not read).
 */
export async function planDownload(item: DownloadInfo, stepId: string | undefined, read: () => Promise<Uint8Array<ArrayBuffer> | null>): Promise<DownloadPlan> {
  const v = checkDownload(item);
  if (!v.ok) return { upload: false, skip: v.skip };
  const bytes = await read().catch(() => null);
  if (!bytes || bytes.length === 0) return { upload: false, skip: "file_unread" };
  if (bytes.length > DOWNLOAD_MAX_BYTES) return { upload: false, skip: "file_size" };
  if (!bytesMatchType(bytes, v.type)) return { upload: false, skip: "file_unread" };
  const headers: Record<string, string> = {
    "content-type": DOWNLOAD_TYPES[v.type].mime,
    "x-download-type": v.type,
    "x-file-name": encodeURIComponent(v.name),
  };
  if (stepId) headers["x-step-id"] = stepId;
  return { upload: true, type: v.type, name: v.name, bytes, headers };
}

/**
 * storage.session key: downloads started during a run, waiting to finish (id -> run, step, and the run tab and its
 * origin at that moment, so a file that finishes just after the run is done can still be read and sent: the server
 * keeps it within its 2-minute grace).
 */
export const PENDING_KEY = "downloadsPending";
export type Pending = Record<string, { runId: string; stepId?: string; tabId?: number; origin?: string }>;

/**
 * Runs read-modify-write steps on the pending list one at a time (two downloads that start together must not
 * overwrite each other's entry; a finished download is taken out exactly once).
 */
export function serial(): <T>(fn: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T>) => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => undefined);
    return run;
  };
}
