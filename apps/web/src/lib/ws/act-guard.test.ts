import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { afterFrame, beforeAct, GUARD, guardOf, noteAiCall, noteProgress, noteStatus, resetGuard, setTripHandler, sweep, type Trip } from "./act-guard.ts";

let now = 1_000_000;
const trips: { runId: string; t: Trip }[] = [];
beforeEach(() => {
  now = 1_000_000;
  resetGuard(() => now);
  trips.length = 0;
  setTripHandler("training", (runId, t) => { trips.push({ runId, t }); });
  setTripHandler("loop", (runId, t) => { trips.push({ runId, t }); });
});
const flush = () => new Promise((r) => setImmediate(r));
const open = (url: string, reason = "open the site") => ({ t: "do", act: { op: "OPEN", url, reason } });
const click = (id: number, reason = "press send") => ({ t: "do", act: { op: "CLICK", target_id: id, reason } });
const look = { t: "do", act: { op: "WAIT", reason: "snapshot" } };

test("the same act with no progress is stopped after REPEAT_CAP, with a card naming it and what blocked it", async () => {
  for (let i = 0; i < GUARD.REPEAT_CAP; i++) {
    assert.equal(beforeAct("r1", open("https://teams.cloud.microsoft/"), true), undefined);
    afterFrame("r1", { t: "result", ok: false, failure: "open_not_allowed" });
  }
  const t = beforeAct("r1", open("https://teams.cloud.microsoft/"), true);
  assert.equal(t?.kind, "repeat");
  await flush();
  assert.equal(trips.length, 1, "the handler is called once");
  assert.match(t!.lines[0]!, /open the site/);
  assert.match(t!.lines[0]!, /refusing to open teams\.cloud\.microsoft/);
  assert.ok(beforeAct("r1", click(3)), "every later act is blocked");
  await flush();
  assert.equal(trips.length, 1, "still one card");
});

test("a new page resets the counts: a long run that makes progress is never stopped", () => {
  for (let i = 0; i < 200; i++) {
    assert.equal(beforeAct("r2", click(1)), undefined, `act ${i}`);
    afterFrame("r2", { t: "snapshot", host: "a.test", snapshot: { page_sig: `p${i}`, url_path: "/" } });
  }
});

test("acts with no progress at all stop at NO_PROGRESS_ACTS even when each differs", () => {
  let t: Trip | undefined;
  for (let i = 0; i <= GUARD.NO_PROGRESS_ACTS && !t; i++) t = beforeAct("r3", click(i));
  assert.equal(t?.kind, "no_progress");
});

test("every refusal counts as a try: REFUSAL_CAP refusals in a row stop the run", async () => {
  for (let i = 0; i <= GUARD.REFUSAL_CAP; i++) afterFrame("r4", { t: "result", ok: false, failure: "paused" });
  assert.equal(guardOf("r4")?.tripped?.kind, "refusals");
  assert.match(guardOf("r4")!.tripped!.lines[0]!, /paused/);
});

test("looks while the run waits for the owner count only against the backstop; clicks count as always", () => {
  noteStatus("r5", "waiting_human", false, { register: true });
  for (let i = 0; i < GUARD.WAITING_LOOKS; i++) assert.equal(beforeAct("r5", look), undefined);
  let t: Trip | undefined;
  for (let i = 0; i <= GUARD.REPEAT_CAP && !t; i++) t = beforeAct("r5", click(2));
  assert.equal(t?.kind, "repeat", "a click loop is caught whatever the status says");
});

test("only an owner answer after the card lifts the block; an internal running bounce does not", () => {
  for (let i = 0; i <= GUARD.REPEAT_CAP; i++) beforeAct("r6", click(1));
  assert.ok(guardOf("r6")?.tripped);
  noteStatus("r6", "running", false); // the loop's own move, no wait in between
  assert.ok(guardOf("r6")?.tripped, "still blocked");
  noteStatus("r6", "waiting_human", false); // the card is up
  noteStatus("r6", "running", false); // the owner pressed Continue
  assert.equal(guardOf("r6")?.tripped, undefined);
  assert.equal(beforeAct("r6", click(1)), undefined);
});

test("watchdog: a running run with no frame for SILENT_MS is stopped; waiting runs and AI calls are not", () => {
  beforeAct("r7", click(1));
  noteStatus("r8", "waiting_human", false, { register: true });
  beforeAct("r9", click(1));
  noteAiCall("r9", "start");
  now += GUARD.SILENT_MS + 1;
  const out = sweep();
  assert.deepEqual(out.map((t) => t.kind), ["silent"]);
  assert.equal(guardOf("r7")?.tripped?.kind, "silent");
  assert.equal(guardOf("r8")?.tripped, undefined);
  assert.equal(guardOf("r9")?.tripped, undefined);
});

test("watchdog: frames but no progress for STALL_MS is stopped", () => {
  beforeAct("r10", click(1));
  for (let i = 0; i < 40; i++) {
    now += GUARD.STALL_MS / 40;
    afterFrame("r10", { t: "snapshot", host: "a.test", snapshot: { page_sig: "same", url_path: "/" } });
  }
  now += 1000;
  assert.deepEqual(sweep().map((t) => t.kind), ["stalled"]);
});

test("a step saved is progress; a terminal status forgets the run", () => {
  for (let i = 0; i < GUARD.REPEAT_CAP; i++) beforeAct("r11", click(1));
  noteProgress("r11", "step");
  assert.equal(beforeAct("r11", click(1)), undefined);
  noteStatus("r11", "done", true);
  assert.equal(guardOf("r11"), undefined);
});

test("the act key never holds a filled address's query", () => {
  for (let i = 0; i < GUARD.REPEAT_CAP; i++) beforeAct("r12", open(`https://s.test/search?q=secret${i}`));
  assert.equal(beforeAct("r12", open("https://s.test/search?q=other"))?.kind, "repeat", "same op + target + host/path = the same act");
  assert.doesNotMatch(JSON.stringify(guardOf("r12")), /secret|other/);
});

test("a wait with its card up still looks at most WAITING_LOOKS times (backstop), then waits for the owner", async () => {
  noteStatus("r13", "waiting_human", false, { register: true });
  let t: Trip | undefined;
  for (let i = 0; i <= GUARD.WAITING_LOOKS && !t; i++) t = beforeAct("r13", look);
  assert.equal(t?.kind, "no_progress");
  noteStatus("r13", "running", false); // the owner pressed done on the card that was up
  assert.equal(guardOf("r13")?.tripped, undefined, "the owner's answer lifts it");
});
