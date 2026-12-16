// Q6 rows (extension side): iframe-box-masked, rerender-race-no-send, focused-secret-no-screenshot, plus the pure rules.
import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyBlack } from "@orchesh/snapshot";
import { VISION_FIELDS, boxes } from "./mask.ts";
import { captureMasked, inTime, scaledShot, secretFocus, shotAllowed, sameBoxes, type Box, type VisionIo } from "./vision.ts";

// ── a fake page: elements that answer getClientRects, a document that answers the selector ──
type Fake = { tag: string; rect: [number, number, number, number]; isConnected: boolean; getClientRects(): DOMRect[]; shadowRoot: null };
const el = (tag: string, rect: [number, number, number, number]): Fake => ({
  tag, rect, isConnected: true, shadowRoot: null,
  getClientRects: () => [{ left: rect[0], top: rect[1], width: rect[2], height: rect[3], right: rect[0] + rect[2], bottom: rect[1] + rect[3] } as DOMRect],
});
function page(els: Fake[]) {
  const g = globalThis as unknown as Record<string, unknown>;
  g.innerHeight = 800; g.innerWidth = 1200;
  g.document = {
    querySelectorAll: (sel: string) => (sel === VISION_FIELDS ? els : []),
    createRange: () => ({ selectNodeContents() {}, getClientRects: () => [] }),
    body: { nodeType: 1, childNodes: [], shadowRoot: null },
  };
}

