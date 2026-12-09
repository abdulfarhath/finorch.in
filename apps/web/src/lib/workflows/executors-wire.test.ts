/** H1: the wired executors live on globalThis, so the Next server actions and server.ts (separate module copies) see the same ones. */
import "../../bench/harness/env";
import assert from "node:assert/strict";
import { test } from "node:test";
import { realExecutors, wireExecutors } from "./executors";
import type { Executors } from "./types";

test("wireExecutors changes the executors that globalThis holds (one set for every module copy)", () => {
  const held = (globalThis as unknown as { finorchWorkflowExecutors?: Executors }).finorchWorkflowExecutors;
  assert.equal(held, realExecutors, "the exported set is the one on globalThis");
  const loop = { run: async () => ({ kind: "ended" as const, outcome: "done" as const }) };
  const before = realExecutors.loop;
  wireExecutors({ loop: loop as never });
  assert.equal(held!.loop, loop as never, "a copy that reads globalThis sees the wired loop");
  wireExecutors({ loop: before });
});

test("D-integ-wf: the default loop and extract executors are the real ones (listloop driver, sheet reader), not stubs", async () => {
  const { loopExecutor } = await import("./loop");
  const { extractExecutor } = await import("./extract");
  assert.equal(realExecutors.loop, loopExecutor);
  assert.equal(realExecutors.extract, extractExecutor);
  assert.equal(typeof realExecutors.loop.finish, "function", "a loop resumes row by row");
});
