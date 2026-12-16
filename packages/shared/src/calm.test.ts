/** Calm chat (owner, 15 Dec 2026): the problem card, the short answer, the answer chips and the compact step list. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { answerChips, calmText, classifyProblem, problemOf, stepView, triedOf } from "./calm.ts";
import { AI_CREDIT_TERMS, NEVER_STUCK_TERMS as N } from "./terms.ts";

/** The SETUP card's lines (apps/web wait-kind.ts setupLines): the lead, then the reason. */
const setupWords = (reason: string) => ["Waiting for you: fix this, then press done.", reason];

// ── problem kinds → card content ────────────────────────────────────────────────────────────────────────────────

test("stuck after N tries + the page did not change: title, What I tried, done first on a step card", () => {
  const p = problemOf({ lines: [N.repeat("Open the first video", 4, N.blocker(undefined, undefined))], site: "YouTube", stepNo: 3 });
  assert.equal(p.kind, "no_change");
  assert.equal(p.title, "The page did not change");
  assert.deepEqual(p.tried, ["“Open the first video”, 4 times"]);
  assert.equal(p.hint, "Do it in the YouTube tab, then press done.");
  assert.deepEqual(p.next, ["done", "retry", "self", "stop"]);
  assert.match(p.details.join(" "), /4 times and the page did not change/);
});

test("a stuck step with no page-change words: \"Stuck on …\"", () => {
  const p = problemOf({ lines: ["I could not do: open the chat.", "Do this one step yourself in the site tab. I will save it."], site: "WhatsApp", stepNo: 2 });
  assert.equal(p.kind, "stuck");
  assert.equal(p.title, "Stuck on “open the chat”");
  assert.deepEqual(p.tried, ["“open the chat”"]);
  assert.equal(p.next[0], "done");
});

test("a watchdog stop (step 0, a setup wait): try again is the main button", () => {
  const lines = ["Waiting for you: fix this, then press done.", N.repeat("click Search", 3, N.blocker("timeout", "youtube.com")), N.next];
  const p = problemOf({ lines, site: "YouTube", stepNo: 0 });
  assert.equal(p.kind, "timeout");
  assert.equal(p.title, "The page did not answer");
  assert.deepEqual(p.tried, ["“click Search”, 3 times"]);
  assert.deepEqual(p.next, ["retry", "self", "stop"]);
});

test("no progress, refusals, watched, silent, hard cap: their counts are the bullets", () => {
  assert.deepEqual(triedOf(N.noProgress(5, "type the name", "the page did not change")), ["5 actions in a row", "Last: “type the name”"]);
  assert.deepEqual(triedOf(N.refusals(4, N.blocker("open_not_allowed", "example.org"))), ["4 actions, all refused"]);
  assert.equal(classifyProblem(N.refusals(4, N.blocker("open_not_allowed", "example.org"))), "blocked");
  assert.deepEqual(triedOf(N.watched(2)), ["Watched the page for 2 min"]);
  const silent = problemOf({ lines: [N.silent(3), N.nextSilent] });
  assert.equal(silent.kind, "no_extension");
  assert.deepEqual(silent.tried, ["Waited 3 min"]);
  assert.deepEqual(silent.next, ["retry", "stop"]);
  assert.deepEqual(triedOf(N.hardCap(40)), ["40 actions"]);
  assert.equal(classifyProblem(N.hardCap(40)), "stuck");
});

test("the click ladder (step-saver) shows as three bullets, at most three", () => {
  const t = triedOf("the page did not change after the click (tried a pointer click, a click on the element and the Enter key)", { retryCount: 4 });
  assert.deepEqual(t, ["A pointer click", "A click on the element", "The Enter key"]);
});

test("site blocked and a bot check: the user does the check; title names the site", () => {
  const blocked = problemOf({ lines: ["The extension could not open example.org. Reload the FINORCH extension, then press Continue."], site: "example.org" });
  assert.equal(blocked.kind, "blocked");
  assert.equal(blocked.title, "I could not open example.org");
  const bot = problemOf({ lines: ["The page asks to confirm you are not a bot."], site: "YouTube", stepNo: 4 });
  assert.equal(bot.kind, "bot_check");
  assert.equal(bot.title, "YouTube wants a human check");
  assert.equal(bot.hint, "Do the check in the YouTube tab, then press done.");
  assert.deepEqual(bot.next, ["done", "self", "stop"]);
});

