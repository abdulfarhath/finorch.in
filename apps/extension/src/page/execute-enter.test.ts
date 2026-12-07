// CORE3-A2: the real executor's Enter path (type() with `submit`), on jsdom elements. jsdom lives in the web app's
// dependencies, so it is loaded from there; the page globals are set before the executor is imported.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { JSDOM } = createRequire(new URL("../../../web/package.json", import.meta.url))("jsdom") as { JSDOM: new (html: string, o?: object) => { window: object } };
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
const w = dom.window as Record<string, unknown>;
for (const k of ["window", "document", "HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement", "HTMLElement", "Element", "Node", "KeyboardEvent", "InputEvent", "Event", "MouseEvent", "PointerEvent", "getComputedStyle", "MutationObserver"]) {
  if (w[k] !== undefined) Object.defineProperty(globalThis, k, { value: w[k], configurable: true, writable: true });
}
const { type, mayPressEnter } = await import("./execute.ts");

const req = (submit: boolean, value = "husn") => ({
  type: "do" as const, act: { op: "TYPE" as const, target_id: 0, reason: "search", submit }, value, deadline: Date.now() + 30_000,
}) as unknown as Parameters<typeof type>[1];

/** Builds a page and returns the element `sel`, with a log of the submits the form saw. */
function page(html: string, sel: string, o: { handleKey?: boolean } = {}) {
  document.body.innerHTML = html;
  const el = document.querySelector(sel) as HTMLElement;
  const log = { keys: [] as string[], submits: 0 };
  for (const t of ["keydown", "keypress", "keyup"]) el.addEventListener(t, (e) => { log.keys.push(`${t}:${(e as KeyboardEvent).key}`); if (o.handleKey && t === "keydown") e.preventDefault(); });
  document.querySelector("form")?.addEventListener("submit", (e) => { log.submits++; e.preventDefault(); });
  return { el, log };
}
const enterKeys = (log: { keys: string[] }) => log.keys.filter((k) => k.endsWith(":Enter"));

test("a text input with submit: Enter goes to the page, and an unhandled key submits the form", async () => {
  const { el, log } = page('<form><input type="text" name="q"></form>', "input");
  assert.equal(mayPressEnter(el), true);
  assert.deepEqual(await type(el, req(true)), { ok: true });
  assert.ok(enterKeys(log).length >= 1, "the Enter key reached the box");
  assert.equal(log.submits, 1, "the page did not handle it: the form is submitted (requestSubmit)");
});

test("a page that handles the Enter key itself is not submitted a second time", async () => {
  const { el, log } = page('<form><input type="text" name="q"></form>', "input", { handleKey: true });
  assert.deepEqual(await type(el, req(true)), { ok: true });
  assert.equal(log.submits, 0, "a handled keydown: no extra submit");
});

test("with no submit flag nothing presses Enter", async () => {
  const { el, log } = page('<form><input type="text" name="q"></form>', "input");
  assert.deepEqual(await type(el, req(false)), { ok: true });
  assert.deepEqual(enterKeys(log), []);
  assert.equal(log.submits, 0);
});

test("a textarea (a message box) never gets Enter, even with submit", async () => {
  const { el, log } = page("<form><textarea name='m'></textarea></form>", "textarea");
  assert.equal(mayPressEnter(el), false);
  assert.deepEqual(await type(el, req(true)), { ok: true });
  assert.deepEqual(enterKeys(log), []);
  assert.equal(log.submits, 0);
});

test("a rich editor (contenteditable) never gets Enter", async () => {
  const { el } = page('<div contenteditable="true" id="ed"></div>', "#ed");
  assert.equal(mayPressEnter(el), false);
});

test("a form that holds a password box never gets Enter (a login form)", async () => {
  const { el, log } = page('<form><input type="text" name="user"><input type="password" name="p"></form>', "input[name=user]");
  assert.equal(mayPressEnter(el), false);
  assert.deepEqual(await type(el, req(true)), { ok: true });
  assert.deepEqual(enterKeys(log), []);
  assert.equal(log.submits, 0, "no submit of a login form");
});
