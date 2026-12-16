// D-dialog1 (owner 16 Dec 2026, "Finorca presses OK"): the server's words for a site's own box after FINORCH's act.
import assert from "node:assert/strict";
import { test } from "node:test";
import { guardTrail } from "@orchesh/db";
import { NO_SNAPSHOT, zExecFailure } from "./frames";
import { dialogExplorerNote, dialogTrail, PROMPT_INTENT, PROMPT_LINES, PROMPT_PAUSE, promptLeft } from "./site-dialog";

test("each box is one step-log row (run_trail DIALOG) that passes the trail's value guard; never the box's text", () => {
  const rows = dialogTrail([{ kind: "confirm", by: "finorca", len: 20 }, { kind: "prompt", by: "user", len: 9 }], "s3");
  assert.equal(rows.length, 2);
  for (const r of rows) {
    const g = guardTrail(r); // throws on anything value-like
    assert.equal(g.action, "DIALOG");
    assert.equal(g.valueName, null);
    assert.equal(g.targetLabel, null);
    assert.equal(g.stepId, "s3");
  }
  assert.equal(rows[0]!.outcome, "ok");
  assert.match(rows[0]!.repairNote!, /FINORCH pressed OK on the site's confirm box/);
  assert.match(rows[0]!.repairNote!, /message 20 chars/);
  assert.equal(rows[1]!.outcome, "human");
  assert.match(rows[1]!.repairNote!, /left for the user/);
  assert.deepEqual(dialogTrail(undefined, null), []);
});

test("the explorer gets one plain note when FINORCH pressed OK; none for a prompt left to the user", () => {
  assert.match(dialogExplorerNote([{ kind: "alert", by: "finorca", len: 3 }, { kind: "confirm", by: "finorca", len: 4 }]) ?? "", /message box and confirm box; FINORCH already pressed OK/);
  assert.equal(dialogExplorerNote([{ kind: "prompt", by: "user", len: 3 }]), undefined);
  assert.equal(dialogExplorerNote(undefined), undefined);
  assert.equal(promptLeft([{ kind: "prompt", by: "user", len: 3 }]), true);
  assert.equal(promptLeft([{ kind: "confirm", by: "finorca", len: 3 }]), false);
});

test("a prompt is a hand-off in plain words: the intent fits the stuck frame; no snapshot follows a `dialog` result", () => {
  assert.ok(PROMPT_INTENT.length <= 120);
  assert.ok(PROMPT_LINES.every((l) => !/session\.|\{|\}/.test(l)));
  assert.match(PROMPT_PAUSE, /press resume/i);
  assert.equal(zExecFailure.safeParse("dialog").success, true);
  assert.equal(NO_SNAPSHOT.has("dialog"), true);
});
