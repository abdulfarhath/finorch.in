// Panel feature 6: Take control / Hand back in the executor path. While the user has control every way the worker
// can touch the tab is refused; after a hand back no act runs until a fresh look of the tab went to the server.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { actGate, controlRefusal, handBack, handBackVerdict, lookSent, userHasControl, type InputPath } from "./control.ts";
import { cdpDecision } from "./cdp-input.ts";

const RUN = "00000000-0000-4000-8000-000000000006";
const SIG = "0123456789abcdef";
const OPS = ["CLICK", "TYPE", "SELECT", "UPLOAD", "DRAG", "SCROLL", "OPEN", "WAIT"] as const;

test("while the user has control: every input path is refused, for this run only", () => {
  const taken = { runId: RUN, phase: "taken_over" as const };
  const paths: InputPath[] = ["do", "approve_click", "secret_fill", "extract_next", "cdp", "auto_continue"];
  for (const p of paths) assert.equal(controlRefusal(taken, RUN, p), "taken_over", p);
  for (const p of paths) assert.equal(controlRefusal({ runId: RUN, phase: "running" }, RUN, p), undefined, `${p} after hand back`);
  assert.equal(controlRefusal(taken, "another-run", "do"), undefined, "another run's view holds nothing here");
  assert.equal(userHasControl(undefined, RUN), false);
});

test("while the user has control: a do of every op is refused, nothing runs and no snapshot leaves", () => {
  for (const op of OPS) {
    const g = actGate({ held: "taken_over", handBack: undefined, runId: RUN, act: { op, target_id: 3 }, x: { epoch: 1 } });
    assert.deepEqual(g, { run: false, failure: "taken_over", snapshot: false }, op);
  }
});

test("while the user has control: trusted (CDP) input is held for every op; only the worker's own approved click may pass", () => {
  for (const op of ["move", "press", "text", "enter"] as const) assert.equal(cdpDecision({ held: true, approved: false, approving: false, op }), "held", op);
});

test("hand back: no act runs before a fresh look; a WAIT look is allowed and arms the guard", () => {
  let h = handBack(RUN);
  const before = actGate({ held: undefined, handBack: h, runId: RUN, act: { op: "TYPE", target_id: 4 }, x: { epoch: 9, page_sig: SIG } });
  assert.deepEqual(before, { run: false, failure: "stale_target", snapshot: true }, "an act made before the hand back: nothing runs, a fresh snapshot follows");
  for (const op of ["OPEN", "SCROLL"]) assert.equal(actGate({ held: undefined, handBack: h, runId: RUN, act: { op }, x: null }).run, false, op);
  const wait = actGate({ held: undefined, handBack: h, runId: RUN, act: { op: "WAIT" }, x: {} });
  assert.deepEqual(wait, { run: true, next: h }, "a look is allowed; the guard stays until its snapshot is sent");
  h = lookSent(h, RUN, 12, SIG)!;
  assert.deepEqual(h, { runId: RUN, look: "armed", epoch: 12, sig: SIG });
});

test("hand back: only an act made on the fresh look runs; then the guard is done", () => {
  const h = lookSent(handBack(RUN), RUN, 12, SIG)!;
  assert.equal(handBackVerdict(h, RUN, { op: "CLICK", target_id: 2 }, { epoch: 11 }).go, false, "an older look's act");
  assert.equal(handBackVerdict(h, RUN, { op: "CLICK", target_id: 2 }, { epoch: 12, page_sig: "fedcba9876543210" }).go, false, "same epoch, another page");
  assert.equal(handBackVerdict(h, RUN, { op: "CLICK", target_id: 2 }, undefined as never).go, false, "no look named");
  assert.deepEqual(handBackVerdict(h, RUN, { op: "CLICK", target_id: 2 }, { epoch: 12, page_sig: SIG }), { go: true, next: undefined });
  assert.deepEqual(handBackVerdict(h, RUN, { op: "OPEN" }, {}), { go: true, next: undefined }, "an OPEN after the server saw the fresh look");
  assert.deepEqual(handBackVerdict(undefined, RUN, { op: "CLICK", target_id: 2 }, { epoch: 1 }), { go: true, next: undefined }, "no hand back: no guard");
  assert.deepEqual(handBackVerdict(h, "another-run", { op: "CLICK", target_id: 2 }, { epoch: 1 }), { go: true, next: undefined }, "another run's guard is dropped");
});

test("a second snapshot does not move an armed guard; a guard of another run is left alone", () => {
  const h = lookSent(handBack(RUN), RUN, 12, SIG)!;
  assert.equal(lookSent(h, RUN, 13, SIG), h);
  const other = handBack("another-run");
  assert.equal(lookSent(other, RUN, 5, SIG), other);
  assert.equal(lookSent(undefined, RUN, 5, SIG), undefined);
});

// The worker (background.ts) cannot load outside Chrome: its wiring is checked in the source, as for the panel.
const bg = readFileSync(new URL("./background.ts", import.meta.url), "utf8");
const body = (head: RegExp) => {
  const i = bg.search(head);
  assert.ok(i >= 0, `${head} is in background.ts`);
  const end = bg.indexOf("\n}\n", i);
  return bg.slice(i, end);
};

test("the worker refuses in every path while the user has control and re-reads the tab after a hand back", () => {
  assert.match(body(/async function heldBy\(/), /taken_over/, "do: held (no act, no snapshot)");
  assert.match(body(/async function onCdp\(/), /heldBy\(/, "trusted input: held");
  assert.match(body(/async function onApproveClick\(/), /controlRefusal\([^;]{0,80}"approve_click"\)/);
  assert.match(body(/async function onSecretFill\(/), /controlRefusal\([^;]{0,80}"secret_fill"\)/);
  assert.match(bg, /controlRefusal\([^;]{0,80}"extract_next"\)/);
  assert.match(body(/function startAutoWatch\(/), /controlRefusal\([^;]{0,80}"auto_continue"\)/);
  assert.match(body(/async function runDo\(/), /actGate\(/, "do: the look guard after a hand back");
  assert.match(body(/async function afterSnapshot\(/), /lookSent\(/, "a sent snapshot is the fresh look");
  assert.match(body(/async function onUserControl\(/), /handBack\(runId\)/, "the app's hand back arms the guard");
  assert.match(bg, /if \(msg\.t === "resume"\) \{[\s\S]{0,300}setHandBack\(handBack\(runId\)\)/, "the panel's hand back arms the guard");
  assert.match(bg, /if \(msg\.t === "take_over"\) \{[\s\S]{0,200}abortStep\(runId\)/, "Take control stops the act in flight");
  assert.match(bg, /msg\.t === "user_control"/, "the app's take control reaches the worker");
});
