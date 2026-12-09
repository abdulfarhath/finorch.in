// Q6 / D-vision (d): the mask classes on a REAL DOM (jsdom, layout stubbed by data-r="x,y,w,h"), the focus refusal and the
// after-capture view check. Fails without the fix: see docs in the commit message (each row was proven by breaking its rule).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { JSDOM } = createRequire(new URL("../../../web/package.json", import.meta.url))("jsdom") as { JSDOM: new (html: string, o?: object) => { window: Record<string, unknown> } };
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
const w = dom.window;
for (const k of ["window", "document", "Element", "HTMLElement", "Node", "ShadowRoot"]) Object.defineProperty(globalThis, k, { value: w[k], configurable: true, writable: true });
Object.assign(globalThis, { requestAnimationFrame: (f: () => void) => setTimeout(f, 0), getComputedStyle: (e: Element) => (w.getComputedStyle as (e: Element) => unknown)(e), innerWidth: 1200, innerHeight: 800, scrollX: 0, scrollY: 0, devicePixelRatio: 1 });
const rectOf = (el: Element) => {
  const a = el.getAttribute("data-r");
  if (!a && el.hasAttribute("popover")) return [{ left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800 } as DOMRect]; // the mask layer: full viewport
  if (!a) return [];
  const [x, y, ww, hh] = a.split(",").map(Number) as [number, number, number, number];
  return [{ left: x, top: y, width: ww, height: hh, right: x + ww, bottom: y + hh } as DOMRect];
};
(w.Element as { prototype: { getClientRects: unknown } }).prototype.getClientRects = function (this: Element) { return rectOf(this); };
(w.Range as { prototype: { getClientRects: unknown } }).prototype.getClientRects = () => [];
let closed: WeakMap<Element, ShadowRoot> = new WeakMap();
Object.assign(globalThis, { chrome: { runtime: { id: "me" }, dom: { openOrClosedShadowRoot: (e: Element) => closed.get(e) ?? e.shadowRoot ?? null } } });

const { boxes, onMaskMessage, viewSig } = await import("./mask.ts");
const { captureMasked } = await import("./vision.ts");
const { maskView } = await import("./snapshot.ts");
const { textHash } = await import("@orchesh/snapshot");

const set = (html: string) => { document.body.innerHTML = html; closed = new WeakMap(); maskView.dyn = new Set(); maskView.kept = new Map(); maskView.statics = new Set(); };
const covers = (b: number[][], x: number, y: number, ww: number, hh: number) => b.some(([bx, by, bw, bh]) => bx! <= x && by! <= y && bx! + bw! >= x + ww && by! + bh! >= y + hh);
const focusOf = () => { let r: unknown; onMaskMessage({ type: "mask", op: "focus" }, { id: "me" } as chrome.runtime.MessageSender, (x) => { r = x; }); return (r as { focus: string }).focus; };

test("every field class is covered: input types, textarea, select, contenteditable, password / OTP / card, role widgets", () => {
  set(`<input type="text" data-r="10,10,100,20" placeholder="PAN here"><input type="password" data-r="10,40,100,20">
    <input type="text" autocomplete="one-time-code" data-r="10,70,100,20"><input type="text" autocomplete="cc-number" data-r="10,100,100,20">
    <input type="checkbox" data-r="10,130,20,20"><textarea data-r="10,160,100,50"></textarea><select data-r="10,220,100,20"></select>
    <div contenteditable="true" data-r="10,250,100,20"></div><div contenteditable="plaintext-only" data-r="10,280,100,20"></div>
    <div role="textbox" data-r="10,310,100,20"></div><div role="spinbutton" data-r="10,340,100,20"></div>`);
  const b = boxes([], true);
  for (const y of [10, 40, 70, 100, 130]) assert.ok(covers(b, 10, y, y === 130 ? 20 : 100, 20), `input at y=${y}`);
  assert.ok(covers(b, 10, 160, 100, 50), "textarea");
  for (const y of [220, 250, 280, 310, 340]) assert.ok(covers(b, 10, y, 100, 20), `widget at y=${y}`);
  // ::placeholder: it is drawn inside the input's own box, and the box is covered whole (padded), so no placeholder pixel is left.
  assert.ok(covers(b, 10, 10, 100, 20), "the placeholder sits inside the covered input box");
});

