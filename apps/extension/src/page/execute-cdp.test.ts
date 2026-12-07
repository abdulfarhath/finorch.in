// CORE3-B1: the real executor's trusted-input paths on jsdom, with a fake chrome.debugger behind the real worker module
// (createCdpInput). jsdom cannot make isTrusted events, so the fake debugger marks the events it dispatches as trusted,
// and the simulator's control ignores everything else (as a site that checks isTrusted does).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createCdpInput, type CdpAsk, type DebuggerApi } from "../cdp-input.ts";

const { JSDOM } = createRequire(new URL("../../../web/package.json", import.meta.url))("jsdom") as { JSDOM: new (html: string, o?: object) => { window: object } };
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
const w = dom.window as Record<string, unknown>;
for (const k of ["window", "document", "location", "HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement", "HTMLButtonElement", "HTMLOptionElement", "HTMLAnchorElement", "HTMLElement", "Element", "Node", "KeyboardEvent", "InputEvent", "Event", "MouseEvent", "PointerEvent", "getComputedStyle", "MutationObserver", "ShadowRoot"]) {
  if (w[k] !== undefined) Object.defineProperty(globalThis, k, { value: w[k], configurable: true, writable: true });
}
for (const k of ["addEventListener", "removeEventListener"]) Object.defineProperty(globalThis, k, { value: (w[k] as (...a: unknown[]) => void).bind(w), configurable: true, writable: true });
Object.defineProperty(globalThis, "innerWidth", { value: 800, configurable: true });
Object.defineProperty(globalThis, "innerHeight", { value: 600, configurable: true });
const { click, type, approvedClick } = await import("./execute.ts");
const snap = await import("./snapshot.ts");
const { setCdpSender } = await import("./cdp-client.ts");

/** The page's element at the point (jsdom has no layout). */
let at: Element | null = null;
(document as unknown as { elementFromPoint: () => Element | null }).elementFromPoint = () => at;

let trustedNow = false;
/** The simulator's control: reacts to a click only when the event is trusted. */
function page(html: string, id: string) {
  document.body.innerHTML = html;
  const el = document.getElementById(id) as HTMLElement;
  const log = { clicks: 0, untrusted: 0 };
  el.addEventListener("click", () => {
    if (trustedNow) { log.clicks++; el.setAttribute("aria-expanded", "true"); } else log.untrusted++; // the page ignores untrusted clicks
  });
  at = el;
  return { el, log };
}

/** A fake chrome.debugger whose mouse press / insertText act on the page as trusted input. */
function rig(o: { attachFails?: boolean; held?: boolean; inertText?: boolean } = {}) {
  const calls: string[] = [];
  const api: DebuggerApi = {
    attach: async () => { calls.push("attach"); if (o.attachFails) throw new Error("denied"); },
    detach: async () => void calls.push("detach"),
    sendCommand: async (_t, m, p) => {
      const type = (p as { type?: string }).type ?? "";
      calls.push(`${m}:${type}`);
      if (m === "Input.dispatchMouseEvent" && type === "mouseReleased") {
        trustedNow = true;
        try { at?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); } finally { trustedNow = false; }
      }
      if (m === "Input.insertText" && !o.inertText) (document.activeElement as HTMLInputElement).value = (p as { text: string }).text;
      return {};
    },
  };
  const c = createCdpInput(api);
  const asks: CdpAsk[] = [];
  setCdpSender(async (a) => { asks.push(a); return c.run(1, a, { held: o.held === true, approving: false }); });
  return { calls, asks, commands: () => calls.filter((x) => x.startsWith("Input.")) };
}

test("a control that ignores untrusted events: the click succeeds through CDP (mouse move, press, release)", async () => {
  const { el, log } = page('<button id="b" aria-expanded="false">Details</button>', "b");
  const r = rig();
  const reply = await click(el);
  assert.deepEqual(reply, { ok: true, way: "pointer", cdp: "used" });
  assert.equal(log.clicks, 1);
  assert.equal(log.untrusted, 0, "no synthetic click was dispatched");
  assert.deepEqual(r.commands(), ["Input.dispatchMouseEvent:mouseMoved", "Input.dispatchMouseEvent:mousePressed", "Input.dispatchMouseEvent:mouseReleased"]);
});

test("the same control without CDP (no worker): synthetic events are ignored, so the click has no effect", async () => {
  const { el, log } = page('<button id="b" aria-expanded="false">Details</button>', "b");
  setCdpSender(undefined);
  assert.deepEqual(await click(el), { ok: false, failure: "no_effect" });
  assert.equal(log.clicks, 0);
  assert.ok(log.untrusted >= 1);
});

