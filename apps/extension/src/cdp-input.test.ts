// CORE3-B1: the worker side of trusted input, with a fake chrome.debugger (D-core3-b1-1).
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCdpCall, cdpDecision, createCdpInput, mayAsk, type DebuggerApi } from "./cdp-input.ts";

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
  const ours = true;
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

test("a timed-out command detaches at once (the bar goes); when that detach fails, release() still detaches it", async () => {
  const calls: string[] = [];
  let detachFails = true;
  const api: DebuggerApi = {
    attach: async () => undefined,
    detach: async (t) => { calls.push(`detach:${t.tabId}`); if (detachFails) throw new Error("busy"); },
    sendCommand: () => new Promise(() => undefined),
  };
  const c = createCdpInput(api, { commandMs: 10, idleMs: 0 });
  assert.deepEqual(await c.run(1, { op: "enter" }, free), { ok: false, reason: "error" });
  assert.deepEqual(calls, ["detach:1"], "detached in the catch");
  detachFails = false;
  await c.release();
  assert.deepEqual(calls, ["detach:1", "detach:1"], "release detaches the may-be-attached tab");
  await c.release();
  assert.equal(calls.length, 2, "nothing left to detach");
});

test("after a timed-out command whose detach worked, release() or idle gives exactly one detach", async () => {
  const calls: string[] = [];
  const api: DebuggerApi = { attach: async () => undefined, detach: async (t) => void calls.push(`detach:${t.tabId}`), sendCommand: () => new Promise(() => undefined) };
  const c = createCdpInput(api, { commandMs: 10, idleMs: 15 });
  await c.run(1, { op: "enter" }, free);
  await new Promise((r) => setTimeout(r, 50));
  await c.release();
  assert.deepEqual(calls, ["detach:1"]);
});

test("release() between mousePressed and mouseReleased on an approved press (no isHeld): only mousePressed is sent, reply held", async () => {
  const calls: string[] = [];
  const ref: { c?: ReturnType<typeof createCdpInput> } = {};
  const api: DebuggerApi = {
    attach: async () => undefined,
    detach: async () => undefined,
    sendCommand: async (_t, _m, p) => { calls.push((p as { type: string }).type); if ((p as { type: string }).type === "mousePressed") await ref.c?.release(); },
  };
  const c = (ref.c = createCdpInput(api, { idleMs: 0 }));
  const r = await c.approvingClick(() => c.run(1, { op: "press", x: 1, y: 1, approved: true }, { held: true }));
  assert.deepEqual(r, { ok: false, reason: "held" });
  assert.deepEqual(calls, ["mousePressed"]);
});

test("an approved press inside approvingClick with isHeld() = true still sends both commands (the click is the approved one)", async () => {
  const { api, calls } = fake();
  const c = createCdpInput(api, { idleMs: 0 });
  const r = await c.approvingClick(() => c.run(1, { op: "press", x: 1, y: 1, approved: true }, { held: true, isHeld: () => true }));
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(calls.filter((x) => x.startsWith("Input")), ["Input.dispatchMouseEvent:mousePressed", "Input.dispatchMouseEvent:mouseReleased"]);
});

test("approvingClick allows exactly ONE approved press: the second is refused and sends nothing", async () => {
  const { api, calls } = fake();
  const c = createCdpInput(api, { idleMs: 0 });
  const ask = { op: "press", x: 1, y: 1, approved: true } as const;
  const out = await c.approvingClick(async () => [await c.run(1, ask, { held: true }), await c.run(1, ask, { held: true })]);
  assert.deepEqual(out, [{ ok: true }, { ok: false, reason: "refused" }]);
  assert.equal(calls.filter((x) => x.endsWith("mousePressed")).length, 1);
});

test("buildCdpCall: wires isHeld and held, strips the message type, and refuses a wrong frame or tab", () => {
  const isHeld = () => true;
  const call = buildCdpCall({ t: "cdp", op: "press", x: 1, y: 2, approved: true } as never, { tabId: 7, frameId: 0, runTabId: 7 }, true, isHeld);
  assert.deepEqual(call?.ask, { op: "press", x: 1, y: 2, approved: true });
  assert.equal(call?.tabId, 7);
  assert.equal(call?.ctx.held, true);
  assert.equal(call?.ctx.isHeld, isHeld);
  assert.equal(buildCdpCall({ op: "enter" }, { tabId: 7, frameId: 3, runTabId: 7 }, false, isHeld), undefined, "frame");
  assert.equal(buildCdpCall({ op: "enter" }, { tabId: 8, frameId: 0, runTabId: 7 }, false, isHeld), undefined, "not the run tab");
  assert.equal(buildCdpCall({ op: "enter" }, { tabId: undefined, frameId: 0, runTabId: undefined }, false, isHeld), undefined);
});

// ── D-dialog1 (owner 16 Dec 2026, "Finorca presses OK") ─────────────────────────────────────────────────────────
test("D-dialog1: with pageEvents the Page domain is enabled once per attach, before any input", async () => {
  const { api, calls } = fake();
  const c = createCdpInput(api, { pageEvents: true, idleMs: 0 });
  await c.run(7, { op: "move", x: 1, y: 1 }, free);
  await c.run(7, { op: "press", x: 1, y: 1 }, free);
  assert.deepEqual(calls.slice(0, 3), ["attach:7", "Page.enable:", "Input.dispatchMouseEvent:mouseMoved"]);
  assert.equal(calls.filter((x) => x === "Page.enable:").length, 1);
});

test("D-dialog1: a held gate sends nothing at all, Page.enable included (R1)", async () => {
  const { api, calls } = fake();
  const c = createCdpInput(api, { pageEvents: true });
  assert.deepEqual(await c.run(2, { op: "press", x: 1, y: 1 }, { held: true }), { ok: false, reason: "held" });
  assert.equal(await c.watch(2, { held: true }), false);
  assert.equal(await c.watch(2, { held: false, isHeld: () => true }), false);
  assert.deepEqual(calls, []);
});

test("D-dialog1: watch attaches with no input (an act by synthetic events still hears the site's box)", async () => {
  const { api, calls } = fake();
  const c = createCdpInput(api, { pageEvents: true, idleMs: 0 });
  assert.equal(await c.watch(4, { held: false }), true);
  assert.deepEqual(calls, ["attach:4", "Page.enable:"]);
  assert.equal(c.attached(4), true);
  assert.equal(await createCdpInput(fake({ attachFails: true }).api).watch(4, { held: false }), false, "devtools open: no attach, no throw");
});

test("D-dialog1: the idle detach waits while a box may still come (hold), then detaches", async () => {
  const { api, calls } = fake();
  let hold = 120;
  const c = createCdpInput(api, { idleMs: 10, hold: () => hold });
  await c.run(1, { op: "enter" }, free);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(c.attached(1), true, "still attached inside the window");
  await new Promise((r) => setTimeout(r, 120));
  assert.ok(calls.includes("detach:1"), "detached after the window");
  hold = 0;
});

test("D-dialog1: approvingNow is true only inside the worker's own approved click", async () => {
  const { api } = fake();
  const c = createCdpInput(api, { idleMs: 0 });
  assert.equal(c.approvingNow(), false);
  assert.equal(await c.approvingClick(async () => c.approvingNow()), true);
  assert.equal(c.approvingNow(), false);
});
