import assert from "node:assert/strict";
import { test } from "node:test";
import { WS_MAX_PAYLOAD, SHOT_PNG_MAX_CHARS, WS_SAFE_FRAME_BYTES, withinFrameLimit, zShot } from "./ext-protocol.ts";

const frame = (pngChars: number) => ({ t: "snapshot", snapshot: { els: new Array(50).fill("x") }, shot: { png: "A".repeat(pngChars) } });

test("M5: a frame with a small shot is sent as is", () => {
  const f = frame(1000);
  assert.equal(withinFrameLimit(f), f);
});

test("M5: a frame whose shot would pass the safe size loses the shot and keeps the rest", () => {
  const f = frame(WS_SAFE_FRAME_BYTES);
  const out = withinFrameLimit(f);
  assert.equal("shot" in out, false);
  assert.deepEqual(out.snapshot, f.snapshot);
  assert.ok(JSON.stringify(out).length < WS_MAX_PAYLOAD);
});

test("M5: multi-byte text is counted in bytes, not characters", () => {
  const f = { t: "snapshot", name: "é".repeat(1000), shot: { png: "A" } };
  assert.equal("shot" in withinFrameLimit(f, 1500), false);
  assert.equal("shot" in withinFrameLimit({ ...f, name: "e".repeat(1000) }, 1500), true);
});

test("M5: the worst frame the schema admits (png at its max) is still below the server limit", () => {
  const max = 3_000_000;
  assert.ok(max + 2_000_000 < WS_MAX_PAYLOAD);
  assert.equal(zShot.safeParse({ png: "A".repeat(max + 1), w: 1, h: 1, dpr: 1, rects: [], masked_ids: [], epoch: 0, page_sig: "0".repeat(16) }).success, false);
});

test("L-a: a shot whose png the server would refuse (over SHOT_PNG_MAX_CHARS) is dropped by the extension even when the frame fits", () => {
  const ok = frame(SHOT_PNG_MAX_CHARS);
  assert.equal(withinFrameLimit(ok), ok);
  const f = frame(SHOT_PNG_MAX_CHARS + 1);
  assert.ok(JSON.stringify(f).length < WS_SAFE_FRAME_BYTES, "the frame itself is under the frame limit");
  assert.equal("shot" in withinFrameLimit(f), false);
});

test("review LOW-1: a shot downscaled on a wide screen (ratio ~0.41) is a valid frame", () => {
  // 3840 px wide window at 100%: the worker scales by 1568/3840 = 0.408, and sends that ratio with the boxes.
  const shot = { png: "AAAA", w: 1568, h: 882, dpr: 1568 / 3840, rects: [[0, 0, 10, 10]], masked_ids: [1], epoch: 0, page_sig: "0".repeat(16) };
  assert.equal(zShot.safeParse(shot).success, true);
  assert.equal(zShot.safeParse({ ...shot, dpr: 0 }).success, false, "a zero ratio is still refused");
});
