/** CORE3 A3: the prompt's own example parses; a bare intent word and a missing tools list parse; stop facts; cap weights. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runCapUsed, weightedTokens } from "@orchesh/ai-proxy";
import { CONTROL_TERMS } from "@orchesh/shared";
import { NO_WHY_LINE, noUnknownWhy, stopFact } from "./context";
import { zBrainOut } from "./tools";

const prompt = readFileSync(new URL("../../../../../prompts/system/brain.md", import.meta.url), "utf8");

test("the brain prompt's example output passes zBrainOut at once (one call per reply)", () => {
  const m = prompt.match(/```json\n([\s\S]*?)\n```/);
  assert.ok(m, "the prompt shows its example");
  const r = zBrainOut.safeParse(JSON.parse(m![1]!));
  assert.ok(r.success, r.success ? "" : r.error.message);
});

test("an answer with no tools list or a bare intent word is accepted (the first-call failure)", () => {
  const a = zBrainOut.parse({ reply: "Hi.", intent: "question" });
  assert.deepEqual(a.tools, []);
  assert.deepEqual(a.intent, { intent: "question" });
  assert.equal(zBrainOut.safeParse({ reply: "Hi.", intent: { intent: "question" }, tools: [] }).success, true);
});

test("cache reads count 0.1x and writes 1.25x in the caps; the raw columns are untouched", () => {
  assert.equal(weightedTokens({ inputT: 100, outputT: 100, cacheReadT: 1000, cacheWriteT: 800 }), 100 + 100 + 100 + 1000);
});

test("every failure code has a plain line and none is the which-task question", () => {
  for (const [code, line] of Object.entries(CONTROL_TERMS.thinkFailed)) {
    assert.ok(line.length > 10, code);
    assert.ok(!/which|new task/i.test(line), code);
  }
  assert.match(CONTROL_TERMS.thinkFailed.cap_run!, /token limit/);
  assert.match(CONTROL_TERMS.thinkFailed.api!, /did not answer/);
});

test("stop facts come from code fields only and never repeat a page-shaped reason", () => {
  const base = { status: "waiting_human", mode: "training", done: [] };
  assert.match(stopFact({ ...base, waitingFor: { kind: "gate", gate: "CAPTCHA" } })!, /gate waits/);
  assert.match(stopFact({ ...base, waitingFor: { kind: "stuck", intent: "x" }, tries: 3, op: "CLICK" })!, /tried 3.*CLICK/);
  assert.match(stopFact({ ...base, status: "failed" })!, /card above/);
  assert.equal(stopFact({ ...base, status: "running" }), null, "only while stopped or waiting");
  assert.equal(stopFact({ ...base, status: "running", current: "page did not respond" }), null);
  assert.ok(!/respond/i.test(stopFact({ ...base, status: "needs_repair", current: "the page did not respond" } as never)!));
});

test("live run 5: a run code stopped at the site's own refusal says that reason, never 'not known'", () => {
  const paused = { status: "paused", mode: "training", done: ["search Jai Ho"] };
  const bot = stopFact({ ...paused, refused: "bot_wall" })!;
  assert.match(bot, /refuses automated browsing/);
  assert.match(bot, /never tries a bot check/);
  assert.doesNotMatch(bot, /not known/);
  const edit = stopFact({ ...paused, refused: "edit_blocked" })!;
  assert.match(edit, /does not let this browser edit/);
  assert.match(edit, /block is the site's/);
  assert.match(stopFact(paused)!, /card above in the chat says what code saw/, "no refusal: the card is pointed to");
  assert.doesNotMatch(stopFact(paused)!, /Say so/, "never told to say the reason is unknown (live run 13)");
  assert.match(stopFact({ ...paused, status: "waiting_human", refused: "bot_wall", waitingFor: { kind: "gate", gate: "CAPTCHA" } })!, /gate waits/, "a later wait wins over an old refusal");
});


// Live run 8 (ae-contact-l1/l4): the start page did not load; the run waited at a SETUP gate (marker ~setup:open) and the chat said
// "A safety rule stopped me. Do the next step in the site tab." The setup cause now gives its own true line.
test("live run 8: a SETUP wait for a page that did not load says so, never 'a safety rule'", () => {
  const w = { status: "waiting_human", mode: "training", done: [] };
  const open = stopFact({ ...w, waitingFor: { kind: "gate", gate: "SETUP", step: "~setup:open" } })!;
  assert.match(open, /page did not load in the run tab/);
  assert.match(open, /No safety rule stopped it/);
  assert.match(stopFact({ ...w, waitingFor: { kind: "gate", gate: "SETUP", step: "~setup:key" } })!, /AI key/);
  assert.match(stopFact({ ...w, waitingFor: { kind: "gate", gate: "SETUP", step: "~setup:cap" } })!, /use limit/);
  // D-r15: no credit: its own true line, never "I do not know why", never the key line.
  const credit = stopFact({ ...w, waitingFor: { kind: "gate", gate: "SETUP", step: "~setup:credit" } })!;
  assert.match(credit, /no credit left/);
  assert.doesNotMatch(credit, /AI key does not work|do not know/);
  assert.match(stopFact({ ...w, waitingFor: { kind: "gate", gate: "SETUP", step: "~setup:rule" } })!, /gate waits/, "a site rule stays the rule line");
  assert.match(stopFact({ ...w, waitingFor: { kind: "gate", gate: "SETUP" } })!, /gate waits/, "no marker: as before");
});

test("CORE3 A3b: null fields, an unknown task_action, extra steps and a full-length reply pass at once (no retry)", () => {
  const r = zBrainOut.parse({
    reply: "x".repeat(600), intent: { intent: "steer", hint: "h" }, tools: [{ name: "none", value_name: null, label: null, options: null, input: null }],
    steps: Array.from({ length: 10 }, (_, i) => `step ${i}`), task_action: "browse", site: null,
  });
  assert.equal(r.task_action, "other");
  assert.equal(r.site, undefined);
  assert.equal(r.steps!.length, 8);
  assert.equal(r.tools[0]!.value_name, undefined);
  const n = zBrainOut.parse({ reply: "Hi.", intent: null, tools: null, steps: null, task_action: null });
  assert.deepEqual(n.tools, []);
  assert.equal(n.steps, undefined);
  assert.equal(zBrainOut.safeParse({ reply: "", tools: [] }).success, false, "an empty reply still fails");
});

test("CORE3 A3b: the run cap counts explorer rows and never the brain's chat rows", () => {
  const row = (purpose: string, inputT: number) => ({ purpose, inputT, outputT: 0, cacheReadT: 0, cacheWriteT: 0 });
  assert.equal(runCapUsed([row("chat", 900_000), row("explore", 1200)]), 1200);
  assert.equal(runCapUsed([row("explore", 20_000), row("explore", 11_000)]) >= 30_000, true, "explorer usage still reaches the cap");
});

test("CORE3 A3c: BRAIN_DAY_TOKEN_CAP sets the brain's daily budget; bad values give the default", async () => {
  const { brainDayCapFromEnv, BRAIN_DAY_CAP } = await import("@orchesh/ai-proxy");
  assert.equal(brainDayCapFromEnv(undefined), BRAIN_DAY_CAP);
  assert.equal(brainDayCapFromEnv("150000"), 150000);
  for (const bad of ["", "0", "-5", "abc", "1.5"]) assert.equal(brainDayCapFromEnv(bad), BRAIN_DAY_CAP, bad);
});

test("CORE3 A3c: the usage page counts like the caps", async () => {
  const { countedOf } = await import("../usage");
  assert.equal(countedOf({ input: 100, output: 100, cacheRead: 1000, cacheWrite: 800 }), 1300);
});

test("CORE3 A3c: the step the user does shows plain words: no raw [session.x] tag, a bare step id is Step N", async () => {
  const { stepWords, brainVars } = await import("./context");
  assert.equal(stepWords("Type [session.search_query] in the box"), "Type search query in the box");
  assert.equal(stepWords("s03"), "Step 3");
  assert.equal(stepWords("Click Send"), "Click Send");
  const run = (intent: string) => brainVars({ turns: [], goal: "g", site: null, rules: [], run: { status: "waiting_human", mode: "training", done: [], waitingFor: { kind: "stuck", intent } } }, "hi").page!;
  assert.match(run("s03"), /step the user does in the tab: "Step 3"/);
  assert.doesNotMatch(run("Type [session.song] now"), /session\./);
});

test("live run 5: the brain prompt says what to do on a site that cannot give the answer, and how an attached file is used", () => {
  // novice-wrong-site: "on youtube tell me todays weather in hyderabad" ran a YouTube search and ended "Look in the YouTube tab".
  assert.match(prompt, /site the user names cannot give what they ask for/);
  assert.match(prompt, /never answer with "look in the tab"/);
  assert.match(prompt, /Pick `question`, say\s+in one sentence why that site cannot give it, and ask with `ask_choice`/);
  // demoqa-upload-l4 / ti-upload-l4: "I cannot pick a file from your computer, so you choose the file in the file window".
  assert.match(prompt, /Never say that you cannot\s+pick a file from the user's computer/);
});

test("live run 6: the brain says a card shows a read value only when a card in the chat shows it", () => {
  // wikipedia-fact / wiktionary-meaning ended "The result card shows the population" while the only card said "Saved 4 rows
  // ... to extract.xlsx" (the values were in the file only).
  assert.match(prompt, /values the user sees are only on a card in <chat> that starts "Here is what the\s+page shows", "The row with" or "The first"/);
  assert.match(prompt, /the result card never does: then say the data is in that file/);
  assert.match(prompt, /Never say that a card shows the answer when no such card is in <chat>/);
});

// Live run 13 (myntra-shoes L1, ae-search-l3): the error card named the site's error page (HTTP 503 / "Oops!"), but the chat's
// last words were "The task stopped, and I do not know why. Try again later." Code keeps the kind and backs the prompt up.
test("live run 13: a site error page is the stop reason, and 'I do not know why' never reaches the user", () => {
  const paused = { status: "paused", mode: "training", done: ["search tshirt"] };
  const err = stopFact({ ...paused, refused: "site_error" })!;
  assert.match(err, /site answered with an error page/);
  assert.match(err, /try again later, or open the page in their own browser/);
  assert.doesNotMatch(err, /not known|do not know/);
  for (const s of [
    "The task stopped, and I do not know why. Try again later.",
    "The task stopped after the search, and I do not know why. Look at the card below for your next step.",
    "I don't know why it stopped.",
    "It stopped for an unknown reason.",
    "It is not clear why the run stopped.",
  ]) {
    const out = noUnknownWhy(s);
    assert.ok(out.includes(NO_WHY_LINE), out);
    assert.doesNotMatch(out, /know why|unknown reason|not clear why/i, out);
  }
  assert.equal(noUnknownWhy("The task stopped, and I do not know why. Try again later."), NO_WHY_LINE);
  assert.equal(noUnknownWhy("I found 3 shirts. I know why you asked."), "I found 3 shirts. I know why you asked.", "other words untouched");
  assert.equal(noUnknownWhy("Done."), "Done.");
});
