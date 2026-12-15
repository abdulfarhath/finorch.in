/** D-stop: Settings › Security › Saved logins: words from terms, a write-only password, nothing secret to the client. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loginHostOf } from "../../../../lib/saved-logins";

const comp = readFileSync(new URL("./SavedLogins.tsx", import.meta.url), "utf8");
const actions = readFileSync(new URL("./saved-logins-actions.ts", import.meta.url), "utf8");
const lib = readFileSync(new URL("../../../../lib/saved-logins.ts", import.meta.url), "utf8");

test("the component reads every word from SAVED_LOGIN_TERMS (no English text in JSX)", () => {
  assert.match(comp, /SAVED_LOGIN_TERMS as T/);
  const jsxText = [...comp.matchAll(/>([^<>{}\n]*[A-Za-z]{3,}[^<>{}\n]*)</g)].map((m) => m[1]!.trim()).filter(Boolean);
  assert.deepEqual(jsxText, []);
});

test("the password box is type=password, labelled, cleared after every save and never filled from the server", () => {
  assert.match(comp, /<label htmlFor="sl-pass">\{T\.password\}<\/label>/);
  assert.match(comp, /id="sl-pass" type="password"/);
  assert.match(comp, /finally \{\s*setPassword\(""\);/);
  assert.match(comp, /useState\(""\);\s*const \[said/, "the password state starts empty");
  assert.doesNotMatch(comp.slice(comp.indexOf("rows.map"), comp.indexOf("</ul>")), /password/i, "a listed row has no password");
});

test("the answer and the audit row never carry the password; the list never reads it", () => {
  assert.doesNotMatch(actions, /message: [^,}]*password/, "no answer holds the password");
  assert.match(lib, /auditAs\(tx, \{ userId, actor: "user" \}, "profile\.login\.save", userId, host\)/);
  const list = lib.slice(lib.indexOf("export async function savedLogins"), lib.indexOf("export async function forgetSiteLogin"));
  assert.doesNotMatch(list, /readProfileValueForTyping\([^)]*secretNameFor/, "savedLogins decrypts the user name only");
});

test("loginHostOf keeps a bare host and refuses what is not one", () => {
  assert.equal(loginHostOf("https://Login.Example.com:443/x?y"), "login.example.com");
  assert.equal(loginHostOf("services.gst.gov.in"), "services.gst.gov.in");
  for (const bad of ["", "localhost", "not a host", "javascript:alert(1)", "a".repeat(300)]) assert.equal(loginHostOf(bad), null, bad);
});
