"use server";
/**
 * M14.2: import a Chrome DevTools Recorder file (Agents page button since D-166; was the Library page). The file is untrusted: size cap, JSON parse and
 * zod (`recorderToSteps`) before anything is written; only `aria/` steps are kept and no typed text from the file
 * becomes a value (R2, R3). Then the demo path's end (stepsToDraft): a demo run in a new chat, the draft, and the
 * result card with the name field and [Save]. Login, OTP, pay and submit controls become your-turn steps (R4).
 */
import { revalidatePath } from "next/cache";
import { newOrderChat, RunError } from "@orchesh/db";
import { PAGES_TERMS as T, SKILL_MSG_TERMS } from "@orchesh/shared";
import { auditAs } from "@/lib/audit";
import { startDemoRun, TrainingRefusedError } from "@/lib/engine/api";
import { stepsToDraft } from "@/lib/engine/demo";
import { scopeRunValues } from "@/lib/start-values";
import { checkSavedSteps } from "@/lib/engine/step-saver";
import { userSession } from "@/lib/orchestrator-chat";
import { RECORDER_MAX_BYTES, recorderToSteps } from "@/lib/recorder-json";
import { withRequestUser } from "@/lib/session";

export async function importRecorder(text: unknown): Promise<{ ok?: true; error?: string }> {
  if (typeof text !== "string") return { error: T.importBad };
  if (text.length > RECORDER_MAX_BYTES) return { error: T.importTooBig };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { error: T.importBad };
  }
  const got = recorderToSteps(json);
  if (!got) return { error: T.importBad };
  if (!got.steps.length) return { error: T.importNoSteps };
  if (!got.domains.length) return { error: T.importNoSite };
  const { steps, notes } = checkSavedSteps(got.steps);
  const goal = got.name ?? SKILL_MSG_TERMS.imported;

  try {
    await withRequestUser(async (tx, user) => {
      const chatId = await newOrderChat(tx, { userId: user.id });
      const session = await userSession(tx, user.id);
      const input = { sessionId: session.id, chatId, goal }; // CORE2-5: the run belongs to its new chat (runs.chat_id)
      let runId: string;
      try {
        // The start page only when its site already has a confirmed allow rule (checkStart); else the run has none.
        ({ runId } = await startDemoRun(tx, user, { ...input, startUrl: got.startUrl }));
      } catch (e) {
        if (!(e instanceof TrainingRefusedError)) throw e;
        ({ runId } = await startDemoRun(tx, user, input));
      }
      // CORE2-1 (V-1): the same value step as every start. No typed text of the file becomes a value (R2, R3).
      await scopeRunValues(tx, { sessionId: session.id, runId, keepRunId: null });
      await auditAs(tx, { userId: user.id, actor: "user" }, "subagent.import", runId, `${steps.length} steps, ${got.skipped} left out`);
      const note = [T.importCardNote(got.skipped), ...notes].join(" ");
      await stepsToDraft(tx, user.id, runId, { steps, domains: got.domains, name: got.name, note, keepBy: true });
    });
  } catch (e) {
    if (e instanceof RunError) return { error: e.message };
    console.error("import: recorder file not saved:", e instanceof Error ? e.name : "error");
    return { error: T.importFailed };
  }
  revalidatePath("/");
  return { ok: true };
}
