/**
 * Tells the extension about a run from an app page (externally_connectable, CONTRACT.md §3). Browser only.
 * v3: `{t:"start", run_id, mode, start_url?, title?, who?}`; the v2.1 `{t:"run", run_id}` stays for old callers
 * and as the fallback when an older extension does not know `start`.
 */
import { z } from "zod";
import { EXT_OUTDATED_LINE, EXT_START_TERMS, PROTOCOL_VERSION, zDownloadsReply, type DispatchInput } from "@orchesh/shared";
import type { autoPairCode as AutoPairCode } from "../app/(app)/settings/actions";

/** Extension reply (apps/extension CONTRACT.md §3). Untrusted: checked with zod. */
const zExtError = z.enum([
  "not_paired", "busy", "no_hosts", "no_tab", "bad_url", "not_allowed_url", "not_granted", "open_failed", "no_page",
  "no_recorder", "binds_failed", "failed", "tab_gone",
]);
const zAppReply = z.union([
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), error: zExtError, detail: z.unknown().optional() }),
]);

/** The v3 start message (no values: title is a soldier / task name, who an officer palette). */
export type ExtStart = {
  run_id: string;
  mode: "training" | "replay" | "demo" | "prepare";
  start_url?: string;
  title?: string;
  who?: "gst" | "shopping" | "reports" | "hr" | "sand" | "cyan";
  /** CORE2-5 A4: the run's pinned tab (runs.tab_id): a reconnect on demand acts there only. */
  tab_id?: number;
  /** D-rev20: the pin's host (runs.tab_origin): the pinned tab must still be on that site (tab ids are reused). */
  tab_origin?: string;
  /** CORE2-5 A4: the chat's kept tab (chat_task_state.tab_id) for its next run: preferred, not binding. */
  tab_hint?: number;
  /** CORE2-5 phase 2 [use this tab]: re-pin the held run to the allowed tab in front. */
  use_tab?: true;
  /**
   * D-startcard1: where the server placed the run (runs.where, the chat-start card's answer or the Settings default). The page's
   * start path reads it (lib/browser/start-run.ts) and never sends it to the extension.
   */
  where?: "local" | "server";
};

type ExtRuntime = { sendMessage?: (id: string, msg: unknown) => Promise<unknown> };

// ── D-96 automatic pairing ─────────────────────────────────────────────────────────────────────────────────
/** Reply to `{t:"status"}` (CONTRACT.md §3). Untrusted: zod. */
const zStatusReply = z.object({ paired: z.boolean(), version: z.string().max(40), device: z.string().max(60).optional(), protocol: z.int().optional() });
/** Reply to `{t:"pair", code}`. */
const zPairReply = z.union([
  z.object({ ok: z.literal(true), paired: z.literal(true) }),
  z.object({ ok: z.literal(false), error: z.enum(["bad_code", "not_allowed", "too_old", "rate_limited", "network"]) }),
]);

type ExtStatus =
  | { kind: "no_id" } // EXTENSION_ORIGIN unset or not a chrome-extension:// origin
  | { kind: "absent" } // no extension of this app in this browser
  | { kind: "wrong_id" } // an extension serves this app origin, but not the id the app is set to
  | { kind: "old" } // the extension did not answer `status` (a build from before D-96)
  | { kind: "outdated" } // A4: the extension answered, but speaks another wire protocol than this app (or none: before A4)
  | { kind: "ok"; paired: boolean; device?: string };

/** Plain words for the shell's status line and the start path. */
export const EXT_LINK_TERMS = {
  connected: "Extension connected.",
  paired: "Extension connected.",
  connecting: "Connecting the extension…",
  no_id: "The app has no extension id set (EXTENSION_ORIGIN in .env), so it cannot reach the extension.",
  absent: "Extension not found in this browser: install it (see the README), then reload this page.",
  wrong_id: "The extension did not answer: the app is set to a different extension id. Copy the id from brave://extensions into EXTENSION_ORIGIN and restart the app.",
  outdated: EXT_OUTDATED_LINE,
  old: "The extension is an older build: rebuild it and reload it at brave://extensions.",
  pairFailed: (why: string) => `Could not connect the extension: ${why}.`,
  pairWhy: {
    bad_code: "the server refused the connection; it tries again by itself",
    not_allowed: "the server does not accept this extension (EXTENSION_ORIGIN does not match its id)",
    too_old: "the extension is out of date; update or rebuild it",
    rate_limited: "too many tries; it tries again in a few minutes",
    network: "the extension could not reach the app",
  },
} as const;