test("iframe-box-masked: a cross-origin iframe is covered by its whole box, as are canvas and every input", () => {
  page([el("iframe", [100, 100, 400, 300]), el("canvas", [10, 10, 50, 50]), el("input", [600, 20, 200, 30]), el("textarea", [600, 80, 200, 90])]);
  const b = boxes([], true);
  const covers = (x: number, y: number, w: number, h: number) => b.some(([bx, by, bw, bh]) => bx <= x && by <= y && bx + bw >= x + w && by + bh >= y + h);
  assert.ok(covers(100, 100, 400, 300), "the whole iframe");
  assert.ok(covers(10, 10, 50, 50), "the canvas (a drawn input)");
  assert.ok(covers(600, 20, 200, 30) && covers(600, 80, 200, 90), "inputs and textareas");
  assert.match(VISION_FIELDS, /iframe/);
  assert.match(VISION_FIELDS, /canvas/);
  assert.match(VISION_FIELDS, /contenteditable/);
  assert.match(VISION_FIELDS, /select/);
  assert.match(VISION_FIELDS, /checkbox|input:not\(\[type=hidden/, "every input type but hidden and buttons");
});

// ── the orchestration with fakes ──
function io(o: { focus?: "secret" | "frame" | "none"; first: Box[]; after?: Box[][]; pixelsBlack?: boolean }): VisionIo<string> & { log: string[] } {
  const log: string[] = [];
  const after = [...(o.after ?? [])];
  let n = 0;
  return {
    log,
    focus: async () => o.focus ?? "none",
    draw: async () => { log.push("draw"); n++; return o.first; },
    probe: async () => after.shift() ?? o.first,
    remove: async () => { log.push("remove"); },
    capture: async () => { log.push("capture"); return `img${n}`; },
    verify: async () => o.pixelsBlack ?? true,
  };
}
const B: Box[] = [[10, 10, 100, 20]];

test("focused-secret-no-screenshot: no layer drawn and nothing captured while a password / card field or a frame has the focus", async () => {
  for (const focus of ["secret", "frame"] as const) {
    const i = io({ focus, first: B });
    const r = await captureMasked(i);
    assert.deepEqual(r, { ok: false, reason: "focused_secret" });
    assert.deepEqual(i.log, [], "not even drawn");
  }
  assert.equal(secretFocus({ tag: "input", type: "password" }), true);
  assert.equal(secretFocus({ tag: "input", type: "text", autocomplete: "cc-number" }), true);
  // Owner decision 8 Dec 2026: no word lists. A one-time-code box is known by its autocomplete token or a pin-like numeric shape, not by its name.
  assert.equal(secretFocus({ tag: "input", type: "text", autocomplete: "one-time-code" }), true);
  assert.equal(secretFocus({ tag: "input", type: "text", inputmode: "numeric", maxlength: "6" }), true);
  assert.equal(secretFocus({ tag: "input", type: "text", inputmode: "numeric", maxlength: "30" }), false);
  assert.equal(secretFocus({ tag: "iframe" }), true, "a frame hides its own focus");
  assert.equal(secretFocus({ tag: "input", type: "text", autocomplete: "off" }), false);
});

test("rerender-race-no-send: boxes that moved or appeared after the capture drop the image; one more try; then nothing", async () => {
  const moved: Box[] = [[10, 40, 100, 20]];
  const extra: Box[] = [...B, [200, 10, 50, 20]];
  // moved once, stable the second time: captured twice, the second image is the one returned
  const a = io({ first: B, after: [moved, B] });
  const ra = await captureMasked(a);
  assert.equal(ra.ok, true);
  assert.deepEqual(a.log.filter((x) => x === "capture").length, 2);
  if (ra.ok) assert.equal(ra.img, "img2");
  // a new box appeared both times: no screenshot
  const b = io({ first: B, after: [extra, extra] });
  assert.deepEqual(await captureMasked(b), { ok: false, reason: "moved" });
  assert.equal(b.log.at(-1), "remove", "the layer is always taken down");
  assert.equal(sameBoxes(B, B), true);
  assert.equal(sameBoxes(B, moved), false);
});

test("a box that is not black in the image: no screenshot (the check is on the pixels)", async () => {
  assert.deepEqual(await captureMasked(io({ first: B, pixelsBlack: false })), { ok: false, reason: "not_black" });
  const w = 40, h = 40;
  const px = new Uint8Array(w * h * 4).fill(255);
  assert.equal(verifyBlack(px, w, h, [[5, 5, 20, 20]], 1).ok, false, "white is not black");
  for (let y = 5; y < 25; y++) for (let x = 5; x < 25; x++) { const o = (y * w + x) * 4; px[o] = px[o + 1] = px[o + 2] = 0; }
  assert.equal(verifyBlack(px, w, h, [[5, 5, 20, 20]], 1).ok, true);
  assert.equal(verifyBlack(px, w, h, [[5, 5, 30, 30]], 1).ok, false, "a box larger than the black part");
});

test("NEW-3: gate first: a gate page or a fill-first page takes no screenshot", () => {
  assert.equal(shotAllowed({ gates: [], fillFirst: false }), true);
  assert.equal(shotAllowed({ gates: [{ kind: "CAPTCHA" }], fillFirst: false }), false);
  assert.equal(shotAllowed({ gates: [], fillFirst: true }), false);
});

test("L-a: a big capture is scaled to the longest edge 1568 and the pixel ratio follows", () => {
  assert.deepEqual(scaledShot(1200, 800, 1), { w: 1200, h: 800, dpr: 1, scale: 1 });
  const s = scaledShot(3136, 2000, 2);
  assert.equal(s.w, 1568);
  assert.equal(s.h, 1000);
  assert.equal(s.dpr, 1);
  assert.ok(s.w / s.dpr === 1568, "css width = image width / dpr is unchanged");
});

// Lean tab: the JPEG path. The boxes are painted black onto the picture before it is encoded, and a dark unmasked field fails the check.
import { JPEG_BLACK, paintBoxes } from "./vision.ts";
test("lean tab: paintBoxes fills every box (scaled by the picture's pixel ratio) with black", () => {
  const fills: unknown[][] = [];
  const g = { fillStyle: "", fillRect: (...a: number[]) => { fills.push(a); } };
  paintBoxes(g, [[10, 20, 30, 8], [0, 0, 5, 5]], 0.5);
  assert.equal(g.fillStyle, "#000");
  assert.deepEqual(fills, [[5, 10, 16, 5], [0, 0, 4, 4]]);
});

test("lean tab: a dark-theme field whose mask did not render is refused by the JPEG check; a black box passes", () => {
  const W = 120, H = 60;
  const fill = (v: [number, number, number]) => { const px = new Uint8Array(W * H * 4); for (let i = 0; i < W * H; i++) { px[i * 4] = v[0]; px[i * 4 + 1] = v[1]; px[i * 4 + 2] = v[2]; px[i * 4 + 3] = 255; } return px; };
  const rects: [number, number, number, number][] = [[10, 10, 100, 30]];
  assert.equal(verifyBlack(fill([32, 33, 36]), W, H, rects, 1, JPEG_BLACK).ok, false, "#202124 is a dark page, not a mask");
  assert.equal(verifyBlack(fill([4, 4, 4]), W, H, rects, 1, JPEG_BLACK).ok, true, "JPEG noise around black is fine");
});

// Live run 8 (weather-hyderabad L1): a look that waits on a screenshot with no bound can hold the run with no word. The screenshot
// is optional: past its bound the snapshot goes alone and the mask is taken off.
test("live run 8: a screenshot past its time bound is dropped (the look goes on) and the mask is taken off", async () => {
  let off = 0;
  const never = new Promise<string>(() => undefined);
  assert.equal(await inTime(never, 20, () => { off++; }), undefined);
  assert.equal(off, 1, "the mask is taken off once");
  assert.equal(await inTime(Promise.resolve("shot"), 1000, () => { off++; }), "shot", "a shot in time is kept");
  assert.equal(await inTime(Promise.reject(new Error("x")), 1000, () => { off++; }), undefined, "a failed shot is no shot");
  assert.equal(off, 1, "no take-off when the shot came in time or failed by itself");
});
