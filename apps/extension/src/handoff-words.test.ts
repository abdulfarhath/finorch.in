// F7: the side panel's hand-off words are a copy of the app's (apps/web/src/components/templates/handoff.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { handoffWords, workingLine } from "./handoff-words.ts";

/** The code after the file's first doc comment (the two files differ only in that comment). */
const body = (url: URL) => readFileSync(url, "utf8").replace(/^\/\*\*[\s\S]*?\*\/\n/, "");

test("the copy is the same code as the app's word table", () => {
  const app = new URL("../../web/src/components/templates/handoff.ts", import.meta.url);
  assert.equal(body(new URL("./handoff-words.ts", import.meta.url)), body(app),
    "apps/web handoff.ts changed: copy it into apps/extension/src/handoff-words.ts (keep the header comment)");
});

test("the panel's one button says what the user did, as in the app", () => {
  assert.equal(handoffWords("LOGIN", "web.whatsapp.com").button, "I signed in");
  assert.equal(handoffWords("OTP", "services.gst.gov.in").button, "I entered the code");
  assert.equal(handoffWords("SUBMIT", "web.whatsapp.com").button, "I pressed Send");
  assert.equal(handoffWords("BLOCKED", "example.org").button, "done");
  assert.equal(workingLine("open chinnu chat"), "opening chinnu chat…");
});