/** The shell's status line listens for this event; the start path fires it after an automatic pairing. */
export const EXT_LINK_EVENT = "orchesh:ext-link";
function tellLine(text: string): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(EXT_LINK_EVENT, { detail: text }));
}

function runtime(): ExtRuntime | undefined {
  return (globalThis as { chrome?: { runtime?: ExtRuntime } }).chrome?.runtime;
}

/**
 * Ask the extension whether this browser is paired. A web page sees `chrome.runtime` only when an installed
 * extension lists this origin in externally_connectable: so no runtime = not installed; a runtime whose answer
 * fails = another extension id (or a build without `status`).
 */
// shortcut: "different extension id" is inferred (a runtime exists but the configured id fails) — upgrade: the extension answers a public ping with its id
async function extStatus(extensionId: string | null): Promise<ExtStatus> {
  if (!extensionId) return { kind: "no_id" };
  const rt = runtime();
  if (!rt?.sendMessage) return { kind: "absent" };
  try {
    const r = zStatusReply.safeParse(await rt.sendMessage(extensionId, { t: "status" }));
    if (r.success && r.data.protocol !== PROTOCOL_VERSION) return { kind: "outdated" };
    return r.success ? { kind: "ok", paired: r.data.paired, ...(r.data.device ? { device: r.data.device } : {}) } : { kind: "old" };
  } catch (e) {
    return /port closed|no response/i.test(e instanceof Error ? e.message : "") ? { kind: "old" } : { kind: "wrong_id" };
  }
}

/**
 * One automatic pairing: a fresh one-time code for the signed-in user (server action, rate-limited), sent to the
 * extension. Returns the words for the status line. The code never leaves this function (not shown, not logged).
 */
async function autoPair(extensionId: string): Promise<{ ok: boolean; said: string }> {
  let made: Awaited<ReturnType<typeof AutoPairCode>>;
  try {
    // Loaded when a pairing is made (relative path: the plain unit run has no "@/" alias, and this server action pulls @/lib in).
    made = await (await import("../app/(app)/settings/actions")).autoPairCode();
  } catch {
    made = { error: "the app could not make a pairing code" };
  }
  if ("error" in made) return { ok: false, said: EXT_LINK_TERMS.pairFailed(made.error) };
  let r: z.infer<typeof zPairReply> | null = null;
  try {
    const got = zPairReply.safeParse(await runtime()?.sendMessage?.(extensionId, { t: "pair", code: made.code }));
    r = got.success ? got.data : null;
  } catch {
    r = null;
  }
  if (!r) return { ok: false, said: EXT_LINK_TERMS.pairFailed("the extension did not answer") };
  return r.ok ? { ok: true, said: EXT_LINK_TERMS.paired } : { ok: false, said: EXT_LINK_TERMS.pairFailed(EXT_LINK_TERMS.pairWhy[r.error]) };
}

/**
 * Status, then pair when the extension answers and is not paired. Words for the status line. `statusOnly` = do not
 * make a code this time (the shell waits after a failed try).
 */
export async function ensurePaired(
  extensionId: string | null,
  statusOnly = false,
): Promise<{ paired: boolean; tried: boolean; said: string }> {
  const st = await extStatus(extensionId);
  if (st.kind !== "ok") return { paired: false, tried: false, said: EXT_LINK_TERMS[st.kind] };
  if (st.paired || !extensionId) return { paired: st.paired, tried: false, said: EXT_LINK_TERMS.connected };
  if (statusOnly) return { paired: false, tried: false, said: EXT_LINK_TERMS.connecting };
  const p = await autoPair(extensionId);
  return { paired: p.ok, tried: true, said: p.said };
}

