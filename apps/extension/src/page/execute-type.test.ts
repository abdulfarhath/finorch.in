// 9 Dec: TYPE leaves exactly the value in the box, never old text plus new text (jsdom, real executor).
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
Object.defineProperty(globalThis, "getSelection", { value: () => document.getSelection(), configurable: true, writable: true });
// jsdom has no clipboard classes: minimal ones carry the pasted text.
class FakeDataTransfer { private d = new Map<string, string>(); setData(k: string, v: string) { this.d.set(k, v); } getData(k: string) { return this.d.get(k) ?? ""; } }
class FakeClipboardEvent extends (w.Event as typeof Event) { clipboardData: FakeDataTransfer | undefined; constructor(t: string, o: { clipboardData?: FakeDataTransfer } & EventInit) { super(t, o); this.clipboardData = o.clipboardData; } }
Object.defineProperty(globalThis, "DataTransfer", { value: FakeDataTransfer, configurable: true, writable: true });
Object.defineProperty(globalThis, "ClipboardEvent", { value: FakeClipboardEvent, configurable: true, writable: true });
const { type } = await import("./execute.ts");
const { setCdpSender } = await import("./cdp-client.ts");

const req = (value: string) => ({ type: "do" as const, act: { op: "TYPE" as const, target_id: 0, reason: "search" }, value, deadline: Date.now() + 30_000 }) as unknown as Parameters<typeof type>[1];

/** A debugger whose first insertText ignores the selection and appends (a page that lost the selection); later ones replace a full selection. */
function appendingRig() {
  let n = 0;
  const api: DebuggerApi = {
    attach: async () => {},
    detach: async () => {},
    sendCommand: async (_t, m, p) => {
      if (m === "Input.insertText") {
        const box = document.activeElement as HTMLInputElement;
        const text = (p as { text: string }).text;
        const whole = box.selectionStart === 0 && box.selectionEnd === box.value.length;
        box.value = n++ === 0 || !whole ? box.value + text : text;
      }
      return {};
    },
  };
  const c = createCdpInput(api);
  setCdpSender(async (a: CdpAsk) => c.run(1, a, { held: false, approving: false }));
}

test("a search box that kept 'hi' after the first insert: select all and replace once more, the box holds only the value", async () => {
  document.body.innerHTML = '<input id="s" type="text" value="hi">';
  const el = document.getElementById("s") as HTMLInputElement;
  appendingRig();
  assert.deepEqual(await type(el, req("chinnu")), { ok: true });
  assert.equal(el.value, "chinnu");
});

test("a rich box whose editor adds the text to the old text: the next way replaces, the box holds only the value", async () => {
  setCdpSender(undefined);
  document.body.innerHTML = '<div id="m" contenteditable="true">hi</div>';
  const el = document.getElementById("m") as HTMLElement;
  Object.defineProperty(el, "isContentEditable", { value: true });
  // The editor ignores the selection on a paste: it appends.
  el.addEventListener("paste", (e) => { el.textContent = `${el.textContent}${(e as unknown as FakeClipboardEvent).clipboardData?.getData("text/plain") ?? ""}`; });
  assert.deepEqual(await type(el, req("chinnu")), { ok: true });
  assert.equal((el.textContent ?? "").trim(), "chinnu");
});

test("review 4: a box that always appends the old text fails not_typed (old text is still there)", async () => {
  setCdpSender(undefined);
  document.body.innerHTML = '<input id="s" type="text" value="hi">';
  const el = document.getElementById("s") as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!;
  Object.defineProperty(el, "value", { get: () => "hichinnu", set: (x: string) => set.call(el, x), configurable: true });
  assert.deepEqual(await type(el, req("chinnu")), { ok: false, failure: "not_typed" });
});

