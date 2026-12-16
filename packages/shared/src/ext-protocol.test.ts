import assert from "node:assert/strict";
import { test } from "node:test";

// Lean tab: a JPEG shot is held to its own, lower cap.
import { SHOT_JPEG_MAX_CHARS, SHOT_PNG_MAX_CHARS, withinFrameLimit as wfl } from "./ext-protocol.ts";
test("lean tab: a JPEG over SHOT_JPEG_MAX_CHARS is dropped from the frame, a PNG of that size is not", () => {
  const big = "A".repeat(SHOT_JPEG_MAX_CHARS + 1);
  assert.equal("shot" in wfl({ t: "snapshot", shot: { png: big, fmt: "jpeg" } }), false);
  assert.equal("shot" in wfl({ t: "snapshot", shot: { png: big } }), true);
  assert.ok(SHOT_JPEG_MAX_CHARS < SHOT_PNG_MAX_CHARS);
  assert.equal("shot" in wfl({ t: "snapshot", shot: { png: "A".repeat(1000), fmt: "jpeg" } }), true);
});

test("never-stuck: factVersion is order- and case-free and tells lists apart", async () => {
  const { factVersion, zServerFrame, zClientFrame } = await import("./ext-protocol.ts");
  assert.equal(factVersion(["b.test", "A.test"]), factVersion(["a.test", "b.test"]));
  assert.notEqual(factVersion(["a.test"]), factVersion(["a.test", "b.test"]));
  assert.match(factVersion([]), /^[0-9a-f]{8}$/);
  assert.ok(zServerFrame.safeParse({ t: "state_changed", run_id: "r", seq: 1, facts: ["allowlist", "phase"], phase: "running" }).success);
  assert.ok(!zServerFrame.safeParse({ t: "state_changed", run_id: "r", seq: 1, facts: [] }).success);
  const r = zClientFrame.parse({ t: "result", run_id: "r", seq: 1, ok: false, failure: "open_not_allowed", ver: "zz" });
  assert.equal((r as { ver?: string }).ver, undefined, "a bad version parses to absent");
});

test("D-dialog1: result and approved carry the site's boxes (kind, who, length); a bad list or a text field parses to absent", async () => {
  const { zClientFrame } = await import("./ext-protocol.ts");
  const box = { kind: "confirm", by: "finorca", len: 20 };
  const r = zClientFrame.parse({ t: "result", run_id: "r", seq: 1, ok: true, dialogs: [box] });
  assert.deepEqual(r.t === "result" && r.dialogs, [box]);
  const a = zClientFrame.parse({ t: "approved", run_id: "r", seq: 2, ok: true, dialogs: [{ kind: "beforeunload", by: "finorca", len: 0 }] });
  assert.equal(a.t === "approved" && a.dialogs?.[0]?.kind, "beforeunload");
  const p = zClientFrame.parse({ t: "result", run_id: "r", seq: 3, ok: false, failure: "dialog", dialogs: [{ kind: "prompt", by: "user", len: 9 }] });
  assert.equal(p.t === "result" && p.failure, "dialog");
  // The box's message never rides along: a frame that tried is still read, without its boxes (a note never costs the frame).
  const leak = zClientFrame.parse({ t: "result", run_id: "r", seq: 4, ok: true, dialogs: [{ ...box, message: "PAN ABCDE1234F" }] });
  assert.equal(leak.t === "result" && leak.dialogs, undefined);
  for (const bad of [[], [{ kind: "print", by: "finorca", len: 1 }], Array(5).fill(box), [{ ...box, by: "site" }]]) {
    const f = zClientFrame.parse({ t: "result", run_id: "r", seq: 5, ok: true, dialogs: bad });
    assert.equal(f.t === "result" && f.dialogs, undefined, JSON.stringify(bad).slice(0, 60));
  }
  const old = zClientFrame.parse({ t: "result", run_id: "r", seq: 6, ok: true });
  assert.equal(old.t === "result" && old.dialogs, undefined, "an older extension sends none");
});