async function send(extensionId: string | null, msg: unknown): Promise<z.infer<typeof zAppReply> | "none" | "bad"> {
  const rt = runtime();
  if (!extensionId || !rt?.sendMessage) return "none";
  try {
    const r = zAppReply.safeParse(await rt.sendMessage(extensionId, msg));
    return r.success ? r.data : "bad";
  } catch {
    return "none";
  }
}

const words = (r: z.infer<typeof zAppReply> | "none" | "bad"): string =>
  r === "none" ? EXT_START_TERMS.none : r === "bad" ? EXT_START_TERMS.failed : r.ok ? EXT_START_TERMS.ok : EXT_START_TERMS[r.error];

/**
 * v3 start. An extension that does not answer `start` (older build) gets `{t:"run"}` for non-training runs.
 * `ok` false = the extension did not take the run (no extension, not paired, refused): the caller ends the run.
 */
/** `pick` (loop 7.3): the router's pick for this order, drawn in the side panel; ids and names only. */
export async function startInExtension(
  extensionId: string | null,
  s: ExtStart,
  pick?: DispatchInput,
): Promise<{ ok: boolean; said: string }> {
  const msg = {
    t: "start", run_id: s.run_id, mode: s.mode,
    ...(s.start_url ? { start_url: s.start_url.slice(0, 500) } : {}),
    ...(s.title ? { title: s.title.slice(0, 80) } : {}),
    ...(s.who ? { who: s.who } : {}),
    ...(s.tab_id !== undefined ? { tab_id: s.tab_id } : {}),
    ...(s.tab_id !== undefined && s.tab_origin ? { tab_origin: s.tab_origin } : {}),
    ...(s.tab_hint !== undefined ? { tab_hint: s.tab_hint } : {}),
    ...(pick ? { dispatch: pick } : {}),
  };
  // D-96: before the start, pair this browser by itself when the extension answers and is not paired (one try).
  const pre = await ensurePaired(extensionId);
  if (pre.tried) tellLine(pre.said);
  let r = await send(extensionId, msg);
  if (typeof r === "object" && !r.ok && r.error === "not_paired" && !pre.tried && extensionId) {
    // Paired a moment ago but dropped since (idle logout, 401): pair once more and retry the start ONCE.
    const p = await autoPair(extensionId);
    tellLine(p.said);
    if (p.ok) r = await send(extensionId, msg);
  }
  if (r === "bad" && s.mode !== "training") r = await send(extensionId, { t: "run", run_id: s.run_id });
  return { ok: typeof r === "object" && r.ok, said: words(r) };
}

/** The reason part of a `startInExtension` answer that did not start the run (for `endUnstartedRun`). */
export const whyNotStarted = (said: string) =>
  said.replace(/^(Not started:|Started(, but|\.))\s*/i, "").slice(0, 200) || said.slice(0, 200);

/** v2.1 run message. No extension or no id → a hint, never an error. */
export async function tellExtension(extensionId: string | null, runId: string): Promise<string> {
  return words(await send(extensionId, { t: "run", run_id: runId }));
}

// ── D-158 (P5b): keep files the site downloads as evidence ────────────────────────────────────────────────

/** The toggle's state: `none` = no extension answered (not installed, other browser, older build). */
export type DownloadsState = { kind: "on" } | { kind: "off" } | { kind: "none" } | { kind: "failed" };

/**
 * Ask the extension (`downloads_status`) or change it (`downloads {on}`). Turning on opens the extension's small
 * window; the browser shows its own prompt there; the answer comes when that window closes. Reply checked with zod.
 */
export async function extDownloads(extensionId: string | null, want?: boolean): Promise<DownloadsState> {
  const rt = runtime();
  if (!extensionId || !rt?.sendMessage) return { kind: "none" };
  const msg = want === undefined ? { t: "downloads_status" } : { t: "downloads", on: want };
  try {
    const r = zDownloadsReply.safeParse(await rt.sendMessage(extensionId, msg));
    if (!r.success) return { kind: "none" }; // an older build does not know the message
    return r.data.ok ? { kind: r.data.on ? "on" : "off" } : { kind: "failed" };
  } catch {
    return { kind: "none" };
  }
}
