/**
 * FX7.1 (server half, replay): when a replay / prepare run opens a gate (status waiting_human with an open gate
 * row), the chat gets one `your_turn` card for it. The replay loop itself is not changed: this listens to the run
 * status moves it already announces. The right panel and the run page read the gate from the run state.
 */
import { and, desc, eq, gateEvents, gt, isNull, messages, runs, sql, withUser } from "@orchesh/db";
import { appDb, dbFor } from "../db";
import { onRunStatus } from "../runs";
import { appendRunCard } from "./card-port";

const CHECKPOINT: Record<string, string> = { AADHAAR: "AADHAAR_OTP", GSK: "GSK_VISIT" };
const REAL = new Set(["LOGIN", "CAPTCHA", "OTP", "DSC", "EVC", "PAYMENT", "SUBMIT"]);
const WORDS: Record<string, string> = {
  BLOCKED: "Orchesh could not do this step. Do it yourself in the site tab.",
  MISSING_DATA: "A value is missing. Add it in the chat, or type it yourself in the site tab.",
  PORTAL_DOWN: "The page did not answer. Check the site tab.",
};

async function yourTurnForGate(runId: string) {
  const [owner] = await dbFor("JOBS_DATABASE_URL").select({ userId: runs.userId, mode: runs.mode }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!owner || owner.mode === "training") return; // the training loop writes its own cards
  await withUser(appDb(), owner.userId, async (t) => {
    const [run] = await t.select({ sessionId: runs.sessionId, status: runs.status }).from(runs).where(eq(runs.id, runId));
    if (!run || run.status !== "waiting_human") return;
    const [gate] = await t.select({ kind: gateEvents.kind, stepId: gateEvents.stepId, openedAt: gateEvents.openedAt }).from(gateEvents)
      .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).orderBy(desc(gateEvents.openedAt)).limit(1);
    if (!gate) return;
    const [seen] = await t.select({ id: messages.id }).from(messages)
      .where(and(gt(messages.createdAt, gate.openedAt), sql`${messages.card}->>'t' = 'your_turn'`, sql`${messages.card}->'data'->>'runId' = ${runId}`)).limit(1);
    if (seen) return;
    const stepNo = Number(/\d+/.exec(gate.stepId ?? "")?.[0] ?? 1) || 1;
    const kind = REAL.has(gate.kind) ? gate.kind : CHECKPOINT[gate.kind] ?? "OTHER";
    await appendRunCard(t, owner.userId, run.sessionId, {
      t: "your_turn", v: 1,
      data: {
        runId, stepNo, kind,
        instructions: [WORDS[gate.kind] ?? `Your turn in the site tab: ${gate.kind.toLowerCase().replace(/_/g, " ")}.`, 'Then press "i entered it, continue" in the side panel.'],
      },
    });
  });
}

const g = globalThis as unknown as { orcheshReplayCards?: boolean };
if (!g.orcheshReplayCards) {
  g.orcheshReplayCards = true;
  onRunStatus((runId, status) => {
    if (status === "waiting_human") void yourTurnForGate(runId).catch((e: unknown) => console.error(`replay-cards: failed for run ${runId}:`, e instanceof Error ? e.name : "error"));
  });
}
