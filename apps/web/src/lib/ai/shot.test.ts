// Q6: the server gate acceptShot, one reason per test. The PNG is a synthetic image: black boxes on white.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Snapshot } from "@orchesh/snapshot";
import { setQualityFirst } from "../policy";
import { encodePng } from "./png";
import { acceptShot, dynamicIds, isGatePage, shotIds } from "./shot";

afterEach(() => setQualityFirst(null));
const SIG = "0123456789abcdef";
const snap = (els: Record<string, unknown>[]) => ({ page_sig: SIG, els }) as unknown as Snapshot;
const tags = { exact: new Map<string, string>() };
const S = snap([{ id: 0, role: "textbox", label: "Name" }, { id: 1, role: "textbox", label: "Notes" }, { id: 2, role: "button", label: "Go" }]);

function frame(o: { black?: boolean; ids?: number[]; sig?: string; epoch?: number; w?: number } = {}) {
  const W = 100, H = 60;
  const px = new Uint8Array(W * H * 4).fill(255);
  if (o.black !== false) for (let y = 10; y < 30; y++) for (let x = 10; x < 60; x++) { const k = (y * W + x) * 4; px[k] = px[k + 1] = px[k + 2] = 0; }
  return { png: encodePng(W, H, px).toString("base64"), w: o.w ?? W, h: H, dpr: 1, rects: [[10, 10, 50, 20]], masked_ids: o.ids ?? [0, 1], epoch: o.epoch ?? 3, page_sig: o.sig ?? SIG };
}

test("accepts a covered, black, same-page frame and counts image tokens as ceil(w/28)*ceil(h/28)", () => {
  setQualityFirst(true);
  const v = acceptShot(frame(), S, tags, { epoch: 3 });
  assert.ok(v.ok);
  if (v.ok) assert.equal(v.shot.tokens, Math.ceil(100 / 28) * Math.ceil(60 / 28));
});

test("refuses, with a reason and no image, in every other case", () => {
  setQualityFirst(true);
  const why = (raw: unknown, o?: { epoch?: number }) => { const v = acceptShot(raw, S, tags, o); assert.equal(v.ok, false); return v.ok ? "" : v.reason; };
  assert.equal(why(frame({ black: false })), "not_black");
  assert.equal(why(frame({ ids: [0] })), "field_not_covered", "a text box not named covered");
  assert.equal(why(frame({ sig: "fedcba9876543210" })), "other_page");
  assert.equal(why(frame(), { epoch: 4 }), "other_page");
  assert.equal(why(frame({ w: 99 })), "size_mismatch");
  assert.equal(why({ ...frame(), png: "AAAA" }), "unreadable_png");
  assert.equal(why({ nope: 1 }), "malformed");
  assert.equal(why({ ...frame(), rects: [] }), "not_black", "ids covered but no rectangle in the picture");
  setQualityFirst(false);
  assert.equal(why(frame()), "off");
});

test("an element whose text holds a run value must be covered (echo)", () => {
  setQualityFirst(true);
  const withEcho = snap([{ id: 0, role: "textbox", label: "Name" }, { id: 5, role: "text", label: "Hi chinnu" }]);
  const t = { exact: new Map([[hashOf("Hi chinnu"), "session.msg"]]) };
  const v1 = acceptShot(frame({ ids: [0] }), withEcho, t);
  assert.deepEqual(v1.ok ? "ok" : v1.reason, "echo_not_covered");
  assert.equal(acceptShot(frame({ ids: [0, 5] }), withEcho, t).ok, true);
});
import { textHash } from "@orchesh/snapshot";
const hashOf = (t: string) => textHash(t);

test("H1: dynamic text (shape only, no label: a sent bubble) must be covered even when no run value tag matches it", () => {
  setQualityFirst(true);
  const dyn = snap([{ id: 0, role: "textbox", label: "Message" }, { id: 4, role: "text", shape: { len: 2, digits: false } }, { id: 5, role: "text", label: "Chats" }]);
  assert.deepEqual(dynamicIds(dyn), [4]);
  const v1 = acceptShot(frame({ ids: [0] }), dyn, tags);
  assert.deepEqual(v1.ok ? "ok" : v1.reason, "echo_not_covered", "a bubble the snapshot kept only as a shape is visible in the picture: refused");
  assert.equal(acceptShot(frame({ ids: [0, 4] }), dyn, tags).ok, true);
  assert.deepEqual(shotIds(dyn, tags), [4], "the server asks the extension for the dynamic element");
});

