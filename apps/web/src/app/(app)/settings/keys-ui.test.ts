/** D-provider1: Settings › api key UI: provider picker before the key, password input, the warning, nothing secret sent. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SETTINGS_TERMS } from "@orchesh/shared";

const comp = readFileSync(new URL("./KeysPanel.tsx", import.meta.url), "utf8");
const page = readFileSync(new URL("./usage/page.tsx", import.meta.url), "utf8");
const actions = readFileSync(new URL("./keys-actions.ts", import.meta.url), "utf8");

test("the provider picker comes before the key field; the key is a password input with autocomplete off", () => {
  const picker = comp.indexOf('aria-labelledby="key-provider-l"');
  const key = comp.indexOf('field("key-value", "apiKey"');
  assert.ok(picker > 0 && key > picker);
  assert.match(comp, /field\("key-value", "apiKey", T\.keyField, [^)]*\{ type: "password" \}\)/);
  assert.match(comp, /autoComplete="off"/);
  assert.match(comp, /aria-pressed=\{provider === p\}/);
});

test("the warning on other providers is on screen whenever one is picked or active, and Anthropic is marked recommended", () => {
  assert.match(SETTINGS_TERMS.otherProviderWarning, /untested/);
  assert.match(SETTINGS_TERMS.otherProviderWarning, /more mistakes/);
  assert.match(SETTINGS_TERMS.otherProviderWarning, /Anthropic is recommended/);
  assert.equal(comp.match(/T\.otherProviderWarning/g)?.length, 3);
  assert.match(comp, /T\.recommended/);
});

test("the browser gets the last 4 only: the page selects no ciphertext or base URL; the key is shown masked", () => {
  assert.doesNotMatch(page, /keyCiphertext|baseUrl/);
  assert.match(page, /last4: apiKeys\.keyLast4/);
  assert.match(comp, /T\.keyMask\(k\.last4\)/);
  assert.equal(SETTINGS_TERMS.keyMask("WXYZ"), "…WXYZ");
});

test("server actions never return, log or audit the key", () => {
  assert.doesNotMatch(actions, /console\./);
  assert.doesNotMatch(actions, /auditAs\([^)]*apiKey/);
  assert.doesNotMatch(actions, /\$\{apiKey|apiKey\.slice|message: apiKey/);
  assert.match(actions, /export async function setActiveProvider/);
});