test("attach fails: the synthetic way is used and the fallback is reported", async () => {
  document.body.innerHTML = '<button id="b" aria-expanded="false">Details</button>';
  const el = document.getElementById("b") as HTMLElement;
  at = el;
  let synthetic = 0;
  el.addEventListener("click", () => { synthetic++; el.setAttribute("aria-expanded", "true"); });
  const r = rig({ attachFails: true });
  const reply = await click(el);
  assert.equal(reply.ok, true);
  assert.equal((reply as { cdp?: string }).cdp, "fallback:no_attach");
  assert.equal(synthetic, 1);
  assert.deepEqual(r.commands(), []);
});

test("a gate is held: the click is refused and not one CDP command (or attach) is sent", async () => {
  const { el, log } = page('<button id="b" aria-expanded="false">Details</button>', "b");
  const r = rig({ held: true });
  assert.deepEqual(await click(el), { ok: false, failure: "gate" });
  assert.deepEqual(r.calls, []);
  assert.equal(log.clicks + log.untrusted, 0, "no synthetic fallback either");
});

test("a Send / Submit button is refused by the page's own gate check before any CDP ask (D-cc2: only after Yes, approvedClick)", async () => {
  for (const label of ["Send", "Submit"]) {
    const { el } = page(`<button id="b">${label}</button>`, "b");
    const r = rig();
    assert.deepEqual(await click(el), { ok: false, failure: "gate" }, label);
    assert.deepEqual(r.asks, [], `${label}: nothing was asked of the worker`);
    assert.deepEqual(r.calls, []);
  }
});

test("another element covers the point: no CDP click (it would land elsewhere), synthetic is used and the mismatch is reported", async () => {
  const { el } = page('<button id="b" aria-expanded="false">Details</button><div id="cover"></div>', "b");
  at = document.getElementById("cover");
  const r = rig();
  let synthetic = 0;
  el.addEventListener("click", () => { synthetic++; el.setAttribute("aria-expanded", "true"); });
  const reply = await click(el);
  assert.equal((reply as { cdp?: string }).cdp, "fallback:target_mismatch");
  assert.equal(synthetic >= 1, true);
  assert.deepEqual(r.commands(), []);
});

test("TYPE goes through Input.insertText (trusted) and is read back; a password box never reaches CDP", async () => {
  document.body.innerHTML = '<input id="q" type="text"><input id="p" type="password">';
  const r = rig();
  const req = (v: string) => ({ type: "do", act: { op: "TYPE", target_id: 0, reason: "x" }, value: v, deadline: Date.now() + 30_000 }) as unknown as Parameters<typeof type>[1];
  assert.deepEqual(await type(document.getElementById("q") as HTMLInputElement, req("husn")), { ok: true });
  assert.equal((document.getElementById("q") as HTMLInputElement).value, "husn");
  assert.deepEqual(r.commands(), ["Input.insertText:"]);
  assert.deepEqual(await type(document.getElementById("p") as HTMLInputElement, req("secret")), { ok: false, failure: "gate" });
  assert.equal(r.commands().length, 1);
});

const treq = (v: string, submit = false) => ({ type: "do", act: { op: "TYPE", target_id: 0, reason: "x", submit }, value: v, deadline: Date.now() + 30_000 }) as unknown as Parameters<typeof type>[1];

test("a date / number / month / time box is set the synthetic way even when CDP is up and insertText does nothing", async () => {
  for (const [t, v] of [["date", "2026-12-07"], ["number", "42"], ["month", "2026-12"], ["time", "10:30"], ["datetime-local", "2026-12-07T10:30"]] as const) {
    document.body.innerHTML = `<input id="d" type="${t}">`;
    const el = document.getElementById("d") as HTMLInputElement;
    const r = rig({ inertText: true });
    assert.deepEqual(await type(el, treq(v)), { ok: true }, t);
    assert.equal(el.value, v, `${t}: the value is really there`);
    assert.deepEqual(r.commands(), [], `${t}: no CDP command`);
  }
});

test("TYPE with a gate held: failure gate, the value is dropped, no synthetic typing", async () => {
  document.body.innerHTML = '<input id="q" type="text">';
  const el = document.getElementById("q") as HTMLInputElement;
  let keys = 0;
  el.addEventListener("keydown", () => keys++);
  const r = rig({ held: true });
  const rq = treq("husn");
  assert.deepEqual(await type(el, rq), { ok: false, failure: "gate" });
  assert.equal(el.value, "");
  assert.equal(keys, 0);
  assert.equal((rq as { value?: string }).value, undefined, "the request no longer holds the value");
  assert.deepEqual(r.calls, []);
});

