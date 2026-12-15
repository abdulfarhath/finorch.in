// Live run 4 (ti-drag): a saved DRAG step replays with no model call: code finds the item and its drop place
// (`step.to`, by the same rules as a target, `#key` first), and refuses a place that is a gate control.
import assert from "node:assert/strict";
import { test } from "node:test";
import { zActOp, zRecipeStep, type Act, type RecipeStep } from "@orchesh/shared";
import type { SnapEl, Snapshot } from "@orchesh/snapshot";
import { dropTargetId, resolve, type CacheStore, type Fingerprint, type ResolveDeps } from "./index";

const snap = (els: Omit<SnapEl, "id">[]): Snapshot => ({ page_sig: "D", url_path: "/drag_and_drop", els: els.map((e, id) => ({ id, ...e })), text_hashes: [] });
const page = snap([
  { role: "heading", label: "Drag and Drop" },
  { role: "text", shape: { len: 1, digits: false }, drag: true, key: "column-a" },
  { role: "text", shape: { len: 1, digits: false }, drag: true, key: "column-b" },
]);
const step: RecipeStep = {
  id: "s1", intent: "drag a onto b", page: "D", op: "DRAG",
  target: { role: "text", label: ["#column-a", "text 1"] }, to: { role: "text", label: ["#column-b", "text 2"] }, expect: {},
};

function cache(): CacheStore {
  const rows = new Map<string, Fingerprint>();
  return { lookup: async (p, k) => rows.get(`${p}|${k}`), ok: async (p, k, fp) => void rows.set(`${p}|${k}`, fp), fail: async (p, k) => void rows.delete(`${p}|${k}`) };
}
function deps(s: Snapshot, ai: () => Act = () => ({ op: zActOp.enum.BLOCKED, reason: "never asked" })) {
  const sent: Act[] = [];
  const calls = { ai: 0 };
  const d: ResolveDeps = {
    cache: cache(), binds: new Set(), sessionTags: async () => ({ names: new Map() }),
    execute: async (a) => { sent.push(a); return s; },
    aiResolve: async () => { calls.ai++; return ai(); },
  };
  return { d, sent, calls };
}

test("a DRAG step is a valid recipe step only with its drop place; no other step has one", () => {
  assert.ok(zRecipeStep.safeParse(step).success);
  const { to: _to, ...noPlace } = step;
  void _to;
  assert.equal(zRecipeStep.safeParse(noPlace).success, false);
  assert.equal(zRecipeStep.safeParse({ ...step, op: "CLICK" }).success, false);
});

test("dropTargetId: the saved place by its #key, after the page added an element before it", () => {
  assert.equal(dropTargetId(step, page), 2);
  const moved = snap([{ role: "text", label: "Note" }, ...page.els.map(({ id: _id, ...e }) => e)]);
  assert.equal(dropTargetId(step, moved), 3);
  assert.equal(dropTargetId({ ...step, to: undefined }, page), undefined);
  // Two places with the same key: none (never the first of two).
  const twice = snap([page.els[1]!, { ...page.els[2]! }, { ...page.els[2]! }].map(({ id: _id, ...e }) => e));
  assert.equal(dropTargetId(step, twice), undefined);
});

test("replay: the DRAG act carries the item and the drop place, with no model call", async () => {
  const r = deps(page);
  const out = await resolve(step, page, r.d);
  assert.equal(out.ok, true);
  assert.equal(r.calls.ai, 0);
  assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0]!.op, "DRAG");
  assert.equal(r.sent[0]!.target_id, 1);
  assert.equal(r.sent[0]!.to_id, 2);
});

test("R1: a drop place that is a gate control is refused; nothing runs", async () => {
  const gated = snap([
    { role: "text", shape: { len: 4, digits: false }, drag: true, key: "card" },
    { role: "button", label: "Pay now" },
  ]);
  const s: RecipeStep = { ...step, target: { role: "text", label: ["#card"] }, to: { role: "button", label: ["Pay now"] } };
  const r = deps(gated);
  const out = await resolve(s, gated, r.d);
  assert.equal(out.ok, false);
  assert.equal(r.sent.length, 0);
});

test("the repair AI's own drop place is never used: code sets it from the saved step", async () => {
  // The page changed: the item lost its key, so the rules miss and the AI names the item (and a wrong place).
  const changed = snap([
    { role: "heading", label: "Drag and Drop" },
    { role: "text", shape: { len: 1, digits: false }, drag: true },
    { role: "text", shape: { len: 1, digits: false }, drag: true, key: "column-b" },
  ]);
  const s: RecipeStep = { ...step, target: { role: "text", label: ["#column-a"] } };
  const r = deps(changed, () => ({ op: zActOp.enum.DRAG, target_id: 1, to_id: 0, reason: "drag a" }));
  await resolve(s, changed, r.d);
  const drag = r.sent.find((a) => a.op === "DRAG");
  assert.ok(drag, "the AI named the item");
  assert.equal(drag.to_id, 2, "the place is code's, not the model's");
});
