// CORE3-B1: the worker side of trusted input, with a fake chrome.debugger (D-core3-b1-1).
import assert from "node:assert/strict";
import { test } from "node:test";
import { cdpDecision, createCdpInput, type DebuggerApi } from "./cdp-input.ts";

function fake(o: { attachFails?: boolean; commandFails?: boolean } = {}) {
  const calls: string[] = [];
  const api: DebuggerApi = {
    attach: async (t) => { calls.push(`attach:${t.tabId}`); if (o.attachFails) throw new Error("Another debugger is already attached"); },
    detach: async (t) => void calls.push(`detach:${t.tabId}`),
    sendCommand: async (t, m, p) => { calls.push(`${m}:${(p as { type?: string }).type ?? ""}`); if (o.commandFails) throw new Error("Detached while handling command"); return {}; },
  };
  return { api, calls };
}
const free = { held: false, approving: false };

test("a click attaches once per tab, then sends move / press / release; the second ask does not attach again", async () => {
  const { api, calls } = fake();
  const c = createCdpInput(api);
  assert.deepEqual(await c.run(7, { op: "move", x: 5, y: 6 }, free), { ok: true });
  assert.deepEqual(await c.run(7, { op: "press", x: 5, y: 6 }, free), { ok: true });
  assert.deepEqual(calls, ["attach:7", "Input.dispatchMouseEvent:mouseMoved", "Input.dispatchMouseEvent:mousePressed", "Input.dispatchMouseEvent:mouseReleased"]);
});

test("text and Enter use Input.insertText and a trusted key down / up", async () => {
  const { api, calls } = fake();
  const c = createCdpInput(api);
  await c.run(1, { op: "text", text: "husn" }, free);
  await c.run(1, { op: "enter" }, free);
  assert.deepEqual(calls.slice(1), ["Input.insertText:", "Input.dispatchKeyEvent:keyDown", "Input.dispatchKeyEvent:keyUp"]);
});

test("attach fails (devtools open, chrome:// page, denied): no command is sent and the caller is told to fall back", async () => {
  const { api, calls } = fake({ attachFails: true });
  assert.deepEqual(await createCdpInput(api).run(3, { op: "move", x: 1, y: 1 }, free), { ok: false, reason: "no_attach" });
  assert.deepEqual(calls, ["attach:3"]);
});

test("a gate is held: not one CDP call is made, not even an attach (R1)", async () => {
  const { api, calls } = fake();
  const c = createCdpInput(api);
  for (const ask of [{ op: "move", x: 1, y: 1 }, { op: "press", x: 1, y: 1 }, { op: "text", text: "x" }, { op: "enter" }] as const)
    assert.deepEqual(await c.run(2, ask, { held: true, approving: false }), { ok: false, reason: "held" });
  assert.deepEqual(calls, []);
});

test("an approved click nobody approved (a Send without Yes) is refused before CDP, held or not", async () => {
  const { api, calls } = fake();
  const c = createCdpInput(api);
  for (const held of [true, false]) assert.deepEqual(await c.run(2, { op: "press", x: 1, y: 1, approved: true }, { held, approving: false }), { ok: false, reason: "refused" });
  assert.deepEqual(calls, []);
});

test("the worker's own approved click may use CDP while the SUBMIT gate is held; text and Enter never may", async () => {
  const { api, calls } = fake();
  const c = createCdpInput(api);
  assert.deepEqual(await c.run(2, { op: "press", x: 1, y: 1, approved: true }, { held: true, approving: true }), { ok: true });
  assert.deepEqual(await c.run(2, { op: "enter" }, { held: true, approving: true }), { ok: false, reason: "held" });
  assert.equal(calls[0], "attach:2");
});

test("a command error forgets the attach (the bar was cancelled): the next ask attaches again; release detaches all and never throws", async () => {
  const { api, calls } = fake({ commandFails: true });
  const c = createCdpInput(api);
  assert.deepEqual(await c.run(4, { op: "move", x: 1, y: 1 }, free), { ok: false, reason: "error" });
  assert.equal(c.attached(4), false);
  await c.run(4, { op: "move", x: 1, y: 1 }, free);
  assert.equal(calls.filter((x) => x === "attach:4").length, 2);
  const ok = fake();
  const d = createCdpInput(ok.api);
  await d.run(5, { op: "enter" }, free);
  await d.run(6, { op: "enter" }, free);
  await d.release(5);
  await d.release();
  assert.deepEqual(ok.calls.filter((x) => x.startsWith("detach")), ["detach:5", "detach:6"]);
});

test("cdpDecision", () => {
  assert.equal(cdpDecision({ held: false, approved: false, approving: false, op: "move" }), "go");
  assert.equal(cdpDecision({ held: true, approved: false, approving: true, op: "move" }), "held");
  assert.equal(cdpDecision({ held: true, approved: true, approving: true, op: "text" }), "refused");
});