test("Enter with a gate held: failure gate, no synthetic Enter, no submit", async () => {
  document.body.innerHTML = '<form><input id="q" type="text"></form>';
  const el = document.getElementById("q") as HTMLInputElement;
  let keys = 0, submits = 0;
  el.addEventListener("keydown", () => keys++);
  document.querySelector("form")?.addEventListener("submit", (e) => { submits++; e.preventDefault(); });
  // the text goes in (not held), then the gate opens before the Enter
  const asks: string[] = [];
  setCdpSender(async (a) => { asks.push(a.op); if (a.op === "text") { el.value = (a as { text: string }).text; return { ok: true }; } return { ok: false, reason: "held" }; });
  assert.deepEqual(await type(el, treq("husn", true)), { ok: false, failure: "gate" });
  assert.deepEqual(asks, ["text", "enter"]);
  assert.equal(keys, 0);
  assert.equal(submits, 0);
});

test("a held reply on the press after a good move: failure gate, no synthetic click", async () => {
  const { el, log } = page('<button id="b" aria-expanded="false">Details</button>', "b");
  setCdpSender(async (a) => (a.op === "move" ? { ok: true } : { ok: false, reason: "held" }));
  assert.deepEqual(await click(el), { ok: false, failure: "gate" });
  assert.equal(log.clicks + log.untrusted, 0);
});

/** An approved-click page: a Submit button the snapshot knows, so approvedClick finds it by id. */
function approvedPage() {
  (Element.prototype as unknown as { getClientRects: () => unknown[] }).getClientRects = () => [{}]; // jsdom has no layout: every element has a box
  (Element.prototype as unknown as { checkVisibility: () => boolean }).checkVisibility = () => true;
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => undefined;
  document.body.innerHTML = '<main><button id="s">Submit</button></main>';
  const el = document.getElementById("s") as HTMLElement;
  at = el;
  el.getBoundingClientRect = () => ({ left: 10, top: 10, width: 100, height: 30, right: 110, bottom: 40, x: 10, y: 10, toJSON: () => ({}) }) as DOMRect;
  const log = { synthetic: 0 };
  el.addEventListener("click", () => log.synthetic++);
  snap.takeSnapshot({ type: "snapshot", staticSet: [] } as never);
  const id = snap.refs.indexOf(el);
  assert.ok(id >= 0, "the button is in the snapshot");
  return { el, log, req: { type: "approved_click" as const, target_id: id, epoch: snap.epoch } };
}

test("approved click: the point is on the button, CDP press is used with approved:true and no synthetic click", async () => {
  const { log, req } = approvedPage();
  const asks: CdpAsk[] = [];
  setCdpSender(async (a) => { asks.push(a); return { ok: true }; });
  assert.deepEqual(await approvedClick(req), { ok: true });
  assert.deepEqual(asks.map((a) => `${a.op}:${(a as { approved?: boolean }).approved}`), ["move:true", "press:true"]);
  assert.equal(log.synthetic, 0);
});

test("approved click: another element covers the point (landsOn fails): no CDP ask, the synthetic pointer way", async () => {
  const { el, log, req } = approvedPage();
  let n = 0;
  (document as unknown as { elementFromPoint: () => Element | null }).elementFromPoint = () => (n++ === 0 ? el : document.body); // the occlusion check sees the button, the aim a cover
  const asks: CdpAsk[] = [];
  setCdpSender(async (a) => { asks.push(a); return { ok: true }; });
  assert.deepEqual(await approvedClick(req), { ok: true });
  assert.deepEqual(asks, []);
  assert.ok(log.synthetic >= 1);
  (document as unknown as { elementFromPoint: () => Element | null }).elementFromPoint = () => at;
});

test("approved click: no_attach / no_api / frame (no command sent) fall back to the synthetic way once", async () => {
  for (const reason of ["no_attach", "no_api", "frame"] as const) {
    const { log, req } = approvedPage();
    setCdpSender(async () => ({ ok: false, reason }));
    assert.deepEqual(await approvedClick(req), { ok: true }, reason);
    assert.equal(log.synthetic, 1, reason);
  }
});

test("approved click refused by the worker (nobody approved) or held on the move: fail gate, no synthetic click", async () => {
  for (const reason of ["refused", "held"] as const) {
    const { log, req } = approvedPage();
    setCdpSender(async () => ({ ok: false, reason }));
    assert.deepEqual(await approvedClick(req), { ok: false, failure: "gate" }, reason);
    assert.equal(log.synthetic, 0, reason);
  }
});

test("approved click: a press reply of held or refused gives fail gate and no synthetic click", async () => {
  for (const reason of ["held", "refused"] as const) {
    const { log, req } = approvedPage();
    setCdpSender(async (a) => (a.op === "move" ? { ok: true } : { ok: false, reason }));
    assert.deepEqual(await approvedClick(req), { ok: false, failure: "gate" }, reason);
    assert.equal(log.synthetic, 0, reason);
  }
});

test("approved click: a move that errored does not click blind (no synthetic click)", async () => {
  const { log, req } = approvedPage();
  setCdpSender(async () => ({ ok: false, reason: "error" }));
  assert.deepEqual(await approvedClick(req), { ok: false, failure: "exec_error" });
  assert.equal(log.synthetic, 0);
});