test("NEW-3 (R4): a gate page (captcha, OTP, payment, login, fill-first) gets no screenshot to a model, even a fully masked one", () => {
  setQualityFirst(true);
  const gate = (extra: Record<string, unknown>[]) => snap([{ id: 0, role: "textbox", label: "Name" }, ...extra]);
  const cap = gate([{ id: 1, role: "textbox", label: "Enter captcha" }]);
  const pay = gate([{ id: 1, role: "button", label: "Proceed to Payment" }]);
  const otp = gate([{ id: 1, role: "textbox", label: "Enter OTP" }]);
  for (const sn of [cap, pay, otp]) {
    const v = acceptShot(frame({ ids: [0, 1] }), sn, tags, { epoch: 3 });
    assert.deepEqual(v.ok ? "ok" : v.reason, "gate_page");
  }
  assert.equal(isGatePage(S), false, "an ordinary form is not a gate page");
});

test("L-d: a shot whose epoch differs from the snapshot's epoch is refused (same page_sig)", () => {
  setQualityFirst(true);
  const v = acceptShot(frame({ epoch: 2 }), S, tags, { epoch: 3 });
  assert.deepEqual(v.ok ? "ok" : v.reason, "other_page");
  assert.equal(acceptShot(frame({ epoch: 3 }), S, tags, { epoch: 3 }).ok, true);
});

// Lean tab: a JPEG shot. The server checks the header, size and cover rules; the extension checked the pixels of the bytes it sends.
import { fakeJpeg, jpegSize } from "./jpeg";
function jframe(o: { w?: number; h?: number; ids?: number[]; rects?: number[][]; big?: boolean } = {}) {
  const png = fakeJpeg(100, 60);
  return { png: o.big ? Buffer.concat([png, Buffer.alloc(400_000)]).toString("base64") : png.toString("base64"), fmt: "jpeg" as const, w: o.w ?? 100, h: o.h ?? 60, dpr: 1, rects: o.rects ?? [[10, 10, 50, 20]], masked_ids: o.ids ?? [0, 1], epoch: 3, page_sig: SIG };
}

test("lean tab: a JPEG of the claimed size, with every field covered, is accepted with its own media type", () => {
  setQualityFirst(true);
  assert.deepEqual(jpegSize(fakeJpeg(100, 60)), { w: 100, h: 60 });
  const v = acceptShot(jframe(), S, tags, { epoch: 3 });
  assert.ok(v.ok);
  if (v.ok) assert.equal(v.shot.mime, "image/jpeg");
});

test("lean tab: a JPEG that is not one, has the wrong size, is over the cap or leaves a field uncovered is refused", () => {
  setQualityFirst(true);
  const why = (raw: unknown) => { const v = acceptShot(raw, S, tags); assert.equal(v.ok, false); return v.ok ? "" : v.reason; };
  assert.equal(why({ ...jframe(), png: Buffer.from("not a jpeg at all").toString("base64") }), "unreadable_png");
  assert.equal(why({ ...jframe(), png: frame().png }), "unreadable_png", "a PNG labelled jpeg");
  assert.equal(why(jframe({ w: 99 })), "size_mismatch");
  assert.equal(why(jframe({ big: true })), "malformed");
  assert.equal(why(jframe({ ids: [0] })), "field_not_covered");
  assert.equal(why(jframe({ rects: [] })), "not_black");
  assert.equal(why({ ...jframe(), page_sig: "fedcba9876543210" }), "other_page");
  assert.equal(acceptShot(frame(), S, tags).ok && true, true, "a PNG still goes through the pixel check");
  assert.equal(why(frame({ black: false })), "not_black");
});
