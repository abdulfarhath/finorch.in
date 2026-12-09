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
