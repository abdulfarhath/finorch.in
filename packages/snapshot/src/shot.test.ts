import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyBlack } from "./shot.ts";

// Lean tab: the lossy (JPEG) check keeps the box dark, and ignores only the edge bleed.
test("lean tab: lossy mode tolerates edge bleed but not a lit box", () => {
  const W = 40, H = 40;
  const mk = (fill: number) => { const px = new Uint8Array(W * H * 4); for (let i = 0; i < W * H; i++) { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = fill; px[i * 4 + 3] = 255; } return px; };
  const px = mk(255);
  for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) { const edge = x < 12 || x > 27 || y < 12 || y > 27; const v = edge ? 30 : 2; const k = (y * W + x) * 4; px[k] = px[k + 1] = px[k + 2] = v; }
  assert.equal(verifyBlack(px, W, H, [[10, 10, 20, 20]], 1).ok, false, "the exact check refuses the bleed");
  assert.equal(verifyBlack(px, W, H, [[10, 10, 20, 20]], 1, { inset: 3, max: 48 }).ok, true);
  assert.equal(verifyBlack(mk(255), W, H, [[10, 10, 20, 20]], 1, { inset: 3, max: 48 }).ok, false, "a white box is never black");
  assert.equal(verifyBlack(mk(120), W, H, [[10, 10, 20, 20]], 1, { inset: 3, max: 48 }).ok, false, "grey text through a thin cover is refused");
});
