// CORE2-5 phase 2, SPEC-5 A1: "paused" had 7 causes. Each gets its own state: token cap / no key, site rule and
// could not open wait for the user (waiting_human + gate SETUP); page changed needs repair; the rest stay paused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixedBy, isSetupStep, limitFixes, setupStep, setupLines, waitKind } from "./wait-kind.ts";

test("A1: token cap, no key, site rule and could not open are a SETUP wait (waiting_human), not paused", () => {
  for (const c of ["LIMIT_REACHED", "KEY_FAILED", "RULE_STOP", "OPEN_FAILED"] as const) assert.equal(waitKind(c), "setup", c);
});

test("A1: a changed page needs repair; anything else stays a plain pause", () => {
  assert.equal(waitKind("PAGE_CHANGED"), "needs_repair");
  assert.equal(waitKind("UNKNOWN"), "paused");
});

test("A1: the SETUP card says what to fix in full (lines of at most 120 characters, never cut mid-word)", () => {
  const long = `Step "open the inbox": your site rule for mail.example.com is stop, so FINORCH does not open it. Change it in Settings → Site rules, then resume.`;
  const lines = setupLines(long);
  assert.equal(lines[0], "Waiting for you: fix this, then press done.", "D-rev21: one word, the card's button (done)");
  assert.ok(lines.every((l) => l.length <= 120));
  assert.equal(lines.slice(1).join(" "), long);
  assert.ok(lines.length <= 6);
});

// D-core2-5g: a SETUP wait says its cause in its gate's step id, so fixing that cause in Settings (a new or valid API
// key, a higher monthly limit) lets only the runs that wait on it go on by themselves (once per fix).
test("D-core2-5g: each A1 cause marks its SETUP gate; a plain pause has no marker", () => {
  assert.equal(setupStep("KEY_FAILED"), "~setup:key");
  assert.equal(setupStep("LIMIT_REACHED"), "~setup:limit");
  assert.equal(setupStep("LIMIT_REACHED", { runCap: true }), "~setup:cap", "the run's own cap is not the monthly limit");
  assert.equal(setupStep("RULE_STOP"), "~setup:rule");
  assert.equal(setupStep("OPEN_FAILED"), "~setup:open");
  assert.equal(setupStep("UNKNOWN"), null);
  assert.equal(setupStep("PAGE_CHANGED"), null);
  for (const c of ["KEY_FAILED", "LIMIT_REACHED", "RULE_STOP", "OPEN_FAILED"] as const) assert.ok(!setupStep(c)!.startsWith("~hold:"), "never a browser hold");
});

test("D-r15: no credit is its own SETUP cause (~setup:credit): a key test in Settings does not end it, done does", () => {
  assert.equal(setupStep("KEY_FAILED", { credit: true }), "~setup:credit");
  assert.equal(waitKind("KEY_FAILED"), "setup", "a wait for the user, not a site error or a plain pause");
  assert.equal(isSetupStep("~setup:credit"), true);
  assert.equal(fixedBy("key", "SETUP", "~setup:credit"), false);
  assert.equal(fixedBy("limit", "SETUP", "~setup:credit"), false);
});

test("D-core2-5g: a key fixes only a key wait; a raised limit fixes only a monthly-limit wait", () => {
  assert.equal(fixedBy("key", "SETUP", "~setup:key"), true);
  assert.equal(fixedBy("key", "SETUP", "~setup:limit"), false);
  assert.equal(fixedBy("limit", "SETUP", "~setup:limit"), true);
  assert.equal(fixedBy("limit", "SETUP", "~setup:cap"), false, "the run cap does not change with the monthly limit");
  assert.equal(fixedBy("limit", "SETUP", "~setup:key"), false);
  for (const f of ["key", "limit"] as const) {
    assert.equal(fixedBy(f, "SETUP", "~setup:rule"), false);
    assert.equal(fixedBy(f, "SETUP", "~hold:browser"), false, "a browser hold ends on reconnect only");
    assert.equal(fixedBy(f, "SETUP", null), false, "an old SETUP gate without a cause waits for continue");
    assert.equal(fixedBy(f, "LOGIN", `~setup:${f}`), false, "only a SETUP gate");
  }
});

test("D-rev23: a new limit lets a limit wait go on only when it is above the tokens used this month", () => {
  assert.equal(limitFixes(2_000_000, 150_000), true);
  assert.equal(limitFixes(150_000, 150_000), false, "equal to the use: the next AI call stops again");
  assert.equal(limitFixes(100_000, 150_000), false, "raised but still below the use");
  assert.equal(limitFixes(10_000, 0), true);
});
