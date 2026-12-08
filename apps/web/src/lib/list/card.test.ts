import assert from "node:assert/strict";
import { test } from "node:test";
import { listButtons, nextAskKey, resultHref, type ListCardFacts } from "./card";

const f = (o: Partial<ListCardFacts>): ListCardFacts => ({ status: "ready", wantsNext: false, ended: 0, resumable: false, counts: { queued: 3, running: 0, done: 0, failed: 0, needs_you: 0 }, ...o });
const ID = "0193a6f4-0000-7000-8000-000000000001";

test("list card: one main button per state; start carries stopOnFail only on the strict button", () => {
  for (const s of ["ready", "running", "paused", "stopped", "done"] as const) {
    assert.ok(listButtons(ID, f({ status: s })).filter((b) => b.primary).length <= 1, s);
  }
  const ready = listButtons(ID, f({}));
  assert.deepEqual(ready.map((b) => b.label), ["start", "startStrict", "cancel"]);
  assert.deepEqual(ready[1]!.action, { type: "list_start", listId: ID, stopOnFail: true });
  assert.deepEqual(listButtons(ID, f({ status: "running" })).map((b) => b.label), ["pause", "stop"]);
  assert.deepEqual(listButtons(ID, f({ status: "stopped", counts: { queued: 0, running: 0, done: 2, failed: 1, needs_you: 0 } })), []);
  assert.deepEqual(listButtons(ID, f({ status: "done" })), []);
  // review L4: a cancelled list (stopped, never started) shows no [Resume]; a list stopped mid-way with rows left does.
  assert.deepEqual(listButtons(ID, f({ status: "stopped", resumable: false })), []);
  assert.deepEqual(listButtons(ID, f({ status: "stopped", resumable: true })).map((b) => b.label), ["resume"]);
});

test("list card: the next-row ask is keyed by rows ended (one ask per row end); the CSV link once a row ended", () => {
  assert.equal(nextAskKey(ID, f({ status: "running", wantsNext: false })), null);
  assert.equal(nextAskKey(ID, f({ status: "running", wantsNext: true, ended: 2 })), `${ID}:2`);
  assert.equal(resultHref(ID, f({ ended: 0 })), null);
  assert.equal(resultHref(ID, f({ ended: 1 })), `/api/lists/${ID}/result`);
});
