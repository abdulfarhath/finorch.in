// Live run 4 (ti-drag): DRAG drops an item onto a place with real HTML5 drag events and one shared DataTransfer,
// then the pointer way for pages with their own mouse code (jsdom, real executor).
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
// jsdom has no drag classes: minimal ones, the DataTransfer carrying what dragstart set to the drop.
class FakeDataTransfer { effectAllowed = "all"; dropEffect = "none"; private d = new Map<string, string>(); setData(k: string, v: string) { this.d.set(k, v); } getData(k: string) { return this.d.get(k) ?? ""; } }
class FakeDragEvent extends (w.MouseEvent as typeof MouseEvent) { dataTransfer: FakeDataTransfer | null; constructor(t: string, o: { dataTransfer?: FakeDataTransfer | null } & MouseEventInit) { super(t, o); this.dataTransfer = o.dataTransfer ?? null; } }
Object.defineProperty(globalThis, "DataTransfer", { value: FakeDataTransfer, configurable: true, writable: true });
Object.defineProperty(globalThis, "DragEvent", { value: FakeDragEvent, configurable: true, writable: true });
(document as { elementFromPoint?: unknown }).elementFromPoint = () => null;
const { drag } = await import("./execute.ts");

type DragLike = Event & { dataTransfer: FakeDataTransfer };

/** the-internet.herokuapp.com/drag_and_drop's own script: the two columns swap their HTML through the DataTransfer. */
function internetPage(): { a: HTMLElement; b: HTMLElement; log: string[] } {
  document.body.innerHTML = '<div id="columns"><div class="column" id="column-a" draggable="true"><header>A</header></div><div class="column" id="column-b" draggable="true"><header>B</header></div></div>';
  const log: string[] = [];
  let src: HTMLElement | null = null;
  for (const col of Array.from(document.querySelectorAll<HTMLElement>(".column"))) {
    col.addEventListener("dragstart", (e) => { log.push("dragstart"); src = col; (e as unknown as DragLike).dataTransfer.effectAllowed = "move"; (e as unknown as DragLike).dataTransfer.setData("text/html", col.innerHTML); });
    col.addEventListener("dragenter", () => { log.push("dragenter"); col.classList.add("over"); });
    col.addEventListener("dragover", (e) => { log.push("dragover"); e.preventDefault(); (e as unknown as DragLike).dataTransfer.dropEffect = "move"; });
    col.addEventListener("dragleave", () => col.classList.remove("over"));
    col.addEventListener("drop", (e) => {
      log.push("drop");
      e.stopPropagation();
      if (src && src !== col) { src.innerHTML = col.innerHTML; col.innerHTML = (e as unknown as DragLike).dataTransfer.getData("text/html"); }
    });
    col.addEventListener("dragend", () => { log.push("dragend"); for (const c of Array.from(document.querySelectorAll(".column"))) c.classList.remove("over"); });
  }
  return { a: document.getElementById("column-a")!, b: document.getElementById("column-b")!, log };
}

test("the-internet drag_and_drop: A dropped onto B swaps the columns, with one DataTransfer from dragstart to drop", async () => {
  const { a, b, log } = internetPage();
  const r = await drag(a, b);
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(log, ["dragstart", "dragenter", "dragover", "drop", "dragend"]);
  assert.equal(a.textContent, "B");
  assert.equal(b.textContent, "A");
  assert.equal(document.querySelectorAll(".over").length, 0);
});

test("the item is the draggable parent of the snapshot element (a header inside the column)", async () => {
  const { a, b } = internetPage();
  const r = await drag(a.querySelector("header")!, b);
  assert.equal(r.ok, true);
  assert.equal(a.textContent, "B");
});

test("a place that does not take the drop (dragover not cancelled) gets no drop event, as in a browser", async () => {
  document.body.innerHTML = '<ul><li id="i" draggable="true">Item</li></ul><div id="p">Place</div>';
  const log: string[] = [];
  const place = document.getElementById("p")!;
  for (const t of ["dragenter", "dragover", "drop", "dragleave"]) place.addEventListener(t, () => log.push(t));
  const r = await drag(document.getElementById("i")!, place);
  assert.deepEqual(r, { ok: false, failure: "no_effect" });
  assert.deepEqual(log, ["dragenter", "dragover", "dragleave"]);
});

test("a page with its own mouse code: the pointer way moves the item into the place", async () => {
  document.body.innerHTML = '<ul id="todo"><li id="i">Task one</li></ul><ul id="done"></ul>';
  const item = document.getElementById("i")!;
  const done = document.getElementById("done")!;
  let held: HTMLElement | null = null;
  item.addEventListener("mousedown", () => { held = item; });
  done.addEventListener("mouseup", () => { if (held) done.appendChild(held); held = null; });
  const r = await drag(item, done);
  assert.equal(r.ok, true);
  assert.equal(item.parentElement, done);
});

test("nothing reacts to either way: no_effect", async () => {
  document.body.innerHTML = '<div id="i" draggable="true">Item</div><div id="p">Place</div>';
  const r = await drag(document.getElementById("i")!, document.getElementById("p")!);
  assert.deepEqual(r, { ok: false, failure: "no_effect" });
});

test("R1: a drop onto a pay button is a gate, and no drag event is sent", async () => {
  document.body.innerHTML = '<div id="i" draggable="true">Item</div><button id="pay" type="submit">Pay now</button>';
  const log: string[] = [];
  const item = document.getElementById("i")!;
  item.addEventListener("dragstart", () => log.push("dragstart"));
  const r = await drag(item, document.getElementById("pay")!);
  assert.deepEqual(r, { ok: false, failure: "gate" });
  assert.deepEqual(log, []);
});

test("an item dropped onto itself or its own child is refused", async () => {
  document.body.innerHTML = '<div id="i" draggable="true"><span id="c">Item</span></div>';
  assert.deepEqual(await drag(document.getElementById("i")!, document.getElementById("c")!), { ok: false, failure: "invalid_act" });
});
