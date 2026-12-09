// B3 review: the REAL settle.ts wiring on jsdom (MutationObserver), driven the way execute.ts drives it. The old fixed
// 300 ms worker sleep covered a TYPE (which changes no observed attribute) whose result draws late; the quiet window
// must therefore start when the act ENDS, not at the last observed mutation.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { JSDOM } = createRequire(new URL("../../../web/package.json", import.meta.url))("jsdom") as { JSDOM: new (html: string, o?: object) => { window: object } };
const dom = new JSDOM("<!doctype html><body><input id='q'><ul id='list'></ul></body>", { pretendToBeVisual: true });
const w = dom.window as Record<string, unknown>;
for (const k of ["window", "document", "MutationObserver", "location", "HTMLElement", "Element", "Node", "getComputedStyle"]) {
  if (w[k] !== undefined) Object.defineProperty(globalThis, k, { value: w[k], configurable: true, writable: true });
}
Object.defineProperty(globalThis, "chrome", { value: { runtime: { id: "me" } }, configurable: true, writable: true });
const { whenQuiet } = await import("./settle.ts");
const { onExecuteMessage, waitReaction, quickReacted } = await import("./execute.ts");

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

test("a TYPE ends, the observer was already armed with a stale last change, content draws 40 ms after the act (inside the 80 ms quiet window): the snapshot wait covers it", async () => {
  await whenQuiet(); // arms the observer
  await sleep(400); // a quiet page: `last` is now stale (older than QUIET_MS)
  // The act: a TYPE (here a stale-target refusal; any reply goes through the same end-of-act path). No observed mutation.
  const replied = new Promise<unknown>((res) => onExecuteMessage({ type: "do", act: { op: "TYPE", target_id: 0, value: "client.name", reason: "x" }, value: "abc", deadline: Date.now() + 30_000 }, { id: "me" } as never, res as never));
  await replied;
  const t0 = performance.now();
  setTimeout(() => document.getElementById("list")!.appendChild(document.createElement("li")), 40); // autocomplete list: inside the quiet window, so the wait must run past it
  const r = await whenQuiet();
  const waited = performance.now() - t0;
  assert.ok(waited >= 40 + 80 - 5, `the snapshot waited for the late content: ${Math.round(waited)} ms (${r.why})`);
});

test("waitReaction needs the page to react on two polls in a row (a tooltip that comes and goes is not a reaction)", async () => {
  const leave = { left: () => false, wait: sleep };
  let n = 0;
  const t0 = Date.now();
  await waitReaction(leave, 1000, () => ++n === 2); // true once, then false again
  assert.ok(Date.now() - t0 >= 900, "a one-poll blip did not end the look early");
  let m = 0;
  const t1 = Date.now();
  await waitReaction(leave, 1000, () => ++m >= 2);
  assert.ok(Date.now() - t1 < 400, "a lasting change ends the look at once");
});

test("the poll look reads no text and scans no selectors: URL and node count only", () => {
  const reads: string[] = [];
  const qs = document.querySelectorAll.bind(document);
  document.querySelectorAll = ((s: string) => (reads.push(s), qs(s))) as typeof document.querySelectorAll;
  const nodes = document.getElementsByTagName("*").length;
  assert.equal(quickReacted({ href: location.href, nodes })(), false);
  assert.equal(quickReacted({ href: location.href, nodes: nodes + 1 })(), true);
  assert.deepEqual(reads, []);
  document.querySelectorAll = qs;
});

test("a request in flight (told by the net hook) holds whenQuiet, and an ended one releases it", async () => {
  const { net } = await import("./settle.ts");
  await whenQuiet();
  await sleep(120);
  net.start(901);
  setTimeout(() => net.end(901), 300);
  const t0 = performance.now();
  await whenQuiet();
  const waited = performance.now() - t0;
  assert.ok(waited >= 280, `held by the request: ${Math.round(waited)} ms`);
  assert.ok(waited < 700, `released after it ended: ${Math.round(waited)} ms`);
});
