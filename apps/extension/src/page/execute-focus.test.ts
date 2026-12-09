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
