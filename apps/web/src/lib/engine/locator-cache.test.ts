import assert from "node:assert/strict";
import { test } from "node:test";
import type { Snapshot } from "@orchesh/snapshot";
import { LocatorCache, MAX_REUSE } from "./locator-cache";

const snap = (sig: string, els: { id: number; role: string; label?: string }[]) => ({ page_sig: sig, els } as unknown as Snapshot);

test("a cached element is found again on the same page_sig and intent", () => {
  const c = new LocatorCache();
  c.put("p1", "click Next", { op: "CLICK", role: "button", label: "Next", reason: "next" });
  assert.equal(c.find(snap("p1", [{ id: 7, role: "button", label: "Next" }]), "Click  next", () => undefined)?.id, 7);
  assert.equal(c.hits, 1);
});
test("another page_sig, a missing or doubled element drops the row", () => {
  const c = new LocatorCache();
  c.put("p1", "go", { op: "CLICK", role: "button", label: "Go", reason: "go" });
  assert.equal(c.find(snap("p2", [{ id: 1, role: "button", label: "Go" }]), "go", () => undefined), undefined);
  assert.equal(c.find(snap("p1", []), "go", () => undefined), undefined);
  assert.equal(c.find(snap("p1", [{ id: 1, role: "button", label: "Go" }]), "go", () => undefined), undefined, "dropped for good");
});
test("a gate control is never stored or served (D-cc2)", () => {
  const c = new LocatorCache();
  c.put("p1", "send", { op: "CLICK", role: "button", label: "Send", reason: "s" }, "SUBMIT");
  assert.equal(c.find(snap("p1", [{ id: 1, role: "button", label: "Send" }]), "send", () => undefined), undefined);
  c.put("p1", "send2", { op: "CLICK", role: "button", label: "Send", reason: "s" });
  assert.equal(c.find(snap("p1", [{ id: 1, role: "button", label: "Send" }]), "send2", () => "SUBMIT"), undefined);
});
test("an element is served at most MAX_REUSE times, then the model is asked again", () => {
  const c = new LocatorCache();
  c.put("p1", "go", { op: "CLICK", role: "button", label: "Go", reason: "go" });
  const s = snap("p1", [{ id: 1, role: "button", label: "Go" }]);
  for (let i = 0; i < MAX_REUSE; i++) assert.ok(c.find(s, "go", () => undefined));
  assert.equal(c.find(s, "go", () => undefined), undefined);
});
test("two elements with the same role and label are a miss", () => {
  const c = new LocatorCache();
  c.put("p1", "go", { op: "CLICK", role: "button", label: "Go", reason: "go" });
  assert.equal(c.find(snap("p1", [{ id: 1, role: "button", label: "Go" }, { id: 2, role: "button", label: "Go" }]), "go", () => undefined), undefined);
});
