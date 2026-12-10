// D-choices: CHOOSE (the server's SELECT by value name) picks the option labelled like the owner's answer, by code, in
// a menu (button + role=menu + menuitemradio), a radio group and a native select (jsdom, the real executor).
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
// jsdom has no layout: shown = not hidden (the real executor asks checkVisibility).
(w.Element as { prototype: { checkVisibility: (this: Element) => boolean } }).prototype.checkVisibility = function (this: Element) { return !this.closest("[hidden]"); };
const { select } = await import("./execute.ts");
const { choose } = await import("./choose.ts");
let at: Element | null = null;
(document as unknown as { elementFromPoint: () => Element | null }).elementFromPoint = () => at;

const req = (value: string) => ({ type: "do" as const, act: { op: "SELECT" as const, target_id: 0, value: "session.x", reason: "choose" }, value, deadline: Date.now() + 30_000 });

const MENU = `<button id="vis" aria-haspopup="menu" aria-controls="vm">Public</button>
<div role="menu" id="vm" hidden><div role="menuitemradio" aria-checked="true">Public</div><div role="menuitemradio" aria-checked="false">Private</div></div>`;
function wireMenu() {
  const b = document.getElementById("vis")!, m = document.getElementById("vm")!;
  b.addEventListener("click", () => { m.hidden = !m.hidden; });
  for (const it of Array.from(m.querySelectorAll("[role=menuitemradio]"))) it.addEventListener("click", () => {
    for (const x of Array.from(m.querySelectorAll("[role=menuitemradio]"))) x.setAttribute("aria-checked", String(x === it));
    b.textContent = it.textContent; m.hidden = true;
  });
  return b;
}

test("menu: the opener is pressed, then the item labelled like the answer (case does not count)", async () => {
  document.body.innerHTML = MENU;
  const b = wireMenu();
  at = b;
  assert.deepEqual(await select(b, req("private")), { ok: true });
  assert.equal(b.textContent, "Private");
  assert.equal(document.querySelector('[aria-checked="true"]')!.textContent, "Private");
});

test("menu: an answer that is no option is no_match, and nothing is picked", async () => {
  document.body.innerHTML = MENU;
  const b = wireMenu();
  assert.deepEqual(await select(b, req("Internal")), { ok: false, failure: "no_match" });
  assert.equal(b.textContent, "Public");
});

test("radio group: any radio of the group finds the one labelled like the answer", async () => {
  document.body.innerHTML = `<form><label><input type="radio" name="q" value="1"> Q1</label><label><input type="radio" name="q" value="3"> Q3</label></form>`;
  const first = document.querySelector("input")!;
  assert.deepEqual(await choose(first, "Q3", { shown: () => true, press: (e) => (e as HTMLElement).click(), settle: async (ok) => ok(), isGate: () => false }), "ok");
  assert.equal(document.querySelector<HTMLInputElement>("input:checked")!.value, "3");
});

test("native select keeps its own path: the option by its text", async () => {
  document.body.innerHTML = `<select><option value="">Select</option><option value="r1">GSTR-1</option><option value="r3b">GSTR-3B</option></select>`;
  const s = document.querySelector("select")!;
  assert.deepEqual(await select(s, req("GSTR-3B")), { ok: true });
  assert.equal(s.value, "r3b");
});

test("a plain button that opens nothing is no_match (CHOOSE is never a blind click)", async () => {
  document.body.innerHTML = `<button id="b">Continue</button>`;
  assert.deepEqual(await select(document.getElementById("b")!, req("Continue")), { ok: false, failure: "no_match" });
});

test("radio group through the executor's select(): the radio labelled like the answer", async () => {
  document.body.innerHTML = `<form><label><input type="radio" name="q" value="1"> Q1</label><label><input type="radio" name="q" value="3"> Q3</label></form>`;
  const first = document.querySelector("input")!;
  at = first;
  assert.deepEqual(await select(first, req("q3")), { ok: true });
  assert.equal(document.querySelector<HTMLInputElement>("input:checked")!.value, "3");
});

test("R4: an item that names a gate (Submit) is never clicked by CHOOSE; a plain action menu is not a choice", async () => {
  document.body.innerHTML = `<button id="a" aria-haspopup="menu" aria-controls="am">Mode</button>
<div role="menu" id="am"><div role="menuitemradio" aria-checked="false">Draft</div><div role="menuitemradio" aria-checked="false">Submit</div></div>`;
  let clicked = "";
  for (const it of Array.from(document.querySelectorAll("[role=menuitemradio]"))) it.addEventListener("click", () => { clicked = it.textContent ?? ""; });
  assert.deepEqual(await select(document.getElementById("a")!, req("Submit")), { ok: false, failure: "gate" });
  assert.equal(clicked, "", "nothing clicked");
  document.body.innerHTML = `<button id="b" aria-haspopup="menu" aria-controls="bm">Actions</button><div role="menu" id="bm"><div role="menuitem">Preview</div></div>`;
  assert.deepEqual(await select(document.getElementById("b")!, req("Preview")), { ok: false, failure: "no_match" }, "a plain menuitem is an action");
});

test("an opener with no popup of its own never picks from an unrelated menu that is shown", async () => {
  document.body.innerHTML = `<div role="menu"><div role="menuitemradio" aria-checked="false">Private</div></div><button id="o" aria-haspopup="true">Visibility</button>`;
  let clicked = false;
  document.querySelector("[role=menuitemradio]")!.addEventListener("click", () => { clicked = true; });
  const o = document.getElementById("o")!;
  const r = await choose(o, "Private", { shown: () => true, press: () => undefined, settle: async (ok) => ok(), isGate: () => false });
  assert.equal(r, "no_match");
  assert.equal(clicked, false);
});
