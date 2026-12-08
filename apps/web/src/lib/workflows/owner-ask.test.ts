/** D-wf10: the SQL the ask code sends (no database): row locks and their order. Behaviour: bench/scenarios/workflow-resume.bench.ts. */
import "../../bench/harness/env";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Tx } from "@orchesh/db";
import { drizzle } from "drizzle-orm/pg-proxy";
import { answerOwnerAskLocked } from "./owner-ask";
import { gateTargets } from "./targets";
import type { WorkflowCtx } from "./types";

const U = "0190a000-0000-7000-8000-000000000001";
const ctx: WorkflowCtx = { userId: U, workflowId: "0190a000-0000-7000-8000-000000000002", workflowRunId: "0190a000-0000-7000-8000-000000000003", sessionId: "s", chatId: null, free: true };

function fake(log: string[]) {
  return drizzle(async (q) => {
    log.push(q);
    if (/from "workflows"/.test(q)) return { rows: [["0190a000-0000-7000-8000-000000000002", false]] };
    if (/^insert into/.test(q)) return { rows: [["0190a000-0000-7000-8000-0000000000aa"]] };
    return { rows: [] };
  }) as unknown as Tx;
}

test("the link to another run's card is read FOR UPDATE (the card row is locked, its run must still wait)", async () => {
  const log: string[] = [];
  const tx = fake(log);
  const t = { hash: "h1", show: "a@example.com" };
  await gateTargets(tx, ctx, { id: "b1", label: "Mail" }, "email", [t], { verdicts: async () => new Map(), postCard: async () => undefined } as never);
  const via = log.find((q) => /"via_ask_id" is null/.test(q) && /^select/.test(q));
  assert.ok(via, log.join("\n"));
  assert.match(via!, /for update of "workflow_asks"/i);
  assert.match(via!, /workflow_runs r where r\.id = "workflow_asks"\."workflow_run_id" and r\.status = 'waiting_owner'/, "the run-still-waits check is in the same locked read");
  // The new link / card is a NEW row (delete + insert), never an upsert that keeps the old id.
  assert.ok(log.some((q) => /^delete from "workflow_asks"/.test(q)));
  assert.ok(!log.some((q) => /on conflict/i.test(q)));
});

test("the answer locks the workflow's run rows (ordered by id) BEFORE it updates any ask (one lock order with stop / end)", async () => {
  const log: string[] = [];
  const tx = fake(log);
  assert.equal(await answerOwnerAskLocked(tx, U, "0190a000-0000-7000-8000-0000000000bb", true), null);
  const lock = log.findIndex((q) => /from workflow_runs r/.test(q) && /for update of r/.test(q));
  const upd = log.findIndex((q) => /^update "workflow_asks"/.test(q));
  assert.ok(lock >= 0 && upd >= 0, log.join("\n"));
  assert.ok(lock < upd, "run lock first, ask update after");
  assert.match(log[lock]!, /order by r\.id/);
});