test("a contenteditable=false element and a hidden input are not covered (nothing typed there)", () => {
  set(`<div contenteditable="false" data-r="10,10,100,20"></div><input type="hidden" data-r="10,40,100,20">`);
  assert.deepEqual(boxes([], true), []);
});

test("open shadow DOM: an input inside it is covered, nested too", () => {
  set(`<div id="h" data-r="0,0,10,10"></div>`);
  const host = document.getElementById("h")!;
  const sr = host.attachShadow({ mode: "open" });
  sr.innerHTML = `<div id="h2"></div>`;
  const inner = sr.getElementById("h2")!.attachShadow({ mode: "open" });
  inner.innerHTML = `<input data-r="300,300,100,20">`;
  assert.ok(covers(boxes([], true), 300, 300, 100, 20));
});

test("closed shadow DOM: the whole host box is covered, even with light children (and an open host is not)", () => {
  set(`<x-card id="c" data-r="200,200,300,100"><span>slotted</span></x-card><x-open id="o" data-r="600,200,50,50"></x-open>`);
  const c = document.getElementById("c")!;
  closed.set(c, c.attachShadow({ mode: "closed" }));
  document.getElementById("o")!.attachShadow({ mode: "open" });
  const b = boxes([], true);
  assert.ok(covers(b, 200, 200, 300, 100), "closed host covered whole");
  assert.equal(covers(b, 600, 200, 50, 50), false, "an open host is searched inside, not blanked");
});

test("a whole-box iframe and every canvas are covered", () => {
  set(`<iframe data-r="50,50,500,400"></iframe><canvas data-r="600,50,200,100"></canvas>`);
  const b = boxes([], true);
  assert.ok(covers(b, 50, 50, 500, 400) && covers(b, 600, 50, 200, 100));
});

test("an echoed value: the element the server named by id is covered whatever its text; a text that looks like a value is covered too", () => {
  set(`<p id="e" data-r="20,20,200,20">Hi chinnu</p><p data-r="20,60,200,20">PAN ABCDE1234F</p><p data-r="20,100,200,20">static words</p>`);
  maskView.statics = new Set([textHash("static words"), textHash("Hi chinnu")]); // "Hi chinnu" happens to be static text here: only the id covers it
  const el = document.getElementById("e")!;
  assert.equal(covers(boxes([], true), 20, 20, 200, 20), false, "not covered when the server named no id");
  // `refs` is the snapshot's id table of the page; the server names ids from it.
  return import("./snapshot.ts").then(({ refs }) => {
    (refs as Record<number, Element>)[7] = el;
    const b = boxes([7], true);
    assert.ok(covers(b, 20, 20, 200, 20), "named id covered");
    assert.ok(covers(b, 20, 60, 200, 20), "PAN-looking text covered");
    assert.equal(covers(b, 20, 100, 200, 20), false, "static page text stays visible (R3)");
    delete (refs as Record<number, Element>)[7];
  });
});

test("H1: dynamic text is boxed with no id and no value pattern; kept labels and static hashes stay visible", () => {
  set(`<p data-r="20,20,200,20">hi</p><p data-r="20,60,200,20">Chats</p><button data-r="20,100,100,20"><span>Send</span></button><p id="d"><i data-r="20,140,200,20">Fakecorp Testing</i></p>`);
  maskView.statics = new Set([textHash("Chats")]);
  maskView.kept = new Map([[document.querySelector("button")!, "Send"]]);
  const b = boxes([], true);
  assert.ok(covers(b, 20, 20, 200, 20), "a sent bubble 'hi': not static, boxed");
  assert.equal(covers(b, 20, 60, 200, 20), false, "static hash stays visible");
  assert.equal(covers(b, 20, 100, 100, 20), false, "text inside an element the snapshot labelled stays visible");
  assert.ok(covers(b, 20, 140, 200, 20), "text the snapshot did not keep is boxed even when no ref names it");
  document.getElementById("d")!.setAttribute("data-r", "20,170,200,20");
  maskView.dyn = new Set([document.getElementById("d")!]);
  assert.ok(covers(boxes([], true), 20, 170, 200, 20), "dynamic element by ref");
  assert.equal(covers(boxes([], false), 20, 20, 200, 20), false, "evidence mask (not vision) is unchanged");
});

