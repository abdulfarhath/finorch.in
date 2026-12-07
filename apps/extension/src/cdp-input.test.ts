// CORE3-B1: the worker side of trusted input, with a fake chrome.debugger (D-core3-b1-1).
import assert from "node:assert/strict";
import { test } from "node:test";
import { cdpDecision, createCdpInput, mayAsk, type DebuggerApi } from "./cdp-input.ts";

function fake(o: { attachFails?: boolean; commandFails?: boolean } = {}) {
  const calls: string[] = [];
  const api: DebuggerApi = {
    attach: async (t) => { calls.push(`attach:${t.tabId}`); if (o.attachFails) throw new Error("Another debugger is already attached"); },
    detach: async (t) => { if (o.attachFails) throw new Error("Debugger is not attached"); calls.push(`detach:${t.tabId}`); }, // devtools' attach cannot be detached by us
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

const tick = () => new Promise<void>((r) => setTimeout(r, 5));

test("mayAsk: only the run tab's top frame", () => {
  assert.equal(mayAsk({ tabId: 1, frameId: 0, runTabId: 1 }), true);
  assert.equal(mayAsk({ tabId: 1, frameId: 3, runTabId: 1 }), false, "a sub-frame");
  assert.equal(mayAsk({ tabId: 2, frameId: 0, runTabId: 1 }), false, "not the run tab");
  assert.equal(mayAsk({ tabId: undefined, frameId: 0, runTabId: undefined }), false);
  assert.equal(mayAsk({ tabId: 1, frameId: 0, runTabId: undefined }), false);
});

test("approvingClick: approved asks pass only inside it; the flag is cleared and the bar released, also on a throw", async () => {
  const { api, calls } = fake();
  const c = createCdpInput(api, { idleMs: 0 });
  const ask = { op: "press", x: 1, y: 1, approved: true } as const;
  const gate = { held: true };
  assert.deepEqual(await c.run(2, ask, gate), { ok: false, reason: "refused" });
  assert.deepEqual(await c.approvingClick(() => c.run(2, ask, gate)), { ok: true });
  assert.ok(calls.includes("detach:2"), "released after the approved click");
  assert.deepEqual(await c.run(2, ask, gate), { ok: false, reason: "refused" }, "cleared after");
  await assert.rejects(c.approvingClick(async () => { throw new Error("x"); }));
  assert.deepEqual(await c.run(2, ask, gate), { ok: false, reason: "refused" }, "cleared after a throw");
});

test("the gate opens while the attach is in flight: nothing is sent and the late attach is detached", async () => {
  let done!: () => void;
  const calls: string[] = [];
  const api: DebuggerApi = {
    attach: () => new Promise<void>((r) => { calls.push("attach"); done = r; }),
    detach: async () => void calls.push("detach"),
    sendCommand: async (_t, m) => void calls.push(m),
  };
  const c = createCdpInput(api, { idleMs: 0 });
  const p = c.run(1, { op: "text", text: "x" }, { held: false });
  await tick();
  assert.equal(c.pending(), 1);
  await c.release(); // openGate / run end
  done();
  assert.deepEqual(await p, { ok: false, reason: "held" });
  assert.deepEqual(calls, ["attach", "detach"]);
  assert.equal(c.attached(1), false);
});

test("the live isHeld check: a gate that opens during the attach stops the input", async () => {
  let done!: () => void;
  let held = false;
  const calls: string[] = [];
  const api: DebuggerApi = { attach: () => new Promise<void>((r) => { done = r; }), detach: async () => void calls.push("detach"), sendCommand: async (_t, m) => void calls.push(m) };
  const c = createCdpInput(api, { idleMs: 0 });
  const p = c.run(1, { op: "enter" }, { held: false, isHeld: () => held });
  await tick();
  held = true;
  done();
  assert.deepEqual(await p, { ok: false, reason: "held" });
  assert.deepEqual(calls, []);
});

test("the gate opens between mousePressed and mouseReleased: no release command, reply held", async () => {
  const calls: string[] = [];
  let held = false;
  const api: DebuggerApi = {
    attach: async () => undefined,
    detach: async () => undefined,
    sendCommand: async (_t, _m, p) => { calls.push((p as { type: string }).type); if ((p as { type: string }).type === "mousePressed") held = true; },
  };
  const c = createCdpInput(api, { idleMs: 0 });
  assert.deepEqual(await c.run(1, { op: "press", x: 1, y: 1 }, { held: false, isHeld: () => held }), { ok: false, reason: "held" });
  assert.deepEqual(calls, ["mousePressed"]);
});

test("a stalled command times out as an error (no hang) and the tab is forgotten", async () => {
  const api: DebuggerApi = { attach: async () => undefined, detach: async () => undefined, sendCommand: () => new Promise(() => undefined) };
  const c = createCdpInput(api, { commandMs: 20, idleMs: 0 });
  assert.deepEqual(await c.run(1, { op: "press", x: 1, y: 1 }, { held: false }), { ok: false, reason: "error" });
  assert.equal(c.attached(1), false);
});

test("the bar goes after a short idle, and a new ask re-attaches", async () => {
  const { api, calls } = fake();
  const c = createCdpInput(api, { idleMs: 15 });
  await c.run(1, { op: "enter" }, free);
  assert.equal(c.attached(1), true);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(c.attached(1), false);
  assert.ok(calls.includes("detach:1"));
  await c.run(1, { op: "enter" }, free);
  assert.equal(calls.filter((x) => x === "attach:1").length, 2);
  await c.release();
});

test("after a worker restart our earlier attach is still there: detach and attach again; devtools' attach (detach refused) stays a fallback", async () => {
  let ours = true;
  const calls: string[] = [];
  const api: DebuggerApi = {
    attach: async () => { calls.push("attach"); if (ours && calls.filter((x) => x === "attach").length === 1) throw new Error("Another debugger is already attached to the tab with id: 3."); },
    detach: async () => void calls.push("detach"),
    sendCommand: async () => ({}),
  };
  const c = createCdpInput(api, { idleMs: 0 });
  assert.deepEqual(await c.run(3, { op: "enter" }, free), { ok: true });
  assert.deepEqual(calls.slice(0, 3), ["attach", "detach", "attach"]);
  const dev: DebuggerApi = { attach: async () => { throw new Error("Another debugger is already attached"); }, detach: async () => { throw new Error("Debugger is not attached"); }, sendCommand: async () => ({}) };
  assert.deepEqual(await createCdpInput(dev, { idleMs: 0 }).run(3, { op: "enter" }, free), { ok: false, reason: "no_attach" });
});
