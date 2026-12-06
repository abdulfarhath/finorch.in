/**
 * loop 6.1 (SPEC-2 §2, §4.2): no banned word in any value of terms.ts.
 * Strings are checked as they are; functions are called with sample arguments and their output is checked.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as terms from "./terms.ts";

// D-167 (owner, 6 Dec): "skill" is the word on screen for a saved task; "subagent" (and "sub-agent") is now banned.
const BANNED = ["commander", "officer", "officers", "soldier", "soldiers", "subagent", "subagents", "sub-agent", "sub-agents",
  "session", "sessions",
  "gate", "gates", "sign", "signed", "draft", "drafts", "version", "versions", "mission", "missions",
  // the old product name (F-23: the product is FINORCH); checked in lower case, so every letter case fails
  "orchesh"];

/** Account and portal phrases that use "sign" in its plain meaning, not "save and sign" (R4 keeps the DSC step). */
const ALLOWED = [/\bsign (in|out|up)\b/g, /\bsign with your dsc\b/g];

function collect(v: unknown, path: string, out: Array<[string, string]>): void {
  if (typeof v === "string") out.push([path, v]);
  else if (typeof v === "function") {
    const f = v as (...a: unknown[]) => unknown;
    const n = Math.max(f.length, 1);
    for (const sample of [Array(n).fill("x"), Array(n).fill(2), Array(n).fill(1), Array(n).fill("router"), Array(n).fill("")]) {
      try { collect(f(...sample), `${path}()`, out); } catch { /* sample does not fit this function */ }
    }
  } else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) collect(x, `${path}.${k}`, out);
}

function bannedIn(s: string): string[] {
  let t = s.toLowerCase();
  for (const re of ALLOWED) t = t.replace(re, " ");
  return BANNED.filter((w) => new RegExp(`\\b${w}\\b`).test(t));
}

test("no banned word in any terms value", () => {
  const found: Array<[string, string]> = [];
  collect(terms, "terms", found);
  assert.ok(found.length > 300, "the scan reaches the values");
  const hits = found.flatMap(([p, s]) => bannedIn(s).map((w) => `${p}: "${w}" in "${s}"`));
  assert.deepEqual(hits, []);
});

test("the scan catches a banned word and lets sign out pass", () => {
  assert.deepEqual(bannedIn("save and sign"), ["sign"]);
  assert.deepEqual(bannedIn("v2, signed"), ["signed"]);
  assert.deepEqual(bannedIn("sign out"), []);
  assert.deepEqual(bannedIn("Sign with your DSC"), []);
  assert.deepEqual(bannedIn("The Subagent runs"), ["subagent"]);
  assert.deepEqual(bannedIn("2 sub-agents"), ["sub-agents"]);
  assert.deepEqual(bannedIn("2 skills"), []);
});

test("new keys: nav subagents, saveSubagent, helper", () => {
  // D-167: the code key stays `subagents`; the screen word is "skills".
  assert.equal(terms.SHELL_TERMS.nav.subagents, "skills");
  assert.equal(terms.TERMS.subagent, "skill");
  assert.equal(terms.TERMS.subagents, "skills");
  assert.equal(terms.TERMS.saveSubagent, "save");
  assert.equal(terms.TERMS.helper, "helper");
  assert.equal(terms.TERMS.orchestrator, "FINORCH");
});

// M9 H7: React's rules-of-hooks lint reads any call `X.useFoo(...)` as a hook call. A words function named like a hook
// (`useLabel`) called inside `.map()` was flagged as a hook in a callback. Words functions never start with "use" + capital.
test("no words function is named like a React hook", () => {
  const hookLike: string[] = [];
  for (const [group, value] of Object.entries(terms)) {
    if (!value || typeof value !== "object") continue;
    for (const [key, v] of Object.entries(value)) if (typeof v === "function" && /^use[A-Z0-9]/.test(key)) hookLike.push(`${group}.${key}`);
  }
  assert.deepEqual(hookLike, []);
});
