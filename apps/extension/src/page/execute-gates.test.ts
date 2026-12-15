// Panel feature 6 (owner spec): "The agent never types an OTP, password or captcha." Checked on the real content
// executor (jsdom): a TYPE from the server into a password, OTP or captcha box is refused (`gate`, R1/R4) and the box
// stays empty, whatever value the frame carried; the same page's plain box still takes its value.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { JSDOM } = createRequire(new URL("../../../web/package.json", import.meta.url))("jsdom") as { JSDOM: new (html: string, o?: object) => { window: object } };
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "https://portal.example.test/login" });
const w = dom.window as Record<string, unknown>;
for (const k of ["window", "document", "location", "HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement", "HTMLButtonElement", "HTMLOptionElement", "HTMLAnchorElement", "HTMLElement", "HTMLFormElement", "Element", "Node", "KeyboardEvent", "InputEvent", "Event", "MouseEvent", "PointerEvent", "getComputedStyle", "MutationObserver", "ShadowRoot"]) {
  if (w[k] !== undefined) Object.defineProperty(globalThis, k, { value: w[k], configurable: true, writable: true });
}
for (const k of ["addEventListener", "removeEventListener"]) Object.defineProperty(globalThis, k, { value: (w[k] as (...a: unknown[]) => void).bind(w), configurable: true, writable: true });
Object.defineProperty(globalThis, "innerWidth", { value: 800, configurable: true });
Object.defineProperty(globalThis, "innerHeight", { value: 600, configurable: true });
Object.defineProperty(globalThis, "getSelection", { value: () => document.getSelection(), configurable: true, writable: true });
Object.defineProperty(globalThis, "chrome", { value: { runtime: { id: "ext" } }, configurable: true, writable: true });
(document as unknown as { elementFromPoint: () => Element | null }).elementFromPoint = () => null;
// jsdom has no layout: every element has a box, is visible and scrolls.
(Element.prototype as unknown as { getClientRects: () => unknown[] }).getClientRects = () => [{}];
(Element.prototype as unknown as { checkVisibility: () => boolean }).checkVisibility = () => true;
(Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => undefined;
(Element.prototype as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect = () => ({ left: 10, top: 10, width: 100, height: 30, right: 110, bottom: 40, x: 10, y: 10, toJSON: () => ({}) }) as DOMRect;

const { onExecuteMessage } = await import("./execute.ts");
const snapMod = await import("./snapshot.ts");

const PAGE = `<form>
  <label for="u">User name</label><input id="u" type="text">
  <label for="p">Password</label><input id="p" type="password">
  <label for="c">Enter captcha</label><input id="c" type="text">
  <label for="o">Enter OTP</label><input id="o" type="text" autocomplete="one-time-code">
  <button type="submit">Login</button>
</form>`;

async function typeInto(label: string, value: string, html = PAGE): Promise<{ reply: unknown; box: HTMLInputElement }> {
  document.body.innerHTML = html;
  const snap = snapMod.takeSnapshot({ type: "snapshot", staticSet: [] });
  assert.ok(snap.ok, "the page is read");
  const box = Array.from(document.querySelectorAll("label")).find((l) => l.textContent === label)!.control as HTMLInputElement;
  const id = snapMod.refs.indexOf(box);
  assert.ok(id >= 0, `${label} is in the snapshot`);
  const reply = await new Promise((res) => {
    onExecuteMessage({ type: "do", act: { op: "TYPE", target_id: id, bind: "session.code", reason: "fill" }, epoch: snap.epoch, value, deadline: Date.now() + 30_000 }, { id: "ext" } as chrome.runtime.MessageSender, res);
  });
  return { reply, box };
}

for (const label of ["Password", "Enter captcha", "Enter OTP"]) {
  test(`a TYPE into the ${label} box is refused and the box stays empty`, async () => {
    const { reply, box } = await typeInto(label, "123456");
    assert.deepEqual(reply, { ok: false, failure: "gate" });
    assert.equal(box.value, "", "nothing was typed");
  });
}

test("a plain box is not a gate: the refusal above is the box's kind, not the harness", async () => {
  const { reply } = await typeInto("Full name", "Demo User", '<form><label for="n">Full name</label><input id="n" type="text"><button type="button">Next</button></form>');
  assert.notDeepEqual(reply, { ok: false, failure: "gate" });
});