test("key, limit and site rule (setup waits): Settings first, then try again", () => {
  const key = problemOf({ lines: ["Waiting for you: fix this, then press done.", "Your API key failed."], stepNo: 0 });
  assert.equal(key.kind, "key");
  assert.equal(key.title, "Your API key did not work");
  assert.deepEqual(key.next, ["fix_key", "retry", "stop"]);
  assert.equal(problemOf({ lines: ["Your monthly token limit is reached."] }).next[0], "settings");
  const rule = problemOf({ lines: ["your site rule for mail.example.com is stop, so FINORCH does not open it."] });
  assert.equal(rule.kind, "rule");
  assert.deepEqual(rule.next, ["rules", "retry", "stop"]);
});

// D-r15 (live run 14): the AI account had no credit; the chat showed "[UNKNOWN] The AI service refused the request. Try again later."
test("D-r15: no credit: its own calm title and hint; never fix key or try again (waiting does not help)", () => {
  const wait = problemOf({ lines: setupWords(AI_CREDIT_TERMS.run), stepNo: 0 });
  assert.equal(wait.kind, "credit");
  assert.equal(wait.title, "The AI account has no credit left");
  assert.match(wait.hint!, /Add credit to the Anthropic account/);
  assert.deepEqual(wait.next, ["done", "stop"], "done = I added credit: the run looks again");
  const card = problemOf({ where: "error", code: "NO_CREDIT", lines: [AI_CREDIT_TERMS.chat], hasRun: false, canRetry: false });
  assert.equal(card.kind, "credit");
  assert.match(card.hint!, /Add credit/, "the one thing that helps is said on the error card too");
  assert.deepEqual(card.next, []);
  assert.equal(classifyProblem("Your credit balance is too low", "KEY_FAILED"), "credit", "the words beat the KEY_FAILED code");
  for (const w of Object.values(AI_CREDIT_TERMS)) assert.doesNotMatch(w, /\[[A-Z_]+\]|later/, "no code tag, no 'try again later'");
});

test("error cards: the code decides; one main button (fix key, else resume, else try again)", () => {
  const key = problemOf({ where: "error", code: "KEY_FAILED", lines: ["The key failed."], paused: true, canRetry: true });
  assert.deepEqual(key.next, ["fix_key", "self", "stop"]);
  assert.equal(key.hint, null);
  const paused = problemOf({ where: "error", code: "PAGE_CHANGED", lines: ["Paused at step 2: the page did not load."], paused: true, canRetry: true });
  assert.equal(paused.kind, "timeout", "the words say more than the code");
  assert.deepEqual(paused.next, ["resume", "self", "stop"]);
  const failed = problemOf({ where: "error", code: "UNKNOWN", lines: ["Something broke."], canRetry: true, stepNo: 2, stepTitle: "fill trade name", retryCount: 2 });
  assert.equal(failed.title, "I could not go on");
  assert.deepEqual(failed.tried, ["Step 2: fill trade name", "2 tries"]);
  assert.deepEqual(failed.next, ["retry", "self", "stop"]);
  const stopped = problemOf({ where: "error", code: "UNKNOWN", lines: ["Stopped."], stopped: true });
  assert.deepEqual(stopped.next, ["self"], "a stopped run offers no stop");
  assert.equal(problemOf({ where: "error", code: "RULE_STOP", lines: ["x"], canRetry: false }).next[0], "rules");
  assert.equal(problemOf({ where: "error", code: "TIMEOUT", lines: ["x"] }).kind, "timeout");
  assert.equal(problemOf({ where: "error", code: "PORTAL_DOWN", lines: ["x"], site: "the GST portal" }).title, "The GST portal looks down");
});

test("titles stay one short line", () => {
  const long = "x".repeat(300);
  const p = problemOf({ lines: [`I tried "${long}" 3 times and it kept failing (bad thing).`] });
  assert.ok(p.title.length <= 50, p.title);
  assert.ok(p.tried.every((t) => t.length <= 60));
});

// ── short answers ───────────────────────────────────────────────────────────────────────────────────────────────

