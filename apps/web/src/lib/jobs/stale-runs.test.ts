/**
 * CORE2-5 A3: the stale-run reaper ends only runs that should be moving (queued, running) and have no
 * socket. A run that waits for a person (waiting_human, paused, needs_repair) is never reaped: with one active run per
 * chat, a waiting run in chat A has no socket while chat B's run holds the browser (A2), and it must still be there
 * when the user comes back to chat A.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ENUMS } from "@orchesh/shared";
import { REAP_STATUSES } from "./stale-status";

test("A3 + D-rev20: the reaper skips waiting_human, paused, needs_repair and ready_to_submit (WAIT_APPROVE)", () => {
  for (const s of ["waiting_human", "paused", "needs_repair", "ready_to_submit"]) assert.equal((REAP_STATUSES as readonly string[]).includes(s), false, s);
});

test("A3: the reaper still ends a lost queued / running run, and never a finished one", () => {
  assert.deepEqual([...REAP_STATUSES].sort(), ["queued", "running"]);
  for (const s of REAP_STATUSES) assert.ok((ENUMS.runStatus as readonly string[]).includes(s));
});
