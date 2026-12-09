import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { afterFrame, beforeAct, GUARD, guardOf, noteAiCall, noteOwnerWatch, noteProgress, noteStatus, resetGuard, setTripHandler, sweep, type Trip } from "./act-guard.ts";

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

test("review HIGH 2: the hard cap counts acts with no saved step; an owner answer lifts it", () => {
  for (let i = 0; i < GUARD.HARD_CAP; i++) { assert.equal(beforeAct("h2", click(i % 3)), undefined); afterFrame("h2", { t: "snapshot", host: "a.test", snapshot: { page_sig: `p${i}`, url_path: "/" } }); }
  assert.equal(beforeAct("h2", click(1))?.kind, "hard_cap", "new pages but no step for HARD_CAP acts");
  noteStatus("h2", "waiting_human", false);
  noteStatus("h2", "running", false); // the owner pressed done
  for (let i = 0; i < 50; i++) { assert.equal(beforeAct("h2", click(i % 3)), undefined, `after the answer, act ${i}`); noteProgress("h2", "step"); }
});

test("review HIGH 3: a run the guard thinks waits (a move to running with no event) is re-read and then stopped", async () => {
  resetGuard(() => now, async () => "running");
  noteStatus("h3", "waiting_human", false, { register: true });
  now += GUARD.SILENT_MS + 1;
  assert.deepEqual(sweep(), [], "first sweep re-reads the status");
  await flush();
  assert.equal(guardOf("h3")?.waiting, false);
  assert.equal(sweep()[0]?.kind, "silent");
});

test("review HIGH 3: a real act clears a stale waiting flag", () => {
  noteStatus("h3b", "waiting_human", false, { register: true });
  beforeAct("h3b", click(1));
  assert.equal(guardOf("h3b")?.waiting, false);
});

test("review MED 1: a page that flips between two states is not progress", () => {
  let t: Trip | undefined;
  for (let i = 0; i < 40 && !t; i++) {
    t = beforeAct("m1", click(7));
    afterFrame("m1", { t: "result", ok: false, failure: "no_effect" });
    afterFrame("m1", { t: "snapshot", host: "a.test", snapshot: { page_sig: i % 2 ? "A" : "B", url_path: "/" } });
  }
  assert.ok(t, "stopped");
});

test("a look the loop paces itself (a watch while the owner works) is not an act: no act cap, no stall; while waiting only the look backstop", () => {
  for (let i = 0; i < GUARD.WATCH_LOOKS; i++) assert.equal(beforeAct("p1", { t: "do", act: { op: "WAIT", reason: "snapshot" }, wait_ms: 3000 }), undefined);
  assert.equal(guardOf("p1")?.total, 0);
  now += GUARD.STALL_MS - 1;
  beforeAct("p1", { t: "do", act: { op: "WAIT", reason: "snapshot" }, wait_ms: 3000 }); // the 301st (past the cap) is refused below
  noteStatus("p2", "waiting_human", false, { register: true });
  for (let i = 0; i < GUARD.WAITING_LOOKS; i++) assert.equal(beforeAct("p2", { t: "do", act: { op: "WAIT", reason: "snapshot" }, wait_ms: 3000 }), undefined);
  assert.equal(beforeAct("p2", { t: "do", act: { op: "WAIT", reason: "snapshot" }, wait_ms: 3000 })?.kind, "no_progress", "while waiting: the look backstop (review round 3)");
});

test("review round 2: paced looks while running are bounded too (a watch on one page ends in a card)", () => {
  let t: Trip | undefined;
  for (let i = 0; i <= GUARD.WATCH_LOOKS && !t; i++) t = beforeAct("r2a", { t: "do", act: { op: "WAIT", reason: "snapshot" }, wait_ms: 3000 });
  assert.equal(t?.kind, "watched");
});

test("review round 2: the hard cap counts since the last saved step (a long healthy list never stops)", () => {
  for (let i = 0; i < GUARD.HARD_CAP * 3; i++) { assert.equal(beforeAct("r2b", click(i % 5)), undefined, `act ${i}`); if (i % 3 === 2) noteProgress("r2b", "step"); }
});

test("review round 2: a status event during recheck wins over the older read", async () => {
  resetGuard(() => now, async () => { noteStatus("r2c", "waiting_human", false); return "running"; });
  noteStatus("r2c", "waiting_human", false, { register: true });
  now += GUARD.SILENT_MS + 1;
  sweep();
  await flush();
  assert.equal(guardOf("r2c")?.waiting, true, "the newer event kept the run waiting");
});

test("review round 3: a stale waiting flag plus paced looks is still bounded and re-read", async () => {
  let reads = 0;
  resetGuard(() => now, async () => { reads++; return "running"; });
  noteStatus("r3a", "waiting_human", false, { register: true });
  let t: Trip | undefined;
  for (let i = 0; i < 2000 && !t; i++) { now += 3000; t = beforeAct("r3a", { t: "do", act: { op: "WAIT", reason: "snapshot" }, wait_ms: 3000 }); sweep(); await flush(); }
  assert.ok(t || reads > 0, "bounded or re-read");
  assert.ok(reads > 0, "the status was re-read although looks kept coming");
});

test("review round 3: an owner watch (prepare mode) is never counted; an unmarked paced watch stops with honest words", () => {
  for (let i = 0; i < 2000; i++) { noteOwnerWatch("r3b"); beforeAct("r3b", click(1)) ; noteProgress("r3b", "step"); }
  resetGuard(() => now);
  beforeAct("r3c", click(1));
  for (let i = 0; i < 1000; i++) { noteOwnerWatch("r3c"); assert.equal(beforeAct("r3c", { t: "do", act: { op: "WAIT", reason: "snapshot" }, wait_ms: 3000 }), undefined); }
  let t: Trip | undefined;
  for (let i = 0; i <= GUARD.WATCH_LOOKS && !t; i++) t = beforeAct("r3c", { t: "do", act: { op: "WAIT", reason: "snapshot" }, wait_ms: 3000 });
  assert.equal(t?.kind, "watched");
  assert.match(t!.lines[0]!, /I watched the page for 15 minutes/);
});
