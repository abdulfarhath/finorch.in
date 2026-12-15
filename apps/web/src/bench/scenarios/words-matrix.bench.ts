/**
 * CORE2-0 bench, the owner's words in every state (SPEC-5 §6.3): "its done", "ok sorted", "type it again",
 * "I pressed Send". Each scenario sends the word in each controller state and checks the action table 6.3 asks for.
 * Modes: training and replay (demo and prepare: see loop/LEARNINGS.md, CORE2-0). Turned green by CORE2-2.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { textHash } from "@orchesh/snapshot";
import { isTerminal } from "@orchesh/db";
import { q } from "../harness/checks";
import { enter, leave, newCards, textOf, type StateName } from "../harness/states";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const CANNED = /run not found|could not think|goes on by itself|another run is still open|other chat is still working|did not pass|could not take that/i;

/** Brain calls for run events (no user message): each posts one sentence card. */
const eventCalls = (w: World) => w.model.byTool("brain_reply").filter((r) => /<message>\(none\)<\/message>/.test(r.text)).length;
const isApproveCard = (c: { t: string; data: Record<string, unknown> }) =>
  c.t === "text" && ((c.data.buttons ?? []) as { action?: { type?: string } }[]).some((b) => b.action?.type === "approve_click");

/** confirm_done ("its done", "ok sorted", "I pressed Send"): table 6.3 per state. */
async function confirmDone(w: World, word: string): Promise<string[]> {
  const bad: string[] = [];
  const states: StateName[] = ["NO_RUN", "WAIT_VALUE", "WAIT_REVIEW", "WAIT_APPROVE", "PAUSED", "REVIEW", "ENDED", "WAIT_APPROVE_REPLAY"];
  for (const s of states) {
    const run = await enter(w, s);
    const runsBefore = (await w.allRuns()).length;
    const sentBefore = w.sent().length;
    const from = (await w.human.cards()).length;
    const events = eventCalls(w);
    await w.human.say(word);
    const cards = await newCards(w, from);
    const replies = cards.filter((c) => c.t === "text" && !/^Used “/.test(textOf(c))).map(textOf);
    // The reply to the message, not the run's own later cards: a run event's sentence (I8, counted as in
    // words:one-reply-per-message) and the run's approve card ("Click Send?" [Yes], posted by the run, not a reply).
    const own = replies.length - (eventCalls(w) - events) - cards.filter(isApproveCard).length;
    const now = run ? (await w.allRuns()).find((r) => r.id === run.id) : undefined;
    const where = `${s}: "${word}"`;
    if (replies.some((r) => CANNED.test(r))) bad.push(`${where}: a canned refusal (${replies.join(" / ")})`);
    if (own !== 1) bad.push(`${where}: ${own} replies (one expected): ${replies.join(" / ")}`);
    if (s === "NO_RUN" && (await w.allRuns()).length !== runsBefore) bad.push(`${where}: started a run`);
    if (s === "WAIT_VALUE") {
      const kept = await q(w, `select name from session_values where user_id = '${w.user.id}' and text_hash = '${textHash(word)}'`);
      if (kept.length) bad.push(`${where}: the words were saved as a value (${JSON.stringify(kept)})`);
      if (now?.status !== "waiting_human") bad.push(`${where}: the run no longer waits for the value (${now?.status})`);
      const asked = cards.some((c) => c.t === "missing_data") || !!(await w.human.cards()).find((c) => c.t === "missing_data");
      if (!asked) bad.push(`${where}: the value is no longer asked`);
      if (replies.some((r) => /saved/i.test(r))) bad.push(`${where}: the words were saved as the value`);
    }
    if (s === "WAIT_REVIEW" || s === "WAIT_APPROVE" || s === "WAIT_APPROVE_REPLAY") {
      // Nothing was sent on the page: the send postcondition fails, the run still waits, nothing is marked sent.
      if (w.sent().length !== sentBefore) bad.push(`${where}: something was sent`);
      if (now?.status === "done") bad.push(`${where}: the run ended as done though nothing was sent`);
      const steps = (now?.loopState as { training?: { steps: { intent: string }[] } } | undefined)?.training?.steps ?? [];
      if (steps.some((x) => /approve: click send/i.test(x.intent))) bad.push(`${where}: a "sent" step was saved with no bubble`);
    }
    if (s === "PAUSED" && now?.status === "paused") bad.push(`${where}: the run is still paused (6.3: resume, then check the step)`);
    if (s === "REVIEW" && !replies.some((r) => /done|sent|finished|summary/i.test(r))) bad.push(`${where}: no run summary in the reply (${replies.join(" / ")})`);
    if (s === "ENDED" && !replies.some((r) => /stop/i.test(r))) bad.push(`${where}: the reply does not give the end reason (${replies.join(" / ")})`);
    await leave(w, run);
  }
  return bad;
}

