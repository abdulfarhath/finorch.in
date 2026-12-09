/**
 * #5 WORKFLOWS: the engine with FAKE executors on the bench database (no browser, no model). Names only: a block may write
 * only its declared outputs, a changed definition is refused before the next block (R8), an ask_owner block waits and runs
 * again, a stop skips the rest.
 */
import "../../bench/harness/env";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq, sql, uuidv7, withUser, workflowRuns, type Tx } from "@orchesh/db";
import { benchDb, type BenchDb } from "../../bench/harness/db";
import { appDb } from "../db";
import { advance, resumeFromRun, retryBlock, setEngineDeps, stopWorkflowRun } from "./engine";
import { workflowStore } from "./store";
import type { BlockExecutor, Executors } from "./types";

let db: BenchDb;
let userId: string;
before(async () => {
  db = await benchDb();
  userId = uuidv7();
  await db.owner.execute(sql`insert into users (id, email, name, email_verified) values (${userId}, ${`u-${userId}@bench.test`}, 'T', true)`);
});
after(() => setEngineDeps(null));

const inTx = <T>(fn: (tx: Tx) => Promise<T>) => withUser(appDb(), userId, fn);
const ex = (run: BlockExecutor<never>["run"]): BlockExecutor<never> => ({ run });
const fake = (o: Partial<Record<keyof Executors, BlockExecutor<never>>>): Executors => {
  const nope = ex(async () => ({ kind: "ended", outcome: "failed", note: "unused" }));
  return { skill: nope, loop: nope, extract: nope, email: nope, http: nope, ...o } as unknown as Executors;
};
const extract = (id: string, from: string, as: string, o: Record<string, unknown> = {}) => ({ kind: "extract", id, label: `Extract ${as}`, from, as, inputs: {}, onFail: "stop", ...o });
const make = (blocks: unknown[], startValues: string[] = ["session.seed"]) =>
  inTx((tx) => workflowStore.create(tx, userId, { name: "T", definition: { blocks, startValues }, schedule: null } as never));
const startOnly = (workflowId: string, values: Record<string, string> = { "session.seed": "x1" }) =>
  inTx((tx) => workflowStore.start(tx, userId, workflowId, { trigger: "manual", values }));
const view = async (id: string) => (await inTx((tx) => workflowStore.run(tx, id)))!;
const deps = (executors: Executors) => setEngineDeps({ executors, now: () => new Date(), stopRuns: async () => undefined });

test("blocks pass values by name: block 2 reads what block 1 declared", async () => {
  const seen: string[] = [];
  deps(fake({
    extract: ex(async (_tx, _ctx, b, scope) => {
      const blk = b as unknown as { from: string; as: string };
      const v = await scope.get(blk.from);
      seen.push(`${blk.as}<-${v}`);
      await scope.put(blk.as, "T", `${v}+`);
      return { kind: "ended", outcome: "done" };
    }),
  }));
  const wf = await make([extract("b1", "session.seed", "session.a"), extract("b2", "session.a", "session.b")]);
  const v = await view((await startOnly(wf.workflowId)).workflowRunId);
  assert.equal(v.status, "done");
  assert.deepEqual(seen, ["session.a<-x1", "session.b<-x1+"]);
});

test("a block that writes a name it did not declare fails (the name is in the note, no value)", async () => {
  deps(fake({ extract: ex(async (_tx, _ctx, _b, scope) => { await scope.put("session.sneaky", "S", "secret-value"); return { kind: "ended", outcome: "done" }; }) }));
  const wf = await make([extract("b1", "session.seed", "session.a"), extract("b2", "session.a", "session.b")]);
  const v = await view((await startOnly(wf.workflowId)).workflowRunId);
  assert.equal(v.status, "failed");
  assert.deepEqual(v.blocks.map((b) => b.status), ["failed", "skipped"]);
  assert.match(v.blocks[0]!.note ?? "", /session\.sneaky/);
  assert.doesNotMatch(JSON.stringify(v), /secret-value/);
});

test("a block may read only the names it declares", async () => {
  deps(fake({ extract: ex(async (_tx, _ctx, _b, scope) => { await scope.get("session.other"); return { kind: "ended", outcome: "done" }; }) }));
  const wf = await make([extract("b1", "session.seed", "session.a")]);
  const v = await view((await startOnly(wf.workflowId)).workflowRunId);
  assert.equal(v.blocks[0]!.status, "failed");
  assert.match(v.blocks[0]!.note ?? "", /does not read session\.other/);
});

