/**
 * CORE2-0 bench: the controller states of SPEC-5 §6.1, set up for real in a world (each in its own chat; a state
 * that leaves a run open is ended before the next one, so one state never blocks the next on 3ee61c1's one-run rule).
 * The words scenarios send a message in each state and compare what happens with table 6.3.
 */
import { approveSend, lastCard, lastRun, runSkill, savedSubagent, type Run } from "./flows";
import type { World } from "./world";

export type StateName = "NO_RUN" | "WAIT_VALUE" | "WAIT_REVIEW" | "WAIT_APPROVE" | "WAIT_APPROVE_REPLAY" | "PAUSED" | "REVIEW" | "ENDED";
export type Mode = "training" | "replay";
const skillOf = new WeakMap<World, string>();
export const WA = "message chinnu saying hi on whatsapp";

/** Puts a fresh chat of `w` in `state`. Returns the chat's run (undefined for NO_RUN). */
export async function enter(w: World, state: StateName): Promise<Run | undefined> {
  await w.human.newChat();
  switch (state) {
    case "NO_RUN": return undefined;
    case "WAIT_VALUE": {
      // The order gives no message: the run asks for it (missing_data) and waits.
      await w.human.say("message chinnu on whatsapp");
      return lastRun(w);
    }
    case "WAIT_REVIEW": {
      // A learning run stops before Send with the values to check (D-152 field review, wait:review).
      await w.human.say(WA);
      return lastRun(w);
    }
    case "WAIT_APPROVE": {
      // A real SUBMIT gate (wait:approve): the values are confirmed, the run asks "Click Send?" [Yes] (D-cc2).
      await w.human.say(WA);
      // "yes" at the field review = the values are right (confirm_review); the card's own button is "I pressed Send".
      await w.human.say("yes");
      return lastRun(w);
    }
    case "WAIT_APPROVE_REPLAY": {
      // A saved WhatsApp skill (learned once in this world), run again: it stops at "Click Send?" [Yes].
      let sub = skillOf.get(w);
      if (!sub) {
        await w.human.say(WA);
        await approveSend(w);
        await w.human.save("message a contact");
        sub = (await savedSubagent(w)).id;
        skillOf.set(w, sub);
        await w.human.newChat();
      }
      const run = await runSkill(w, sub, WA);
      if (run?.status === "ready_to_submit") await w.human.action({ type: "field_review_confirm", runId: run.id });
      return lastRun(w);
    }
    case "PAUSED": {
      await w.human.say(WA);
      const run = (await lastRun(w))!;
      await w.human.action({ type: "run_pause", runId: run.id });
      return lastRun(w);
    }
    case "REVIEW": {
      await w.human.say(WA);
      await approveSend(w);
      return lastRun(w);
    }
    case "ENDED": {
      await w.human.say(WA);
      const run = (await lastRun(w))!;
      await w.human.action({ type: "run_stop", runId: run.id });
      return lastRun(w);
    }
  }
}

/** Ends whatever `run` still has open, so the next state's chat is not blocked. */
export async function leave(w: World, run: Run | undefined): Promise<void> {
  if (!run) return;
  const now = (await w.allRuns()).find((r) => r.id === run.id);
  if (now && !["done", "failed", "stopped"].includes(now.status)) await w.human.action({ type: "run_stop", runId: run.id }).catch(() => undefined);
}

/** What the user sees after a message: the ASSISTANT cards added since message number `from`. */
export async function newCards(w: World, from: number) {
  return (await w.human.messages()).slice(from).filter((m) => m.role === "assistant").map((m) => m.card);
}

export const textOf = (c: { t: string; data: Record<string, unknown> }) => (typeof c.data.markdown === "string" ? c.data.markdown : JSON.stringify(c.data));

export { lastCard };
