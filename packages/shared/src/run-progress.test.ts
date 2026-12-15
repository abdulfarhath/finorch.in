// Panel features 5 and 6: the checklist the server sends and the words of a user's turn.
import assert from "node:assert/strict";
import { test } from "node:test";
import { TAKE_CONTROL_TERMS, PROGRESS_TERMS, planProgress, turnStep, zPlanProgress } from "./run-progress.ts";
import { zServerFrame } from "./ext-protocol.ts";

const PLAN = ["Open WhatsApp", "Search for [session.contact]", "Type the message", "You press Send"];

test("ticks only up to planDone; the next item is the spinner, the rest grey", () => {
  const p = planProgress(PLAN, 1, { kind: "working" })!;
  assert.equal(p.done, 1);
  assert.deepEqual(p.items.map((i) => i.state), ["done", "now", "todo", "todo"]);
  assert.equal(p.items[1]!.text, "Search for", "a value name never shows");
  assert.ok(zPlanProgress.safeParse(p).success);
});

test("a run that waits for the user: the next item is theirs; a 'You …' item is theirs while working too", () => {
  assert.deepEqual(planProgress(PLAN, 2, { kind: "you" })!.items.map((i) => i.state), ["done", "done", "you", "todo"]);
  assert.deepEqual(planProgress(PLAN, 3, { kind: "working" })!.items.map((i) => i.state), ["done", "done", "done", "you"]);
});

test("a failed step: a red cross with a short reason; a finished run keeps the rest grey", () => {
  const f = planProgress(PLAN, 1, { kind: "fail", why: "tried 3 times; the button did not answer" })!;
  assert.equal(f.items[1]!.state, "fail");
  assert.equal(f.items[1]!.why, "tried 3 times; the button did not answer");
  assert.deepEqual(planProgress(PLAN, 4, { kind: "idle" })!.items.map((i) => i.state), ["done", "done", "done", "done"]);
  assert.deepEqual(planProgress(PLAN, 2, { kind: "idle" })!.items.map((i) => i.state), ["done", "done", "todo", "todo"]);
});

test("no plan: no checklist; planDone is clamped to the list", () => {
  assert.equal(planProgress(undefined, 3, { kind: "working" }), undefined);
  assert.equal(planProgress([], 0, { kind: "working" }), undefined);
  assert.equal(planProgress(PLAN, 99, { kind: "working" })!.done, 4);
  assert.equal(planProgress(PLAN, -2, { kind: "working" })!.done, 0);
});

test("the schema refuses a checklist whose ticks are not the first `done` items", () => {
  assert.equal(zPlanProgress.safeParse({ items: [{ text: "a", state: "todo" }, { text: "b", state: "done" }], done: 1 }).success, false);
  assert.equal(zPlanProgress.safeParse({ items: [{ text: "a", state: "done" }], done: 2 }).success, false);
});

test("the progress frame takes a plan; a bad plan is dropped, never the frame", () => {
  const base = { t: "progress", run_id: "r", seq: 1, saved: 0, steps: [] };
  const ok = zServerFrame.safeParse({ ...base, plan: planProgress(PLAN, 1, { kind: "working" }) });
  assert.ok(ok.success && ok.data.t === "progress" && ok.data.plan?.done === 1);
  const bad = zServerFrame.safeParse({ ...base, plan: { items: [], done: 5 } });
  assert.ok(bad.success && bad.data.t === "progress" && bad.data.plan === undefined);
});

test("the user_control frame: on / off only", () => {
  assert.ok(zServerFrame.safeParse({ t: "user_control", run_id: "r", seq: 2, on: true }).success);
  assert.equal(zServerFrame.safeParse({ t: "user_control", run_id: "r", seq: 2 }).success, false);
});

test("words: X of Y steps, Updated, Waiting for you, Your turn", () => {
  assert.equal(PROGRESS_TERMS.count(2, 5), "2 of 5 steps");
  assert.equal(PROGRESS_TERMS.count(1, 1), "1 of 1 step");
  assert.equal(PROGRESS_TERMS.updated("3:04 PM"), "Updated 3:04 PM");
  assert.equal(PROGRESS_TERMS.waiting, "Waiting for you");
  assert.equal(TAKE_CONTROL_TERMS.yourTurn(turnStep({ kind: "CAPTCHA" })), "Your turn: Type the captcha");
  assert.equal(turnStep({ kind: "OTP" }), "Enter the OTP");
  assert.equal(turnStep({ kind: "DSC" }), "Sign with your DSC");
  assert.equal(turnStep({ kind: "EVC" }), "Verify with EVC");
  assert.equal(turnStep({ kind: "BOT" }), "Pass the bot check");
  assert.equal(turnStep({ kind: "SUBMIT", declined: true }), "Submit it yourself");
  assert.equal(turnStep({ kind: "BLOCKED", intent: "click [session.x] Save" }), "click Save");
});