test("R8: a definition changed after signing is refused before the NEXT block, which never runs", async () => {
  let ran = 0;
  deps(fake({ extract: ex(async () => { ran++; return { kind: "ended", outcome: "done" }; }) }));
  const wait = { kind: "wait", id: "bw1", label: "Wait", minutes: 1, inputs: {}, onFail: "stop" };
  const wf = await make([wait, extract("b2", "session.seed", "session.b")]);
  const id = (await startOnly(wf.workflowId)).workflowRunId;
  assert.equal((await view(id)).status, "running", "the wait holds the run");
  await db.owner.execute(sql`update workflow_versions set definition = jsonb_set(definition, '{blocks,1,label}', '"Tampered"') where workflow_id = ${wf.workflowId}`);
  const status = await inTx((tx) => advance(tx, id, new Date(Date.now() + 5 * 60_000)));
  const v = await view(id);
  assert.equal(status, "failed");
  assert.equal(ran, 0, "block 2 did not run");
  assert.deepEqual(v.blocks.map((b) => b.status), ["failed", "skipped"]);
  assert.match(v.blocks[0]!.note ?? "", /did not pass its check/);
});

test("ask_owner holds the run (waiting_owner); the owner's answer runs the same block again", async () => {
  let calls = 0;
  deps(fake({ extract: ex(async () => (++calls === 1 ? { kind: "ask_owner", askId: uuidv7(), note: "Waiting for you." } : { kind: "ended", outcome: "done" })) }));
  const wf = await make([extract("b1", "session.seed", "session.a")]);
  const id = (await startOnly(wf.workflowId)).workflowRunId;
  let v = await view(id);
  assert.equal(v.status, "waiting_owner");
  assert.equal(v.blocks[0]!.status, "waiting_owner");
  assert.equal(await inTx((tx) => advance(tx, id)), "waiting_owner", "advance alone does not go past the question");
  assert.equal(await inTx((tx) => retryBlock(tx, id)), "done");
  v = await view(id);
  assert.equal(v.blocks[0]!.status, "done");
  assert.equal(calls, 2);
});

test("a stop ends the run, fails the going block as stopped and skips the rest", async () => {
  deps(fake({ extract: ex(async () => ({ kind: "started", runIds: [uuidv7()], note: "going" })) }));
  const wf = await make([extract("b1", "session.seed", "session.a"), extract("b2", "session.a", "session.b")]);
  const id = (await startOnly(wf.workflowId)).workflowRunId;
  assert.equal((await view(id)).status, "running");
  await inTx((tx) => stopWorkflowRun(tx, userId, id));
  const v = await view(id);
  assert.equal(v.status, "stopped");
  assert.deepEqual(v.blocks.map((b) => [b.status, b.outcome]), [["failed", "stopped"], ["skipped", "skipped"]]);
  const [row] = await db.owner.select().from(workflowRuns).where(eq(workflowRuns.id, id));
  assert.ok(row!.endedAt);
});

test("a start value the definition does not list is refused", async () => {
  deps(fake({}));
  const wf = await make([extract("b1", "session.seed", "session.a")]);
  await assert.rejects(startOnly(wf.workflowId, { "session.nope": "v" }), /not a start value/);
});

test("D-integ-review1 (M1): a hold (owed government Submit) waits for the owner whatever onFail; nothing re-runs the block", async () => {
  let runs = 0, finishes = 0;
  const kid = uuidv7();
  deps(fake({
    extract: {
      run: async () => { runs++; return { kind: "started", runIds: [kid] }; },
      finish: async () => { finishes++; return { hold: "The Submit is yours." }; },
    } as unknown as BlockExecutor<never>,
  }));
  const wf = await make([extract("b1", "session.seed", "session.a", { onFail: "continue" }), extract("b2", "session.a", "session.b", { onFail: "continue" })]);
  const id = (await startOnly(wf.workflowId)).workflowRunId;
  assert.equal(await inTx((tx) => resumeFromRun(tx, id)), "waiting_owner");
  let v = await view(id);
  assert.equal(v.status, "waiting_owner");
  assert.deepEqual(v.blocks.map((b) => b.status), ["waiting_owner", "pending"], "onFail continue never steps past a hold");
  assert.equal(v.blocks[0]!.note, "The Submit is yours.");
  assert.deepEqual(v.blocks[0]!.runIds, [kid], "the block keeps its run ids");
  assert.equal(v.blocks[0]!.held, true);
  assert.equal(await inTx((tx) => retryBlock(tx, id)), "waiting_owner", "the stranded-ask re-drive never starts a held skill block again");
  assert.equal(await inTx((tx) => advance(tx, id)), "waiting_owner");
  assert.equal(runs, 1, "one run only");
  assert.equal(finishes, 1);
  await inTx((tx) => stopWorkflowRun(tx, userId, id));
  v = await view(id);
  assert.equal(v.status, "stopped", "the owner may stop it");
  assert.deepEqual(v.blocks.map((b) => b.status), ["failed", "skipped"]);
});