test("review 4: autocomplete that adds a suffix to the typed value is typed", async () => {
  setCdpSender(undefined);
  document.body.innerHTML = '<input id="s" type="text" value="hi">';
  const el = document.getElementById("s") as HTMLInputElement;
  el.addEventListener("input", () => { if (el.value === "chin") el.value = "chinnu kumar"; });
  assert.deepEqual(await type(el, req("chin")), { ok: true });
  assert.equal(el.value, "chinnu kumar");
});

test("review 5: a PAN the page upper-cases is typed", async () => {
  setCdpSender(undefined);
  document.body.innerHTML = '<input id="s" type="text" value="">';
  const el = document.getElementById("s") as HTMLInputElement;
  el.addEventListener("input", () => { el.value = el.value.toUpperCase(); });
  assert.deepEqual(await type(el, req("abcde1234f")), { ok: true });
});

test("review 7: TYPE of an empty value clears the box and is ok", async () => {
  setCdpSender(undefined);
  document.body.innerHTML = '<input id="s" type="text" value="old">';
  const el = document.getElementById("s") as HTMLInputElement;
  assert.deepEqual(await type(el, req("")), { ok: true });
  assert.equal(el.value, "");
});

test("review 6: an emoji drawn as <img alt> in a rich box counts as its text", async () => {
  setCdpSender(undefined);
  document.body.innerHTML = '<div id="m" class="ProseMirror" contenteditable="true"></div>';
  const el = document.getElementById("m") as HTMLElement;
  Object.defineProperty(el, "isContentEditable", { value: true });
  el.addEventListener("paste", (e) => {
    const t = (e as unknown as FakeClipboardEvent).clipboardData?.getData("text/plain") ?? "";
    el.innerHTML = `hi <img alt="${t.slice(3)}" src="x">`;
  });
  assert.deepEqual(await type(el, req("hi \u{1F600}")), { ok: true });
});

test("live run 4: a read-only textarea and a rich box marked aria-readonly take no text (no_match), and nothing changes", async () => {
  setCdpSender(undefined);
  document.body.innerHTML = '<textarea id="t" readonly>{{sandbox}}</textarea><div id="m" contenteditable="true" aria-readonly="true">old</div>';
  const t = document.getElementById("t") as HTMLTextAreaElement;
  assert.deepEqual(await type(t, req("FINORCH test")), { ok: false, failure: "no_match" });
  assert.equal(t.value, "{{sandbox}}");
  const m = document.getElementById("m") as HTMLElement;
  Object.defineProperty(m, "isContentEditable", { value: true });
  assert.deepEqual(await type(m, req("FINORCH test")), { ok: false, failure: "no_match" });
  assert.equal(m.textContent, "old");
});

test("live run 4: a CodeMirror 6 box (.cm-content) is a rich editor: its own input draws the text, and a raw text node is never put in", async () => {
  setCdpSender(undefined);
  document.body.innerHTML = '<div class="cm-editor"><div id="c" class="cm-content" contenteditable="true"></div></div>';
  const el = document.getElementById("c") as HTMLElement;
  Object.defineProperty(el, "isContentEditable", { value: true });
  // The editor draws the text from its own document on beforeinput (as CodeMirror 6 does).
  el.addEventListener("beforeinput", (e) => {
    const ie = e as InputEvent;
    if (ie.inputType === "insertText" && ie.data) { e.preventDefault(); el.innerHTML = `<div class="cm-line">${ie.data}</div>`; }
  });
  assert.deepEqual(await type(el, req("FINORCH test 4821")), { ok: true });
  assert.equal(el.textContent, "FINORCH test 4821");
  // A frozen view (no handler took the text): not_typed, and no stray text node the editor's document does not hold.
  document.body.innerHTML = '<div class="cm-editor"><div id="f" class="cm-content" contenteditable="true"></div></div>';
  const frozen = document.getElementById("f") as HTMLElement;
  Object.defineProperty(frozen, "isContentEditable", { value: true });
  assert.deepEqual(await type(frozen, req("FINORCH test 4821")), { ok: false, failure: "not_typed" });
  assert.equal(frozen.textContent, "");
});