test("M6: a closed shadow root nested in an OPEN root is covered (host whole; inputs inside found where the API enters it)", () => {
  set(`<div id="o" data-r="0,0,10,10"></div>`);
  const open = document.getElementById("o")!.attachShadow({ mode: "open" });
  open.innerHTML = `<x-inner id="ci" data-r="400,300,200,80"></x-inner>`;
  const ci = open.getElementById("ci")!;
  const cr = ci.attachShadow({ mode: "closed" });
  closed.set(ci, cr);
  cr.innerHTML = `<input data-r="700,500,100,20">`; // laid out outside the host box (fixed / overflow): only entering the root finds it
  const b = boxes([], true);
  assert.ok(covers(b, 400, 300, 200, 80), "nested closed host covered whole");
  assert.ok(covers(b, 700, 500, 100, 20), "the input inside the closed root");
  // No chrome.dom API: a custom element with nothing visible in the light DOM is treated as a closed host, also inside an open root.
  const dom0 = (globalThis as unknown as { chrome: { dom?: unknown } }).chrome.dom;
  delete (globalThis as unknown as { chrome: { dom?: unknown } }).chrome.dom;
  try {
    assert.ok(covers(boxes([], true), 400, 300, 200, 80), "without the API the nested host is still covered whole");
  } finally {
    (globalThis as unknown as { chrome: { dom?: unknown } }).chrome.dom = dom0;
  }
});

test("no capture while a secret field has the focus: password, one-time-code, pin-like, a frame, a closed-shadow host, even inside open shadow DOM", () => {
  set(`<input id="a" type="text"><input id="p" type="password"><input id="o" autocomplete="one-time-code"><input id="n" inputmode="numeric" maxlength="4"><iframe id="f"></iframe><div id="h"></div><x-c id="x"></x-c>`);
  const f = (id: string) => (document.getElementById(id) as HTMLElement).focus();
  f("a"); assert.equal(focusOf(), "none");
  for (const id of ["p", "o", "n"]) { f(id); assert.equal(focusOf(), "secret", id); }
  f("f"); assert.equal(focusOf(), "frame");
  const sr = document.getElementById("h")!.attachShadow({ mode: "open" });
  sr.innerHTML = `<input id="sp" type="password">`;
  (sr.getElementById("sp") as HTMLElement).focus();
  assert.equal(focusOf(), "secret", "found through the open shadow root");
  const x = document.getElementById("x")!;
  closed.set(x, x.attachShadow({ mode: "closed" }));
  x.setAttribute("tabindex", "0");
  x.focus();
  assert.equal(focusOf(), "frame", "a closed root hides its own focus");
});

test("after-capture re-check: a scroll, zoom or resize while the layer was up drops the image", async () => {
  const sig0 = viewSig();
  (globalThis as { scrollY: number }).scrollY = 40;
  assert.notEqual(viewSig(), sig0, "scroll is part of the view");
  (globalThis as { scrollY: number }).scrollY = 0;
  (globalThis as { devicePixelRatio: number }).devicePixelRatio = 2;
  assert.notEqual(viewSig(), sig0, "pixel ratio / zoom is part of the view");
  (globalThis as { devicePixelRatio: number }).devicePixelRatio = 1;
  (globalThis as { innerWidth: number }).innerWidth = 900;
  assert.notEqual(viewSig(), sig0, "viewport size is part of the view");
  (globalThis as { innerWidth: number }).innerWidth = 1200;
  const B: [number, number, number, number][] = [[1, 1, 10, 10]];
  const mk = (drawn: string | null, probed: string | null) => ({
    focus: async () => "none" as const, draw: async () => B, probe: async () => B, remove: async () => {}, capture: async () => "img", verify: async () => true,
    viewDrawn: () => drawn, viewProbed: () => probed,
  });
  assert.equal((await captureMasked(mk("a", "a"))).ok, true);
  assert.deepEqual(await captureMasked(mk("a", "b")), { ok: false, reason: "moved" });
  assert.deepEqual(await captureMasked(mk(null, "a")), { ok: false, reason: "moved" }, "unknown view = no image");
});

const lab = (m: [Element | null, string][]) => { maskView.kept = new Map(m as [Element, string][]); };

