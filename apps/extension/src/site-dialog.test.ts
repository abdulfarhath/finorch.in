// D-dialog1 (owner 16 Dec 2026, "Finorca presses OK"): the worker's decision on a site's native box, and its state.
import assert from "node:assert/strict";
import { test } from "node:test";
import { zClientFrame } from "@orchesh/shared";
import { DIALOG_WINDOW_MS, MAX_DIALOGS, createDialogGuard, dialogDecision, dialogNote } from "./site-dialog.ts";

const base = { runTab: true, held: false, approving: false, sinceActMs: 300 };

test("the decision table: kind x held gate x run tab x time since FINORCH's own act", () => {
  const kinds = ["alert", "confirm", "beforeunload", "prompt"] as const;
  for (const kind of kinds) {
    const own = kind === "prompt" ? "user" : "accept";
    assert.equal(dialogDecision({ ...base, kind }), own, `${kind}: right after our act, run tab, nothing held`);
    assert.equal(dialogDecision({ ...base, kind, runTab: false }), "leave", `${kind}: another tab is never ours`);
    assert.equal(dialogDecision({ ...base, kind, held: true }), "leave", `${kind}: R1, a gate / human step / pause is held`);
    assert.equal(dialogDecision({ ...base, kind, held: true, approving: true }), own, `${kind}: the worker's own approved click (the user's Yes)`);
    assert.equal(dialogDecision({ ...base, kind, sinceActMs: undefined }), "leave", `${kind}: no act of ours on this tab`);
    assert.equal(dialogDecision({ ...base, kind, sinceActMs: DIALOG_WINDOW_MS }), own, `${kind}: the window's last moment counts`);
    assert.equal(dialogDecision({ ...base, kind, sinceActMs: DIALOG_WINDOW_MS + 1 }), "leave", `${kind}: after the window it is the site's own, not our act's`);
    assert.equal(dialogDecision({ ...base, kind, sinceActMs: -5 }), "leave", `${kind}: a clock step backwards is no act`);
  }
  assert.equal(dialogDecision({ ...base, kind: "something_new" }), "leave", "an unknown kind is left alone");
  assert.equal(dialogDecision({ ...base, kind: "confirm", sinceActMs: 4000, windowMs: 3000 }), "leave", "the window is a parameter");
});

test("the note holds the kind, who answers and the message LENGTH, never the text (R2/R3); it fits the result frame", () => {
  const n = dialogNote("confirm", "Press OK to proceed!", "finorca");
  assert.deepEqual(n, { kind: "confirm", by: "finorca", len: 20 });
  assert.ok(!JSON.stringify(n).includes("Press OK"));
  assert.deepEqual(dialogNote("alert", undefined, "finorca"), { kind: "alert", by: "finorca", len: 0 });
  const frame = zClientFrame.parse({ t: "result", run_id: "r", seq: 1, ok: true, dialogs: [n] });
  assert.deepEqual(frame.t === "result" && frame.dialogs, [n]);
});

function guard(o: { now?: number; failAnswer?: boolean } = {}) {
  let now = o.now ?? 1_000;
  const answered: number[] = [];
  const g = createDialogGuard({
    answer: async (tabId) => { if (o.failAnswer) throw new Error("No dialog is showing"); answered.push(tabId); },
    now: () => now,
  });
  return { g, answered, tick: (ms: number) => void (now += ms) };
}
const free = { runTab: true, held: false, approving: false };

test("a confirm right after our click is answered OK once and told with the act's result", async () => {
  const { g, answered, tick } = guard();
  g.acted(7);
  tick(800);
  assert.equal(await g.opening(7, { type: "confirm", message: "Press OK to proceed!" }, free), "accept");
  assert.deepEqual(answered, [7]);
  assert.deepEqual(g.take(7), [{ kind: "confirm", by: "finorca", len: 20 }]);
  assert.equal(g.take(7), undefined, "taken once");
});

test("no own act, another tab, a held gate or a late box: nothing is pressed and nothing is noted", async () => {
  const { g, answered, tick } = guard();
  assert.equal(await g.opening(7, { type: "alert" }, free), "leave", "no act of ours yet");
  g.acted(7);
  assert.equal(await g.opening(7, { type: "alert" }, { ...free, runTab: false }), "leave");
  assert.equal(await g.opening(7, { type: "confirm" }, { ...free, held: true }), "leave");
  assert.equal(await g.opening(8, { type: "confirm" }, free), "leave", "the act was on tab 7");
  tick(DIALOG_WINDOW_MS + 1);
  assert.equal(await g.opening(7, { type: "confirm" }, free), "leave");
  assert.deepEqual(answered, []);
  assert.equal(g.take(7), undefined);
});

test("a prompt is never answered: it is noted for the user and wakes the act that waits on it", async () => {
  const { g, answered } = guard();
  g.acted(3);
  const w = g.prompted(3);
  let woke = false;
  void w.done.then(() => { woke = true; });
  assert.equal(await g.opening(3, { type: "prompt", message: "Your PIN?" }, free), "user");
  await Promise.resolve();
  assert.equal(woke, true);
  assert.deepEqual(answered, [], "nothing is typed or pressed for a prompt");
  assert.deepEqual(g.take(3), [{ kind: "prompt", by: "user", len: 9 }]);
});

test("a cancelled wait is not woken; an answer that fails (the box is already gone) notes nothing", async () => {
  const a = guard();
  a.g.acted(1);
  const w = a.g.prompted(1);
  w.cancel();
  let woke = false;
  void w.done.then(() => { woke = true; });
  await a.g.opening(1, { type: "prompt" }, free);
  await Promise.resolve();
  assert.equal(woke, false);
  const b = guard({ failAnswer: true });
  b.g.acted(1);
  assert.equal(await b.g.opening(1, { type: "alert" }, free), "leave");
  assert.equal(b.g.take(1), undefined);
});

test("a page that loops on alert() is cut at MAX_DIALOGS notes; the debugger hold ends with the window; clear forgets all", async () => {
  const { g, answered, tick } = guard();
  g.acted(2);
  for (let i = 0; i < MAX_DIALOGS + 3; i++) await g.opening(2, { type: "alert" }, free);
  assert.equal(answered.length, MAX_DIALOGS + 3, "each box is still answered (the page must not freeze)");
  assert.equal(g.take(2)?.length, MAX_DIALOGS);
  assert.equal(g.holdMs(), DIALOG_WINDOW_MS);
  tick(4000);
  assert.equal(g.holdMs(), DIALOG_WINDOW_MS - 4000);
  tick(DIALOG_WINDOW_MS);
  assert.equal(g.holdMs(), 0);
  g.acted(2);
  g.clear();
  assert.equal(g.holdMs(), 0);
  assert.equal(await g.opening(2, { type: "alert" }, free), "leave");
});
