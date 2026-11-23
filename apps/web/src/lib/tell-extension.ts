/**
 * Tells the extension about a run from an app page (externally_connectable, CONTRACT.md §3). Browser only.
 * v3: `{t:"start", run_id, mode, start_url?, title?, who?}`; the v2.1 `{t:"run", run_id}` stays for old callers
 * and as the fallback when an older extension does not know `start`.
 */
import { z } from "zod";
import { EXT_START_TERMS } from "@orchesh/shared";

/** Extension reply (apps/extension CONTRACT.md §3). Untrusted: checked with zod. */
const zExtError = z.enum([
  "not_paired", "busy", "no_hosts", "no_tab", "bad_url", "not_allowed_url", "not_granted", "open_failed", "no_page",
  "no_recorder", "binds_failed", "failed",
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
};

type ExtRuntime = { sendMessage?: (id: string, msg: unknown) => Promise<unknown> };

async function send(extensionId: string | null, msg: unknown): Promise<z.infer<typeof zAppReply> | "none" | "bad"> {
  const rt = (globalThis as { chrome?: { runtime?: ExtRuntime } }).chrome?.runtime;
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
export async function startInExtension(extensionId: string | null, s: ExtStart): Promise<{ ok: boolean; said: string }> {
  const msg = {
    t: "start", run_id: s.run_id, mode: s.mode,
    ...(s.start_url ? { start_url: s.start_url.slice(0, 500) } : {}),
    ...(s.title ? { title: s.title.slice(0, 80) } : {}),
    ...(s.who ? { who: s.who } : {}),
  };
  let r = await send(extensionId, msg);
  if (r === "bad" && s.mode !== "training") r = await send(extensionId, { t: "run", run_id: s.run_id });
  return { ok: typeof r === "object" && r.ok, said: words(r) };
}

/** v2.1 run message. No extension or no id → a hint, never an error. */
export async function tellExtension(extensionId: string | null, runId: string): Promise<string> {
  return words(await send(extensionId, { t: "run", run_id: runId }));
}
