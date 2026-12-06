/**
 * D-core2-5g (SPEC-5 A1): the user fixed the cause of a SETUP wait in Settings (added a working API key, a stored key
 * tested valid, or raised the monthly token limit). Every run of THIS user (RLS: `tx` is the user's own transaction)
 * whose open SETUP gate has exactly that cause (wait-kind.ts fixedBy: `~setup:key` / `~setup:limit`) goes on by itself,
 * once: its gate closes (as continue), its chat gets one plain line, and the audit says so. Another cause (a site rule,
 * a run's own cap, a browser hold) still waits. Call `resumeFixed` inside the save's transaction and `announceResumed`
 * after it commits, so the run loops wake only on committed rows.
 */
import { and, closeGate, eq, gateEvents, isNull, RunError, runs, type Tx } from "@orchesh/db";
import { SKILL_MSG_TERMS } from "@orchesh/shared";
import { auditAs } from "../audit";
import { textCard } from "../orchestrator-chat";
import { runStatusChanged } from "../runs";
import type { RunStatus } from "@orchesh/shared";
import { appendRunCard } from "./replay-cards";
import { fixedBy, type SetupFix } from "./wait-kind";

export type Resumed = { id: string; status: RunStatus };

export async function resumeFixed(tx: Tx, userId: string, fix: SetupFix): Promise<Resumed[]> {
  const open = await tx.select({ runId: gateEvents.runId, kind: gateEvents.kind, stepId: gateEvents.stepId, sessionId: runs.sessionId })
    .from(gateEvents).innerJoin(runs, eq(runs.id, gateEvents.runId))
    .where(and(eq(runs.userId, userId), eq(runs.status, "waiting_human"), eq(gateEvents.kind, "SETUP"), isNull(gateEvents.closedAt)));
  const out: Resumed[] = [];
  for (const g of open) {
    if (!fixedBy(fix, g.kind, g.stepId)) continue;
    // closeGate locks the run; a gate closed meanwhile leaves the run as it is. A RunError (a training human step) is
    // thrown before any SQL, so the settings save in this transaction still commits.
    const run = await closeGate(tx, g.runId).catch((e: unknown) => (e instanceof RunError ? null : Promise.reject(e)));
    if (run?.status !== "running") continue;
    await appendRunCard(tx, userId, g.sessionId, textCard(SKILL_MSG_TERMS.setupFixed[fix]), g.runId);
    await auditAs(tx, { userId, actor: "system" }, "run.continue", g.runId, `setup fixed: ${fix}`);
    out.push({ id: run.id, status: run.status });
  }
  return out;
}

/** After the commit: the run loops hear the status change and go on (the step is tried again). */
export function announceResumed(list: readonly Resumed[]): void {
  for (const r of list) runStatusChanged(r.id, r.status);
}