test("approved click: a press that may have reached the page (reply lost, release errored) is never clicked a second time (D-108)", async () => {
  const { log, req } = approvedPage();
  setCdpSender(async (a) => (a.op === "move" ? { ok: true } : { ok: false, reason: "error" }));
  assert.deepEqual(await approvedClick(req), { ok: true });
  assert.equal(log.synthetic, 0, "no second click");
});

test("a click press that errored (the command may have landed): no synthetic click", async () => {
  const { el, log } = page('<button id="b" aria-expanded="false">Details</button>', "b");
  const asks: string[] = [];
  setCdpSender(async (a) => { asks.push(a.op); return a.op === "move" ? { ok: true } : { ok: false, reason: "error" }; });
  const r = await click(el);
  assert.ok(asks.includes("press"));
  assert.equal(log.clicks + log.untrusted, 0, "no synthetic click after an errored press");
  void r;
});

test("Enter that errored (it may have landed): no keydown and no submit", async () => {
  document.body.innerHTML = '<form><input id="q" type="text"></form>';
  const el = document.getElementById("q") as HTMLInputElement;
  let keys = 0, submits = 0;
  el.addEventListener("keydown", () => keys++);
  document.querySelector("form")?.addEventListener("submit", (e) => { submits++; e.preventDefault(); });
  setCdpSender(async (a) => { if (a.op === "text") { el.value = (a as { text: string }).text; return { ok: true }; } return { ok: false, reason: "error" }; });
  assert.deepEqual(await type(el, treq("husn", true)), { ok: true });
  assert.equal(keys, 0);
  assert.equal(submits, 0);
});

test("Enter with no command sent (no_attach): the synthetic Enter / submit is the fallback", async () => {
  document.body.innerHTML = '<form><input id="q" type="text"></form>';
  const el = document.getElementById("q") as HTMLInputElement;
  let keys = 0;
  el.addEventListener("keydown", () => keys++);
  document.querySelector("form")?.addEventListener("submit", (e) => e.preventDefault());
  setCdpSender(async (a) => { if (a.op === "text") { el.value = (a as { text: string }).text; return { ok: true }; } return { ok: false, reason: "no_attach" }; });
  assert.deepEqual(await type(el, treq("husn", true)), { ok: true });
  assert.ok(keys > 0);
});

test("a text ask that errored (it may land late): no synthetic set, the box stays as it read back", async () => {
  document.body.innerHTML = '<input id="q" type="text">';
  const el = document.getElementById("q") as HTMLInputElement;
  setCdpSender(async () => ({ ok: false, reason: "error" }));
  assert.deepEqual(await type(el, treq("husn")), { ok: false, failure: "not_typed" });
  assert.equal(el.value, "");
});

test("a press that errored on a retry-eligible div role=button: the ways stop (asks move, press only; no synthetic pointer, other_target, Enter or Space)", async () => {
  const { el, log } = page('<div id="b" role="button" tabindex="0">Details</div>', "b");
  let keys = 0;
  el.addEventListener("keydown", () => keys++);
  const asks: string[] = [];
  setCdpSender(async (a) => { asks.push(a.op); return a.op === "move" ? { ok: true } : { ok: false, reason: "error" }; });
  const r = await click(el);
  assert.deepEqual(asks, ["move", "press"]);
  assert.deepEqual(r, { ok: true, way: "pointer", cdp: "error:press" });
  assert.equal(log.clicks + log.untrusted, 0, "no synthetic pointer or click");
  assert.equal(keys, 0, "no Enter or Space keydown");
});

test("TYPE into a contenteditable when the trusted text ask errored: no execCommand, no inserted node", async () => {
  document.body.innerHTML = '<div id="e" contenteditable="true" role="textbox"></div>';
  const el = document.getElementById("e") as HTMLElement;
  Object.defineProperty(el, "isContentEditable", { value: true, configurable: true });
  Object.defineProperty(globalThis, "getSelection", { value: () => (w.getSelection as () => Selection)(), configurable: true, writable: true });
  let exec = 0;
  (document as unknown as { execCommand: () => boolean }).execCommand = () => { exec++; return true; };
  let nodes = 0;
  new MutationObserver(() => nodes++).observe(el, { childList: true, subtree: true, characterData: true });
  const asks: string[] = [];
  setCdpSender(async (a) => { asks.push(a.op); return { ok: false, reason: "error" }; });
  const r = await type(el, treq("husn"));
  await new Promise((x) => setTimeout(x, 0));
  assert.deepEqual(asks, ["text"]);
  assert.equal(exec, 0, "execCommand never called");
  assert.equal(nodes, 0, "no node inserted");
  assert.equal(el.textContent, "");
  assert.ok(r.ok || (r as { failure?: string }).failure === "not_typed");
});