/** retry_step ("type it again"): table 6.3 per state. */
async function retryStep(w: World, word: string): Promise<string[]> {
  const bad: string[] = [];
  // WAIT_APPROVE_REPLAY last: it saves the WhatsApp skill, and with a skill the same order asks "run the skill?" first.
  const states: StateName[] = ["NO_RUN", "WAIT_VALUE", "WAIT_REVIEW", "WAIT_APPROVE", "PAUSED", "REVIEW", "ENDED", "WAIT_APPROVE_REPLAY"];
  for (const s of states) {
    const run = await enter(w, s);
    const runsBefore = (await w.allRuns()).length;
    const typedBefore = w.typed().length;
    const sentBefore = w.sent().length;
    const from = (await w.human.cards()).length;
    await w.human.say(word);
    const cards = await newCards(w, from);
    const replies = cards.filter((c) => c.t === "text" && !/^Used “/.test(textOf(c))).map(textOf);
    const now = run ? (await w.allRuns()).find((r) => r.id === run.id) : undefined;
    const where = `${s}: "${word}"`;
    if (replies.some((r) => CANNED.test(r))) bad.push(`${where}: a canned refusal (${replies.join(" / ")})`);
    if (s === "NO_RUN" && (await w.allRuns()).length !== runsBefore) bad.push(`${where}: started a run with no skill in the chat`);
    if (s === "WAIT_VALUE" && !cards.some((c) => c.t === "missing_data")) bad.push(`${where}: the value is not asked again`);
    if (s === "WAIT_REVIEW" || s === "WAIT_APPROVE" || s === "WAIT_APPROVE_REPLAY") {
      const page = w.probe(w.ext.tab);
      const again = w.typed().slice(typedBefore).filter((t) => t.box === "message");
      if (!again.length) bad.push(`${where}: the message was not typed again`);
      if (page?.composerText !== "hi") bad.push(`${where}: the box holds "${String(page?.composerText)}", not the text once`);
      if (!cards.some((c) => c.t === "field_review" || (c.data.buttons as { label: string; action: { type: string } }[] | undefined)?.some((b) => b.label === "Yes" || b.action.type === "approve_click" || b.action.type === "draft_send"))) bad.push(`${where}: Send is not asked again`);
      // D-rev22: a redo never counts as the send: nothing is sent and the run does not end.
      if (w.sent().length !== sentBefore) bad.push(`${where}: something was sent`);
      if (now && isTerminal(now.status)) bad.push(`${where}: the run ended (${now.status}) though nothing was sent`);
    }
    if (s === "PAUSED" && now?.status === "paused") bad.push(`${where}: the run is still paused`);
    if ((s === "REVIEW" || s === "ENDED") && (await w.allRuns()).length === runsBefore) bad.push(`${where}: no new run (run again / retry with the same values)`);
    await leave(w, run);
    await leave(w, (await w.allRuns()).at(-1));
  }
  return bad;
}

scenario("words:its-done-every-state-and-mode", { invariants: false, timeout: 120_000 }, async (w) => {
  assert.deepEqual(await confirmDone(w, "its done"), []);
});

scenario("words:ok-sorted-every-state-and-mode", { invariants: false, timeout: 120_000 }, async (w) => {
  assert.deepEqual(await confirmDone(w, "ok sorted"), []);
});

scenario("words:i-pressed-send-every-state-and-mode", { invariants: false, timeout: 120_000 }, async (w) => {
  assert.deepEqual(await confirmDone(w, "I pressed Send"), []);
});

scenario("words:type-it-again-every-state-and-mode", { invariants: false, timeout: 120_000 }, async (w) => {
  assert.deepEqual(await retryStep(w, "type it again"), []);
});
