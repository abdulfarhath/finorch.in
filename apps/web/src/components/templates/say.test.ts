/**
 * M10 I7 (owner, 6 Dec 2026: "It should be exactly like running an agent in Claude Code"): the words the chat shows
 * instead of cards. Run steps as small lines ("● opened web.whatsapp.com ✓"), the field review as one sentence, and
 * values shown back masked ("ABC••••4F"). Pure: names and intents only, never a value.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { collapseLines, fieldName, maskValue, pastLine, reviewWords, stepLines } from "./say";

test("I7: pastLine turns a step intent into a done line", () => {
  assert.equal(pastLine("open web.whatsapp.com"), "opened web.whatsapp.com");
  assert.equal(pastLine("type message in chat box"), "typed message in chat box");
  assert.equal(pastLine("search chinnu"), "searched chinnu");
  assert.equal(pastLine("Open chinnu chat"), "opened chinnu chat");
  assert.equal(pastLine("click send"), "clicked send");
  assert.equal(pastLine("tap the chat"), "tapped the chat");
  assert.equal(pastLine("go to inbox"), "went to inbox");
  assert.equal(pastLine("find the form"), "found the form");
  assert.equal(pastLine("send the message"), "sent the message");
  assert.equal(pastLine("select the date"), "selected the date");
  assert.equal(pastLine("copy the id"), "copied the id");
  assert.equal(pastLine("submit the form"), "submitted the form");
});

test("I7: pastLine keeps a line that does not start with a verb, and drops value names", () => {
  assert.equal(pastLine("the chat list"), "the chat list");
  assert.equal(pastLine("type [session.message_text] in chat box"), "typed in chat box");
  assert.doesNotMatch(pastLine("type session.pan"), /session/);
  assert.equal(pastLine(""), "a step");
  assert.ok(pastLine("open " + "x".repeat(200)).length <= 80);
});

const facts = (status: string, steps: { title: string; status: string }[], now?: string | null) => ({
  status, now, steps: steps.map((s, i) => ({ no: i + 1, ...s })),
});

test("I7: stepLines: done steps in the past with ✓, a failed one with ×, the working one with a spinner", () => {
  const lines = stepLines(facts("running", [
    { title: "open web.whatsapp.com", status: "done" },
    { title: "search chinnu", status: "failed" },
    { title: "type in search", status: "running" },
  ], "type in search"));
  assert.deepEqual(lines.map((l) => [l.text, l.mark]), [
    ["opened web.whatsapp.com", "ok"],
    ["search chinnu", "fail"],
    ["typing in search…", "work"],
  ]);
});

test("I7: stepLines: a running run with every step done adds the working line from `now`; none: starting", () => {
  const a = stepLines(facts("running", [{ title: "open web.whatsapp.com", status: "done" }], "search [session.contact]"));
  assert.deepEqual(a.map((l) => l.mark), ["ok", "work"]);
  assert.equal(a[1]!.text, "searching…");
  assert.deepEqual(stepLines(facts("running", [])).map((l) => [l.text, l.mark]), [["starting…", "work"]]);
  assert.deepEqual(stepLines(facts("queued", [])).map((l) => [l.text, l.mark]), [["waiting to start…", "work"]]);
});

test("I7: stepLines: an ended run says so on its last line; a waiting run adds nothing (the next card says it)", () => {
  const done = [{ title: "open web.whatsapp.com", status: "done" }];
  assert.deepEqual(stepLines(facts("stopped", done)).at(-1), { key: "end", text: "stopped", mark: "fail" });
  assert.deepEqual(stepLines(facts("failed", done)).at(-1), { key: "end", text: "could not finish", mark: "fail" });
  assert.deepEqual(stepLines(facts("done", done)).at(-1), { key: "end", text: "finished", mark: "ok" });
  assert.deepEqual(stepLines(facts("paused", done)).at(-1), { key: "end", text: "paused", mark: "none" });
  assert.equal(stepLines(facts("waiting_human", done)).length, 1);
  assert.equal(stepLines(facts("ready_to_submit", done)).length, 1);
});

test("I7: stepLines: a step still open in an ended run is a plain line, no spinner", () => {
  const l = stepLines(facts("stopped", [{ title: "open chinnu chat", status: "running" }]));
  assert.deepEqual(l[0], { key: "s1", text: "open chinnu chat", mark: "none" });
  assert.ok(!l.some((x) => x.mark === "work"));
});

test("I7: collapseLines shows the last 3 with '+N more'; never '+1 more'; all when open", () => {
  const ls = Array.from({ length: 6 }, (_, i) => ({ key: `s${i}`, text: `${i}`, mark: "ok" as const }));
  const c = collapseLines(ls, false);
  assert.equal(c.hidden, 3);
  assert.deepEqual(c.shown.map((l) => l.text), ["3", "4", "5"]);
  assert.equal(collapseLines(ls.slice(0, 4), false).hidden, 0, "one more line is shown, not hidden");
  assert.equal(collapseLines(ls, true).hidden, 0);
  assert.equal(collapseLines(ls, true).shown.length, 6);
});

test("I4: maskValue shows the start and the end only", () => {
  assert.equal(maskValue("ABCDE1234F"), "ABC••••4F");
  assert.equal(maskValue("  hello world  "), "hel••••ld");
  assert.equal(maskValue("abcdef"), "a••••f");
  assert.equal(maskValue("1234"), "••••");
  assert.equal(maskValue(""), "••••");
});

const fields = [{ key: "session.search", label: "Search" }, { key: "session.message_text", label: "Message to send (from your order)" }];
const ok = { valueMasked: "••••", check: { ok: true } };

test("I7: reviewWords: one sentence + the existing hand-off word for a message site", () => {
  const w = reviewWords(fields, { "session.search": ok, "session.message_text": ok }, "web.whatsapp.com");
  assert.equal(w.line, "I typed: Search ✓, Message to send ✓. Check it in WhatsApp, then press Send.");
  assert.equal(w.button, "I pressed Send");
  assert.equal(w.ok, true);
});

test("I7: reviewWords: other sites say Submit; unknown site says the tab", () => {
  const w = reviewWords(fields.slice(0, 1), { "session.search": ok }, "www.gst.gov.in");
  assert.equal(w.line, "I typed: Search ✓. Check it on the GST portal, then press Submit.");
  assert.equal(w.button, "I submitted");
  assert.match(reviewWords(fields.slice(0, 1), { "session.search": ok }, null).line, /Check it in the tab, then press Submit\.$/);
});

test("I7: reviewWords: a missing or failed field is marked × and blocks the button", () => {
  const w = reviewWords(fields, { "session.search": ok, "session.message_text": { valueMasked: null, check: { ok: false } } }, "web.whatsapp.com");
  assert.equal(w.ok, false);
  assert.equal(w.line, "I typed: Search ✓, Message to send ×. Fix it under “show what I typed” first.");
  assert.equal(reviewWords(fields, undefined, null).ok, false, "no facts yet: not ready");
});

test("I7: reviewWords: many fields name the first 3 and count the rest", () => {
  const many = Array.from({ length: 5 }, (_, i) => ({ key: `k${i}`, label: `F${i}` }));
  const vals = Object.fromEntries(many.map((f) => [f.key, ok]));
  assert.match(reviewWords(many, vals, null).line, /^I typed: F0 ✓, F1 ✓, F2 ✓ and 2 more\. /);
});

test("I4: fieldName keeps the first sentence of an asked label", () => {
  assert.equal(fieldName("Message to send. The AI needs this to go on. Saved in this session only."), "Message to send");
  assert.equal(fieldName("PAN of the company"), "PAN of the company");
  assert.equal(fieldName("Message to send (from your order)"), "Message to send");
  assert.equal(fieldName("Another site: type its name or paste its address"), "Another site: type its name or paste its address");
});
