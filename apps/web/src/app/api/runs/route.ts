/**
 * POST /api/runs — start a run of a soldier's latest approved, signed skill (R7, R8), in `sessionId` or the
 * current chat's work session. CORE2-5: `chatId` = the run's chat (one active run per chat); without it the run has no
 * chat (one active no-chat run per user).
 * The run mode follows the government-portal switch (R11, lib/gov.ts): prepare unless the verified skill allows replay.
 * CORE2-1 (SPEC-5 V-1, V-2): `values` (`session.<snake>` -> text) are THIS run's own values, stored through the same
 * value step as every other start (scopeRunValues); they never reach the user's session or profile. Never logged.
 */
import { setOrderAction, skillOrderAction } from "@/lib/order-action";
import { createRun, RunError } from "@orchesh/db";
import { RELEARN_TERMS, zRunMode } from "@orchesh/shared";
import { auditAs } from "@/lib/audit";
import { applyRunMode } from "@/lib/gov";
import { scopeRunValues } from "@/lib/start-values";
import { runSession } from "@/lib/orchestrator-chat";
import { runErrorResponse } from "@/lib/runs";
import { withRequestUser } from "@/lib/session";
import { zCreateRun } from "@/lib/runs-create";
import { relearnDue } from "@/lib/engine/relearn";

class BadValues extends Error {}

export async function POST(req: Request) {
  const p = zCreateRun.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues[0]?.message ?? "Invalid run." }, { status: 400 });
  const { subagentId } = p.data;
  try {
    const run = await withRequestUser(async (tx, user) => {
      // D-rev25 (2, RC-9): a skill due a re-learn is not replayed a third time.
      if (await relearnDue(tx, subagentId)) throw new RunError("conflict", RELEARN_TERMS.refused);
      const session = await runSession(tx, user.id, p.data);
      // CORE2-5 phase 2: the run's chat (runs.chat_id; createRun checks that chat's slot and that it is the caller's).
      const created = await createRun(tx, { userId: user.id, sessionId: session.id, chatId: p.data.chatId ?? null, mode: zRunMode.enum.prepare, subagentId });
      await setOrderAction(tx, created.id, await skillOrderAction(tx, subagentId)); // D-rev32 (5): the skill's own action
      const scoped = await scopeRunValues(tx, { sessionId: session.id, runId: created.id, keepRunId: null, values: p.data.values ?? {} });
      // A bad value refuses the start (the transaction rolls the run back); the reason names the value, never holds it.
      if (scoped.errors.length) throw new BadValues(scoped.errors.map((x) => `${x.key}: ${x.error}`).join(" ").slice(0, 300));
      const r = { ...created, mode: await applyRunMode(tx, created) };
      await auditAs(tx, { userId: user.id, actor: "user" }, "run.create", r.id, `session ${session.id} · subagent ${subagentId} · skill ${r.skillId} · ${r.mode}`);
      return r;
    });
    return Response.json({ run: { id: run.id, status: run.status, mode: run.mode } }, { status: 201 });
  } catch (e) {
    if (e instanceof BadValues) return Response.json({ error: e.message }, { status: 400 });
    return runErrorResponse(e);
  }
}
