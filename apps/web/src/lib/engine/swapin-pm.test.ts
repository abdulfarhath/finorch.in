/**
 * Feature #12 (review 3 LOW-3, review 4 LOW-2): a replay step that types `session.username` with a password manager
 * connected. `loginUser` null (the manager gave no one account) = asked (missing_data), never another value typed;
 * a string = that user name typed, with no vault read.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { Tx } from "@orchesh/db";
import type { Act, Fieldmap, RecipeStep } from "@orchesh/shared";
import { SwapInError, buildDo } from "./swapin";

let reads = 0;
const noTx = new Proxy({}, { get: () => { reads += 1; throw new Error("no database read expected"); } }) as unknown as Tx;
const step = { id: "s1", op: "TYPE", value: "session.username", target: { label: ["Username"] } } as unknown as RecipeStep;
const act = { op: "TYPE", reason: "fill the user name", target_id: 3, bind: "session.username" } as unknown as Act;
const fieldmap = { "session.username": { label: "Username" } } as unknown as Fieldmap;

test("swapin: a manager with no one account asks (missing_data), never types something else", async () => {
  reads = 0;
  await assert.rejects(buildDo(noTx, { runId: "r1", step, loginUser: null }, act, fieldmap), (e) => e instanceof SwapInError && e.failure === "missing_data");
  assert.equal(reads, 0, "the vault (a profile user name for every site) is not even read");
});

test("swapin: the manager's user name is typed as the value, with no vault read", async () => {
  reads = 0;
  const out = await buildDo(noTx, { runId: "r1", step, loginUser: "sim_user" }, act, fieldmap);
  assert.equal(reads, 0);
  assert.equal(out.extra.value, "sim_user");
  assert.equal("value" in (out.frame as { act: object }).act, false, "the value rides only in the extra, never in the act");
});
