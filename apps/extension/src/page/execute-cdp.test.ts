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
const { click, type } = await import("./execute.ts");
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
function rig(o: { attachFails?: boolean; held?: boolean } = {}) {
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
      if (m === "Input.insertText") (document.activeElement as HTMLInputElement).value = (p as { text: string }).text;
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
