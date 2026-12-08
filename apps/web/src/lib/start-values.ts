/**
 * CORE2-1 (SPEC-5 §5.1 V-1, V-2, V-4; D-core2-11): the ONE value step of every run start. Each start path calls it
 * right after the run row exists (chat order: learning and replay, the chat [run] card, the skill page [run], retry,
 * side task, `/api/runs`, demo, Recorder import):
 *
 *   createRun / startTrainingRun / startDemoRun  ->  scopeRunValues(tx, { sessionId, runId, keepRunId })
 *
 * A new run starts with NO values but its own: nothing is copied from the user's session or from another run (V-2),
 * so there is nothing to forget (V-8, `forgetOrderValues` is gone). `keepRunId` (retry / run again, V-4) copies that
 * run's values (source `copied`). `values` (a card's fields, the API body) are this order's own values (source `you`).
 * The order text itself fills the rest lazily, on the run's own order only (fillFromOrder), then the recipe default,
 * then the profile, then the user is asked (V-3, run-values.ts).
 *
 * PRIVACY: values pass through to `putRunValue` (encrypted) and are never logged; the audit row holds names only.
 */
import { chatOfRun, copyRunValues, eq, isBuiltInValue, putRunValue, runs, RunError, takeChatValues, type Tx } from "@orchesh/db";
import { isSecretName, isSessionValueName } from "@orchesh/shared";
import { auditAs } from "./audit";
import { checkValue } from "./sessions";

export type ScopeResult = { copied: string[]; fromChat: string[]; given: string[]; errors: { key: string; error: string }[] };

/**
 * CORE2-1b (D-core2-1b2): `chatId` = the chat the run starts in (else the chat whose task holds the run). The values
 * the user gave in that chat while no run was open (the brain's ask, a file in the order box) are THIS run's: they
 * move from chat_values into the run (after a retry's copy: they are newer) and leave the chat.
 */
export async function scopeRunValues(
  tx: Tx,
  s: { sessionId: string; runId: string; keepRunId?: string | null; chatId?: string | null; values?: Readonly<Record<string, string>>; noChat?: boolean },
): Promise<ScopeResult> {
  const [run] = await tx.select({ userId: runs.userId, sessionId: runs.sessionId }).from(runs).where(eq(runs.id, s.runId)).limit(1);
  if (!run || run.sessionId !== s.sessionId) throw new RunError("not_found", "Run not found.");
  const out: ScopeResult = { copied: [], fromChat: [], given: [], errors: [] };
  let keptFrom: string | null = null;
  if (s.keepRunId && s.keepRunId !== s.runId) {
    const [src] = await tx.select({ id: runs.id }).from(runs).where(eq(runs.id, s.keepRunId)).limit(1); // RLS: own runs only
    if (src) {
      keptFrom = src.id;
      out.copied = await copyRunValues(tx, { userId: run.userId, fromRunId: src.id, toRunId: s.runId });
    }
  }
  // Review fix: a retry / run again is the NEXT run of the retried run's chat (engine retryRun passes no chatId and
  // the new run has no chat row yet), so it takes that chat's waiting values too (a correction given after the run).
  const chatId = s.chatId ?? (await chatOfRun(tx, s.runId)) ?? (keptFrom ? await chatOfRun(tx, keptFrom) : null);
  // #6 review H1: a list row's run takes no waiting chat values (they would fill row 1 only, for names the sheet does not map).
  if (chatId && !s.noChat) out.fromChat = await takeChatValues(tx, { chatId, runId: s.runId });
  for (const [key, raw] of Object.entries(s.values ?? {}).slice(0, 60)) {
    // A password is never given in a body or a card field (J4: only the login gate's own card asks for it).
    if (!isSessionValueName(key) || isBuiltInValue(key) || isSecretName(key)) { out.errors.push({ key, error: "Unknown value name." }); continue; }
    const c = checkValue(key, raw);
    if ("error" in c) { out.errors.push({ key, error: c.error }); continue; }
    await putRunValue(tx, { userId: run.userId, runId: s.runId, name: key, value: c.value, source: "you" });
    out.given.push(key);
  }
  await auditAs(tx, { userId: run.userId, actor: "system" }, "run.values.scope", s.runId,
    `${s.keepRunId ? `from run ${s.keepRunId} · ${out.copied.length} copied` : "own order"}${out.fromChat.length ? ` · from chat ${out.fromChat.join(" ")}` : ""}${out.given.length ? ` · given ${out.given.join(" ")}` : ""}`.slice(0, 500));
  return out;
}
