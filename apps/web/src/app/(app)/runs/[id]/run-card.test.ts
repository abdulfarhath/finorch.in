/**
 * D-run1: the run page is ONE card in the chat style. Checks the words per state, exactly one main button per state,
 * the Send / submit words from handoffWords, the live extension row, and that no value name (`session.x`) shows above
 * the details.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RunView } from "../../../../lib/run-view";
import { cut, extWords, plain, runCard, submitWords, wordsAboveDetails } from "./run-card";

const ID = "00000000-0000-4000-8000-0000000082c0";
const NOW = "2026-12-06T03:46:00.000Z";

type Over = Partial<Omit<RunView, "run" | "controls">> & { run?: Partial<RunView["run"]>; controls?: Partial<RunView["controls"]> };
function view(over: Over = {}): RunView {
  const { run, controls, ...rest } = over;
  return {
    now: NOW,
    screen: "progress",
    subagent: null,
    who: "gst",
    session: { id: ID, title: "default" },
    extension: { connected: false, device: "Brave on Linux" },
    site: "web.whatsapp.com",
    steps: [
      { stepId: "s1", intent: "open whatsapp", method: "ai", turns: 1, tokens: 900, state: "saved", failure: null, gate: null, ms: 1200, waitingSince: null, thumb: null },
      { stepId: "s2", intent: "type [session.search_query] in search", method: "ai", turns: 1, tokens: 800, state: "working", failure: null, gate: null, ms: null, waitingSince: null, thumb: null },
    ],
    stepsSaved: 1,
    stepsDone: 1,
    stepsExpected: 4,
    gate: null,
    review: null,
    result: null,
    draftSkillId: null,
    yourTurn: [],
    ...rest,
    run: {
      id: ID, no: "82c0", status: "running", mode: "training", goal: "msg finorch to chinnu", live: true,
      startedAt: "2026-12-06T03:40:00.000Z", endedAt: null, createdAt: "2026-12-06T03:40:00.000Z",
      tokensTotal: 12_300, activeHumanS: 0, pauseReason: null, ...run,
    },
    controls: {
      pause: true, resume: false, takeOver: true, stop: true, continue: false, confirm: false, runAgain: false, ...controls,
    },
  };
}

const review = (fields: NonNullable<RunView["review"]>["fields"]): RunView["review"] => ({
  fields,
  filled: fields.filter((f) => f.state === "filled").length,
  total: fields.length,
  blocking: fields.filter((f) => f.state === "missing" || f.state === "fails").length,
  error: null,
});

type Fields = NonNullable<RunView["review"]>["fields"];
const fieldReview = (site: string, fields: Fields = [
  { name: "session.search_query", label: "session.search_query", source: "ai_ask", state: "filled" },
  { name: "session.message", label: "Message to send", source: "you", state: "filled" },
]) => view({
  screen: "field_review", site, review: review(fields),
  run: { status: "ready_to_submit" }, controls: { pause: false, confirm: true },
});

const STATES: [string, RunView][] = [
  ["working", view()],
  ["queued, no steps", view({ steps: [], stepsSaved: 0, stepsDone: 0, run: { status: "queued" } })],
  ["paused", view({ run: { status: "paused", pauseReason: "You paused it." }, controls: { pause: false, resume: true } })],
  ["your turn", view({
    screen: "your_turn", run: { status: "waiting_human" }, controls: { pause: false, continue: true },
    gate: { kind: "LOGIN", stepId: "s2", openedAt: NOW },
  })],
  ["field review, WhatsApp", fieldReview("web.whatsapp.com")],
  ["field review, GST", fieldReview("services.gst.gov.in")],
  ["done, learnt", view({
    screen: "result", run: { status: "done", live: false, endedAt: NOW }, draftSkillId: ID,
    controls: { pause: false, stop: false, runAgain: true },
    result: { receiptRef: null, evidence: [], byMethod: [], tokens: [], failedStep: null, files: [] },
  })],
  ["failed", view({
    screen: "result", run: { status: "failed", live: false, endedAt: NOW }, controls: { pause: false, stop: false, runAgain: true },
    result: { receiptRef: null, evidence: [{ id: ID, kind: "screenshot", stepId: "s2", at: NOW }], byMethod: [], tokens: [], failedStep: "type [session.search_query] in search", files: [] },
  })],
  ["stopped", view({
    screen: "result", run: { status: "stopped", live: false, endedAt: NOW }, controls: { pause: false, stop: false, runAgain: true },
    result: { receiptRef: null, evidence: [], byMethod: [], tokens: [], failedStep: null, files: [] },
  })],
  ["done, ended by the owner's rule", view({
    screen: "result", run: { status: "done", live: false, endedAt: NOW },
    controls: { pause: false, stop: false, runAgain: true },
    result: { receiptRef: null, evidence: [], byMethod: [], tokens: [], failedStep: null, files: [], ruleEnd: "nothing to download" },
  })],
];

test("every state has exactly one main button and plain text buttons that differ from it", () => {
  for (const [name, v] of STATES) {
    const c = runCard(v, "ok");
    assert.ok(c.primary.words, `${name}: main button has words`);
    assert.ok(!c.texts.some((t) => t.words === c.primary.words), `${name}: main button is not repeated as text`);
    assert.equal(new Set(c.texts.map((t) => t.words)).size, c.texts.length, `${name}: no repeated text button`);
  }
});

test("no value name (session.x) and no run id above the details", () => {
  for (const [name, v] of STATES) {
    const words = wordsAboveDetails(runCard(v, "ok")).join(" | ");
    assert.doesNotMatch(words, /session\.|file\./i, `${name}: ${words}`);
    assert.doesNotMatch(words, /82c0/, `${name}: no run id`);
  }
});

test("field review on WhatsApp: title and main button say Send; the button is the old confirm", () => {
  const c = runCard(fieldReview("web.whatsapp.com"), "ok");
  assert.equal(c.title, "Check, then press Send on WhatsApp");
  assert.equal(c.lines[0], "I typed these in the tab. I never saw them.");
  assert.equal(c.primary.words, "I pressed Send");
  assert.deepEqual(c.primary.do, { kind: "action", action: "confirm" });
  assert.equal(c.primary.disabled, undefined);
  assert.deepEqual(c.texts.map((t) => t.words), ["go to tab", "stop"]);
  assert.deepEqual(c.fields?.map((f) => `${f.label}: ${f.word}`), ["Search query: filled", "Message to send: filled"]);
  // value names stay in the details, with their source
  assert.deepEqual(c.details.values, [{ name: "session.search_query", source: "asked" }, { name: "session.message", source: "you" }]);
});

test("field review elsewhere says submit; an empty field blocks the button with a word, not colour only", () => {
  assert.deepEqual(submitWords("services.gst.gov.in"), { button: "I submitted", title: "Check, then submit on the GST portal" });
  assert.deepEqual(submitWords("mail.google.com"), { button: "I pressed Send", title: "Check, then press Send on Gmail" });
  const v = fieldReview("services.gst.gov.in", [
    { name: "session.gstin", label: "GSTIN", source: "upload", state: "filled" },
    { name: "session.period", label: "Period", source: null, state: "missing" },
  ]);
  v.controls.confirm = false;
  const c = runCard(v, "ok");
  assert.equal(c.primary.words, "I submitted");
  assert.equal(c.primary.disabled, true);
  assert.equal(c.fields?.[1]?.word, "empty");
  assert.equal(c.warn, "Fill the empty fields in the tab first.");
});

test("your turn: one named button (continue), go to tab and stop as text", () => {
  const c = runCard(STATES[3]![1], "ok");
  assert.equal(c.title, "Your turn on WhatsApp");
  assert.equal(c.primary.words, "signed in");
  assert.deepEqual(c.primary.do, { kind: "action", action: "continue" });
  assert.deepEqual(c.texts.map((t) => t.words), ["go to tab", "stop"]);
});

test("working: go to tab is the main button, pause and stop are text; the working line has no tag", () => {
  const c = runCard(view(), "ok");
  assert.equal(c.title, "Working in the tab");
  assert.deepEqual(c.primary.do, { kind: "tab" });
  assert.deepEqual(c.texts.map((t) => t.words), ["pause", "stop"]);
  assert.deepEqual(c.lines, ["typing in search…"]);
  assert.equal(c.note, "1 of about 4 steps saved");
  assert.deepEqual(runCard(STATES[1]![1], "ok").lines, ["starting…"]);
});

test("paused: resume is the main button; done: save the helper; failed: try again", () => {
  assert.equal(runCard(STATES[2]![1], "ok").primary.words, "resume");
  const done = runCard(STATES[6]![1], "ok");
  assert.deepEqual(done.primary, { words: "save the helper", do: { kind: "link", href: "/" } });
  assert.deepEqual(done.texts.map((t) => t.words), ["run again"]);
  const failed = runCard(STATES[7]![1], "ok");
  assert.equal(failed.primary.words, "try again");
  assert.equal(failed.lines[0], "It stopped at: type search query in search.");
  assert.deepEqual(failed.texts.map((t) => t.words), ["see proof"]);
});

test("header: name cut to 40 characters, status word, no run id", () => {
  const long = view({ run: { goal: "send the monthly gst summary to every client on the list today" } });
  const c = runCard(long, "ok");
  assert.equal(c.head.name.length, 40);
  assert.ok(c.head.name.endsWith("…"));
  assert.equal(c.head.fullName, "send the monthly gst summary to every client on the list today");
  assert.equal(runCard(fieldReview("web.whatsapp.com"), "ok").head.status, "waiting for you");
  assert.equal(cut("msg finorch to chinnu"), "msg finorch to chinnu");
});

test("extension row: live words from the rail dot; hidden when the live state is unknown", () => {
  assert.equal(runCard(view(), "ok").details.extension, "connected");
  assert.equal(runCard(view(), "broken").details.extension, "not connected");
  assert.equal(runCard(view(), "none").details.extension, null);
  assert.equal(runCard(view(), null).details.extension, null);
  // the stale server value is not used
  assert.equal(runCard(view({ extension: { connected: false, device: null } }), "ok").details.extension, "connected");
  assert.equal(extWords("connecting")?.words, "connecting…");
});

test("plain() turns value tags into words", () => {
  assert.equal(plain("[session.search_query]"), "search query");
  assert.equal(plain("attach file.invoice_pdf now"), "attach invoice pdf now");
});

test("the internal '(from your order)' tag never shows in a field label", async () => {
  const { plain } = await import("./run-card");
  assert.equal(plain("Message to send (from your order)").replace(/\s*\(from your order\)\s*$/i, ""), "Message to send");
});

test("6 Dec: a run that waits for an answer says so, not 'Working in the tab'", () => {
  const c = runCard(view({ run: { status: "waiting_human" } }), { state: "connected" } as never);
  assert.equal(c.title, "Waiting for you");
  assert.equal(c.primary?.words, "answer in chat");
});

test("M13.3: a saved step's thumbnail id reaches the details step list; other steps have none", () => {
  const thumb = "00000000-0000-4000-8000-0000000000e1";
  const base = view();
  const v = view({ steps: [{ ...base.steps[0]!, thumb }, base.steps[1]!] });
  assert.deepEqual(runCard(v, "ok").details.steps.map((s) => s.thumb), [thumb, null]);
});

test("an extract run lists its files with a download link and counts, never a value", () => {
  const v = view({
    screen: "result", run: { status: "done", live: false, endedAt: NOW }, controls: { pause: false, stop: false, runAgain: true },
    result: { receiptRef: null, evidence: [], byMethod: [], tokens: [], failedStep: null, files: [{ id: ID, name: "invoices-20261208.xlsx", format: "xlsx", rows: 25, problems: 2 }] },
  });
  const c = runCard(v, "ok");
  assert.deepEqual(c.files, [{ name: "invoices-20261208.xlsx", href: `/api/extract/${ID}`, note: "25 rows, 2 to check" }]);
  assert.deepEqual(runCard(view(), "ok").files, []);
});

test("a run ended by the owner's failure rule says its outcome, not a plain Done", () => {
  const [, v] = STATES.find(([n]) => n === "done, ended by the owner's rule")!;
  const card = runCard(v, "ok");
  assert.equal(card.title, "Stopped: nothing to download");
  assert.ok(!card.lines.some((l) => /Every step/.test(l)), "it does not claim every step worked");
  assert.equal(card.head.status, "stopped by your rule", "the head chip is not 'done'");
  assert.equal(card.head.tone, "muted", "a rule stop is a calm chip, not the live 'done' tone");
  assert.equal(runCard(view({ run: { status: "done", live: false, endedAt: NOW }, screen: "result", result: { receiptRef: null, evidence: [], byMethod: [], tokens: [], failedStep: null, files: [] } }), "ok").head.status, "done");
  assert.notEqual(runCard(view({ run: { status: "done", live: false, endedAt: NOW }, screen: "result", result: { receiptRef: null, evidence: [], byMethod: [], tokens: [], failedStep: null, files: [] } }), "ok").head.tone, "muted");
});

test("a failed end check shows what was missing", () => {
  const v = view({
    screen: "result", run: { status: "failed", live: false, endedAt: NOW }, controls: { pause: false, stop: false, runAgain: true },
    result: { receiptRef: null, evidence: [], byMethod: [], tokens: [], failedStep: null, files: [], checkMissing: "Acknowledgement number" },
  });
  const card = runCard(v, "ok");
  assert.match(card.lines[0]!, /Acknowledgement number/);
  assert.equal(card.head.status, "failed");
});
