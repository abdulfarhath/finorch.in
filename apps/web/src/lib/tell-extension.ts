/** Tells the extension about a new run with `{t:"run", run_id}` (externally_connectable). Browser only. */
import { z } from "zod";

/** Extension reply (apps/extension/src/messages.ts AppReply). Untrusted: checked with zod. */
const zExtError = z.enum(["not_paired", "busy", "no_page", "failed"]);
const zAppReply = z.union([z.strictObject({ ok: z.literal(true) }), z.strictObject({ ok: z.literal(false), error: zExtError })]);

const REPLY_WORDS: Record<"ok" | "none" | z.infer<typeof zExtError>, string> = {
  ok: "Run started. The extension picked it up.",
  not_paired: "Run started, but the extension is not paired. Pair it in Settings, Devices.",
  busy: "Run started. The extension is busy with another run or a Teach session.",
  no_page: "Run started. Open the portal in a tab the extension may use, then start it from the side panel.",
  failed: "Run started, but the extension did not pick it up. Open the side panel.",
  none: "Run started. Open the Orchesh extension side panel to follow it.",
};

type ExtRuntime = { sendMessage?: (id: string, msg: unknown) => Promise<unknown> };

/** No extension or no id → a hint, never an error. */
export async function tellExtension(extensionId: string | null, runId: string): Promise<string> {
  const rt = (globalThis as { chrome?: { runtime?: ExtRuntime } }).chrome?.runtime;
  if (!extensionId || !rt?.sendMessage) return REPLY_WORDS.none;
  let raw: unknown = null;
  try {
    raw = await rt.sendMessage(extensionId, { t: "run", run_id: runId });
  } catch {
    return REPLY_WORDS.none;
  }
  const r = zAppReply.safeParse(raw);
  if (!r.success) return REPLY_WORDS.failed;
  return r.data.ok ? REPLY_WORDS.ok : REPLY_WORDS[r.data.error];
}
