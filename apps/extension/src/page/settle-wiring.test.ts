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

// Lean tab: the real watcher on jsdom.
const { watchStats, armSettle } = await import("./settle.ts");

test("lean tab: the watcher is disconnected as soon as the quiet wait is over", async () => {
  await whenQuiet();
  assert.equal(watchStats.armed, false, "no observer left after the wait");
  const before = watchStats.records;
  for (let i = 0; i < 50; i++) document.getElementById("list")!.appendChild(document.createElement("li"));
  await sleep(20);
  assert.equal(watchStats.records, before, "a disconnected watcher counts nothing");
});

test("lean tab: a page that mutates without end is counted up to the cap, then the watcher drops itself", async () => {
  armSettle();
  const list = document.getElementById("list")!;
  for (let round = 0; round < 40; round++) {
    for (let i = 0; i < 100; i++) list.appendChild(document.createElement("li"));
    await sleep(0);
  }
  await sleep(20);
  assert.equal(watchStats.armed, false, "the cap disconnected the watcher");
  assert.ok(watchStats.records <= 2000 + 100 * 3, `records counted stay bounded (${watchStats.records})`);
  assert.ok(watchStats.capped >= 1);
});

// Lean tab, "big page" row: a large page that mutates all the time (a chat list that re-renders), many acts one after the other.
test("lean tab: big fast-mutating page, 40 acts: records counted per window and in all stay bounded, nothing stays armed", { timeout: 60_000 }, async () => {
  const list = document.getElementById("list")!;
  for (let i = 0; i < 3000; i++) list.appendChild(document.createElement("li")); // a big page
  const churn = setInterval(() => { // fast: a burst of 200 node changes every 2 ms
    for (let i = 0; i < 100; i++) list.appendChild(document.createElement("li"));
    for (let i = 0; i < 100 && list.firstChild; i++) list.removeChild(list.firstChild);
  }, 2);
  const acts = 40;
  const w0 = watchStats.windows;
  const perWindow: number[] = [];
  try {
    for (let n = 0; n < acts; n++) {
      armSettle(); // the act
      await whenQuiet(); // the snapshot after it
      perWindow.push(watchStats.records);
      assert.equal(watchStats.armed, false, `act ${n}: no watcher left after the wait`);
    }
  } finally { clearInterval(churn); }
  assert.ok(watchStats.windows - w0 <= acts + 1, `at most one watch window per act (${watchStats.windows - w0})`);
  const cap = 2000 + 200 * 3; // the cap plus the callback that crossed it (a few bursts at most)
  assert.ok(perWindow.every((n) => n <= cap), `no window counted more than the cap (max ${Math.max(...perWindow)})`);
  assert.ok(watchStats.capped >= 1, "the cap was reached on this page");
});

test("lean tab: two quiet waits at once: the first to end does not drop the watcher under the second", async () => {
  const a = whenQuiet();
  const b = whenQuiet();
  await a;
  assert.equal(watchStats.armed, true, "the second wait is still being watched");
  await b;
  assert.equal(watchStats.armed, false);
});