test("calmText: a long answer shows its first sentence; the rest goes to Details", () => {
  const owner = "I tried this step 4 times and the page did not change, so I stopped. Please do the next step in the YouTube tab, then tell me when it is done.";
  assert.deepEqual(calmText(owner), {
    lead: "I tried this step 4 times and the page did not change, so I stopped.",
    rest: "Please do the next step in the YouTube tab, then tell me when it is done.",
  });
});

test("calmText: a question stays in sight; short, listed or tabled answers stay whole", () => {
  const q = calmText("I opened YouTube and searched the song. The first result is a live version, not the original song. Should I play it?");
  assert.equal(q.lead, "I opened YouTube and searched the song. Should I play it?");
  assert.equal(q.rest, "The first result is a live version, not the original song.");
  assert.deepEqual(calmText("Got it. I use this from the next step."), { lead: "Got it. I use this from the next step.", rest: null });
  const list = "On it. My plan has these steps and it is a fairly long line of words here:\n- Open YouTube\n- Search the song";
  assert.equal(calmText(list).rest, null);
  const table = "Here is what I found on both sites, with the prices side by side for you:\n\n| site | price |\n|---|---|\n| a | 1 |";
  assert.equal(calmText(table).rest, null);
});

// ── chips ───────────────────────────────────────────────────────────────────────────────────────────────────────

test("answerChips: options in a question become chips", () => {
  assert.deepEqual(answerChips("Which app should I use: WhatsApp or Telegram?"), ["WhatsApp", "Telegram"]);
  assert.deepEqual(answerChips("I found two chats. Should I message Chinnu, Chinnu Work or Chinnu Home?"), ["Chinnu", "Chinnu Work", "Chinnu Home"]);
  assert.deepEqual(answerChips("Gmail or Outlook?"), ["Gmail", "Outlook"]);
  assert.deepEqual(answerChips("Do you mean the **GST portal** or the income tax portal?"), ["GST portal", "Income tax portal"]);
});

test("answerChips: a yes / no question gets Yes and No", () => {
  assert.deepEqual(answerChips("The video is ready. Should I play it now?"), ["Yes", "No"]);
  assert.deepEqual(answerChips("Is this for the running task?"), ["Yes", "No"]);
});

test("answerChips: a list under a question gives its items", () => {
  assert.deepEqual(answerChips("Which contact do you mean?\n- Chinnu\n- **Chinnu Work**\n- Chinnu (old)"), ["Chinnu", "Chinnu Work", "Chinnu (old)"]);
  assert.deepEqual(answerChips("Pick one?\n1. One\n2. Two\n3. Three\n4. Four\n5. Five"), [], "more than 4: none");
});

test("answerChips: no question, an open question, a table or long options: no chips", () => {
  assert.deepEqual(answerChips("Done. I sent the message."), []);
  assert.deepEqual(answerChips("What should I search for?"), []);
  assert.deepEqual(answerChips("Why did it stop?"), []);
  assert.deepEqual(answerChips("| a | b |\n|---|---|\n| 1 | 2 |\nOk?"), []);
  assert.deepEqual(answerChips("Should I use the first result of the search on the main page or the second result of the search on the main page?"), []);
  assert.deepEqual(answerChips("Is it A, B, C, D or E?"), [], "more than 4 options");
  assert.deepEqual(answerChips(""), []);
});

// ── step list ───────────────────────────────────────────────────────────────────────────────────────────────────

test("stepView: the last 2 done, the one now, the next to do; '+N done' counts the rest", () => {
  const s = (text: string, state: "done" | "now" | "you" | "fail" | "todo") => ({ text, state });
  const v = stepView([s("a", "done"), s("b", "done"), s("c", "done"), s("d", "done"), s("e", "now"), s("f", "todo"), s("g", "todo")]);
  assert.deepEqual(v.items.map((i) => i.text), ["c", "d", "e", "f"]);
  assert.equal(v.hiddenDone, 2);
  assert.equal(v.done, 4);
  assert.equal(v.total, 7);
  const turn = stepView([s("a", "done"), s("b", "you"), s("c", "fail")]);
  assert.deepEqual(turn.items.map((i) => i.state), ["done", "you", "fail"]);
  assert.equal(turn.hiddenDone, 0);
  assert.deepEqual(stepView([]).items, []);
});
