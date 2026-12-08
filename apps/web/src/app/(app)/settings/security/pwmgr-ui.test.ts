/** Feature #12: the password-manager settings UI: words, secret inputs, nothing secret to the client. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PWMGR_TERMS } from "@orchesh/shared";

const comp = readFileSync(new URL("./PasswordManagers.tsx", import.meta.url), "utf8");
const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");

test("the component reads every word from PWMGR_TERMS (no English text in JSX)", () => {
  assert.match(comp, /PWMGR_TERMS as T/);
  const jsxText = [...comp.matchAll(/>([^<>{}\n]*[A-Za-z]{3,}[^<>{}\n]*)</g)].map((m) => m[1].trim()).filter((t) => t && !t.startsWith("Promise"));  // "Promise<{" is a type, not JSX
  assert.deepEqual(jsxText, []);
  for (const k of ["heading", "help", "connect", "test", "disconnect", "winsHeading", "winsVault", "winsPm", "winsHelp", "saved", "testOk", "disconnected"]) {
    assert.ok(comp.includes(`T.${k}`), `uses T.${k}`);
  }
});

test("secret inputs are type=password with autocomplete off and a label", () => {
  assert.match(comp, /type=\{f\.secret \? "password" : "text"\}/);
  assert.match(comp, /autoComplete="off"/);
  assert.match(comp, /<label htmlFor=\{id\}>/);
  assert.match(comp, /role="status"/);
});

test("typed values are cleared after submit, success or not", () => {
  assert.match(comp, /finally \{\s*setValues\(\(v\) => \(\{ \.\.\.v, \[provider\]: \{\} \}\)\)/);
});

test("the page passes no secret, token or sealed field to the client", () => {
  assert.doesNotMatch(page, /tokenCiphertext|getPmSource|openPmSecret/);
  assert.doesNotMatch(page, /\bsecret\s*:|\btoken\s*:/);
  assert.match(page, /accountLabel/);
});

test("PWMGR_TERMS has no banned word", () => {
  const all = JSON.stringify(PWMGR_TERMS).toLowerCase();
  for (const w of ["subagent", "sub-agent", "orchesh", "commander", "officer", "soldier"]) assert.ok(!all.includes(w), w);
});