test("NEW-1: a row labelled from span[title] boxes its preview; an aria-label button boxes different inner text; the label text stays visible", () => {
  set(`<div role="listitem" id="row"><button id="b"><span title="Chinnu" data-r="20,20,100,20">Chinnu</span><span data-r="20,45,200,20">see you at 5pm</span><span data-r="320,20,40,20">12:41</span><span data-r="360,20,20,20">3</span></button></div>
    <button id="ab" aria-label="Pay now" data-r="20,100,100,30"><i data-r="25,105,80,20">Rs 4,200 due</i></button>`);
  lab([[document.getElementById("b"), "Chinnu"], [document.getElementById("ab"), "Pay now"]]);
  const b = boxes([], true);
  assert.equal(covers(b, 20, 20, 100, 20), false, "the label text itself stays visible");
  assert.ok(covers(b, 20, 45, 200, 20), "last-message preview boxed");
  assert.ok(covers(b, 320, 20, 40, 20), "time boxed");
  assert.ok(covers(b, 360, 20, 20, 20), "unread count boxed");
  assert.ok(covers(b, 25, 105, 80, 20), "inner text of an aria-label button boxed");
});

test("NEW-1: an element with no label and no shape is not kept (snapshot rule), so its text is boxed", () => {
  set(`<div id="r" role="radio" data-r="0,0,10,10"><span data-r="30,30,100,20">Secret option</span></div>`);
  assert.ok(covers(boxes([], true), 30, 30, 100, 20));
});

test("NEW-2: the mask layer's own closed root (returned by chrome.dom too) is not a closed host; the capture stays intact", async () => {
  set(`<input data-r="10,10,100,20">`);
  // the layer's own closed root is answered by the API like any root
  const own = new Map<Element, ShadowRoot>();
  const orig = (Element as unknown as { prototype: { attachShadow: (o: ShadowRootInit) => ShadowRoot } }).prototype.attachShadow;
  (Element as unknown as { prototype: { attachShadow: unknown } }).prototype.attachShadow = function (this: Element, o: ShadowRootInit) { const r = orig.call(this, o); if (o.mode === "closed") own.set(this, r); return r; };
  const g = globalThis as unknown as { chrome: { dom: { openOrClosedShadowRoot: (e: Element) => ShadowRoot | null } } };
  const prev = g.chrome.dom.openOrClosedShadowRoot;
  g.chrome.dom.openOrClosedShadowRoot = (e) => own.get(e) ?? prev(e);
  (HTMLElement as unknown as { prototype: Record<string, unknown> }).prototype.showPopover = function (this: HTMLElement) { this.setAttribute("data-open", "1"); };
  const m = (HTMLElement as unknown as { prototype: { matches: (s: string) => boolean } }).prototype;
  const om = m.matches;
  m.matches = function (this: HTMLElement, s: string) { return s === ":popover-open" ? this.hasAttribute("data-open") : om.call(this, s); };
  try {
    const sender = { id: "me" } as chrome.runtime.MessageSender;
    const { epoch } = await import("./snapshot.ts");
    const reply = await new Promise<{ ok: boolean; boxes: number[][] }>((res) => {
      const async_ = onMaskMessage({ type: "mask", op: "on", epoch, ids: [], vision: true }, sender, (r) => res(r as never));
      assert.equal(async_, true);
    });
    assert.equal(reply.ok, true, "intact: no full-viewport box from the layer itself");
    assert.equal(reply.boxes.length, 1, "only the input is boxed");
    onMaskMessage({ type: "mask", op: "off" }, sender, () => {});
  } finally {
    (Element as unknown as { prototype: { attachShadow: unknown } }).prototype.attachShadow = orig;
    g.chrome.dom.openOrClosedShadowRoot = prev;
    m.matches = om;
  }
});

test("NEW-3: img, picture, video, svg image and a CSS background-image are covered whatever their size", () => {
  set(`<img data-r="10,10,100,40"><picture data-r="10,60,100,40"></picture><video data-r="10,110,100,40"></video>
    <svg><image data-r="10,160,100,40"></image></svg><div style="background-image:url(blob:x)" data-r="10,210,100,40"></div><div style="background:none" data-r="10,260,100,40"></div>`);
  const b = boxes([], true);
  for (const y of [10, 60, 110, 160, 210]) assert.ok(covers(b, 10, y, 100, 40), `picture at y=${y}`);
  assert.equal(covers(b, 10, 260, 100, 40), false, "no image, no box");
  assert.equal(covers(boxes([], false), 10, 10, 100, 40), false, "evidence mask unchanged");
});
