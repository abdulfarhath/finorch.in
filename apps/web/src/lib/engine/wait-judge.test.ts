// CORE2-4 (SPEC-5 §5.3, D-rev19b): a [done] / typed done at a wait counts only when the page shows the wait done.
// judgeWait polls the page at POST_POLL_MS within 5 s; the reason names templates only (R2: never a value).
import assert from "node:assert/strict";
import { test } from "node:test";
import { POST_TIMEOUT_MS } from "@orchesh/resolver";
import type { RecipeStep } from "@orchesh/shared";
import { textHash, type SnapEl, type Snapshot } from "@orchesh/snapshot";
import { gateStepPost } from "./replay-v4";
import { judgeWait } from "./wait-judge";

const snap = (els: Omit<SnapEl, "id">[], text: string[] = [], page_sig = "aaaaaaaaaaaaaaaa"): Snapshot =>
  ({ url_path: "/", page_sig, els: els.map((e, i) => ({ id: i + 1, ...e })), text_hashes: text.map(textHash) }) as unknown as Snapshot;
const hashes = (p: string) => (p === "message" ? new Set([textHash("hi")]) : undefined);
const sendPost = { kind: "send", contains: "{message}", composer: { role: "textbox", name: "Type a message" } };
const sleeps = (log: number[]) => async (ms: number) => { log.push(ms); };

test("send wait: the message on the page and an empty box = pass at once (no poll)", async () => {
  const log: number[] = [];
  const page = snap([{ role: "textbox", label: "Type a message", state: "empty" }], ["hi"]);
  assert.deepEqual(await judgeWait({ post: sendPost, page: () => ({ snap: page }), hashes }, sleeps(log)), { state: "pass" });
  assert.deepEqual(log, []);
});

test("send wait: the box still holds text = fail after the polls (≤ 5 s), the reason names no value", async () => {
  const log: number[] = [];
  const page = snap([{ role: "textbox", label: "Type a message", state: "filled" }]);
  const v = await judgeWait({ post: sendPost, page: () => ({ snap: page }), hashes }, sleeps(log));
  assert.equal(v.state, "fail");
  assert.ok(log.length >= 4 && log.slice(0, 4).join() === "100,250,500,1000", `polls ${log.join()}`);
  assert.ok(log.reduce((a, b) => a + b, 0) <= POST_TIMEOUT_MS);
  assert.ok(v.state === "fail" && !/\bhi\b/.test(v.reason), v.state === "fail" ? v.reason : "");
});

test("send wait: a page that draws the bubble later passes on a later poll", async () => {
  let n = 0;
  const before = snap([{ role: "textbox", label: "Type a message", state: "filled" }]);
  const after = snap([{ role: "textbox", label: "Type a message", state: "empty" }], ["hi"]);
  const v = await judgeWait({ post: sendPost, page: () => ({ snap: n++ < 2 ? before : after }), hashes }, async () => {});
  assert.deepEqual(v, { state: "pass" });
});

test("login / OTP wait: passes only when that gate is gone from the page", async () => {
  const post = { kind: "gate", gate: "LOGIN" };
  const login = snap([{ role: "textbox", label: "Password", secret: true }, { role: "button", label: "Login" }]);
  const home = snap([{ role: "heading", label: "Dashboard" }]);
  assert.equal((await judgeWait({ post, page: () => ({ snap: login }), hashes }, async () => {})).state, "fail");
  assert.deepEqual(await judgeWait({ post, page: () => ({ snap: home }), hashes }, async () => {}), { state: "pass" });
});

test("submit wait: a new page is proof enough; no page seen = unknown (the caller keeps the old path)", async () => {
  const post = { kind: "submit" };
  const form = snap([{ role: "button", label: "Submit" }], [], "aaaaaaaaaaaaaaaa");
  const next = snap([{ role: "heading", label: "Thank you" }], [], "bbbbbbbbbbbbbbbb");
  const moved = (s: Snapshot) => s.page_sig !== form.page_sig;
  assert.equal((await judgeWait({ post, page: () => ({ snap: form }), hashes, moved }, async () => {})).state, "fail");
  assert.deepEqual(await judgeWait({ post, page: () => ({ snap: next }), hashes, moved }, async () => {}), { state: "pass" });
  assert.equal((await judgeWait({ post, page: () => ({}), hashes }, async () => {})).state, "unknown");
  assert.deepEqual(await judgeWait({ post: undefined, page: () => ({}), hashes }, async () => {}), { state: "pass" });
});

test("gateStepPost: send / submit as stored, other gates = that gate gone, non-gate or format 3 = none", () => {
  const step = (p: Partial<RecipeStep>): RecipeStep => ({ id: "s1", intent: "x", page: "p1", ...p }) as RecipeStep;
  assert.deepEqual(gateStepPost(step({ gate: "SUBMIT", post: sendPost })), sendPost);
  assert.deepEqual(gateStepPost(step({ gate: "OTP", post: { kind: "gate" } })), { kind: "gate", gate: "OTP" });
  assert.equal(gateStepPost(step({ gate: "OTP" })), undefined);
  assert.equal(gateStepPost(step({ op: "CLICK", post: { kind: "open_item", header: "{contact}" } } as Partial<RecipeStep>)), undefined);
});

test("CORE2-2f: no fresh look (the gate is open in the extension, no socket) = unknown, never a fail on the old page", async () => {
  const page = snap([{ role: "textbox", label: "Type a message", state: "filled" }], []);
  const r = await judgeWait({ post: sendPost, page: () => ({ snap: page }), look: async () => undefined, hashes }, sleeps([]));
  assert.equal(r.state, "unknown");
});
