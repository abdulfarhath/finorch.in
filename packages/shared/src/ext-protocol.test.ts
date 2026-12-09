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
