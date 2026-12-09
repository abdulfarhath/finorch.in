// 9 Dec: a click on a text box that already has the focus is ok ("focused"), not no_effect (jsdom, real executor).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { JSDOM } = createRequire(new URL("../../../web/package.json", import.meta.url))("jsdom") as { JSDOM: new (html: string, o?: object) => { window: object } };
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
const w = dom.window as Record<string, unknown>;
for (const k of ["window", "document", "location", "HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement", "HTMLButtonElement", "HTMLOptionElement", "HTMLAnchorElement", "HTMLElement", "Element", "Node", "KeyboardEvent", "InputEvent", "Event", "MouseEvent", "PointerEvent", "getComputedStyle", "MutationObserver", "ShadowRoot"]) {
  if (w[k] !== undefined) Object.defineProperty(globalThis, k, { value: w[k], configurable: true, writable: true });
}
for (const k of ["addEventListener", "removeEventListener"]) Object.defineProperty(globalThis, k, { value: (w[k] as (...a: unknown[]) => void).bind(w), configurable: true, writable: true });
Object.defineProperty(globalThis, "innerWidth", { value: 800, configurable: true });
Object.defineProperty(globalThis, "innerHeight", { value: 600, configurable: true });
const { click } = await import("./execute.ts");
const { setCdpSender } = await import("./cdp-client.ts");
setCdpSender(undefined);
let at: Element | null = null;
(document as unknown as { elementFromPoint: () => Element | null }).elementFromPoint = () => at;

test("a click on a search box that already has focus replies ok, way focused", async () => {
  document.body.innerHTML = '<input id="s" type="text" aria-label="Search">';
  const el = document.getElementById("s") as HTMLInputElement;
  at = el;
  el.focus();
  assert.deepEqual(await click(el), { ok: true, way: "focused" });
  assert.equal(document.activeElement, el);
});

test("a click on a plain button that changes nothing is still no_effect", async () => {
  document.body.innerHTML = '<button id="b">Info</button>';
  const el = document.getElementById("b") as HTMLElement;
  at = el;
  el.focus();
  assert.deepEqual(await click(el), { ok: false, failure: "no_effect" });
});

const focusedClick = async (html: string, target: string, hitId = target) => {
  document.body.innerHTML = html;
  const el = document.getElementById(target) as HTMLElement;
  at = document.getElementById(hitId);
  const box = document.getElementById("s") as HTMLElement;
  if (el !== box) el.addEventListener("focus", () => box.focus());
  box.focus();
  return click(el);
};

test("review 1: a click on a row that only holds the focused message box is no_effect", async () => {
  // A chat row (tabindex container): the page hands its focus to the message box inside, so the box is focused.
  const r = await focusedClick('<div id="row" tabindex="0"><div id="s" tabindex="0" contenteditable="true" role="textbox"></div></div>', "row");
  assert.deepEqual(r, { ok: false, failure: "no_effect" });
});

test("review 2: a readonly or combobox box that has focus is not ok on click", async () => {
  for (const attrs of ['readonly', 'role="combobox"', 'aria-haspopup="listbox"', 'aria-expanded="false"', 'aria-readonly="true"']) {
    const r = await focusedClick(`<input id="s" type="text" ${attrs}>`, "s");
    assert.deepEqual(r, { ok: false, failure: "no_effect" }, attrs);
  }
});

test("review 3: an overlay over the focused box is not ok", async () => {
  const r = await focusedClick('<input id="s" type="text"><div id="cover"></div>', "s", "cover");
  assert.deepEqual(r, { ok: false, failure: "no_effect" });
});

test("round 3: a wrapper combobox around the focused input is not ok; a WhatsApp-like search box still is", async () => {
  const wrapped = await focusedClick('<div role="combobox"><input id="s" type="text"></div>', "s");
  assert.deepEqual(wrapped, { ok: false, failure: "no_effect" });
  // WhatsApp's chat search: a contenteditable role=textbox with an aria-label, no combobox / expanded / haspopup
  // (the repo has no search fixture; the simulator chat fixture's message box has the same shape).
  const wa = await focusedClick('<div id="s" tabindex="0" contenteditable="true" role="textbox" aria-label="Search input textbox"></div>', "s");
  assert.deepEqual(wa, { ok: true, way: "focused" });
});
