// CORE2-5 phase 2, SPEC-5 A1: "paused" had 7 causes. Each gets its own state: token cap / no key, site rule and
// could not open wait for the user (waiting_human + gate SETUP); page changed needs repair; the rest stay paused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setupLines, waitKind } from "./wait-kind.ts";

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
