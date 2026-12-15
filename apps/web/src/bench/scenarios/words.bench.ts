/**
 * CORE2-0 bench, the chat controller rows (SPEC-5 §6, §7.2 words:*): the brain offers only what the state allows,
 * one reply per message, the review after the end, buttons = side panel = words, keep-this, one rule card, and the
 * C1 regression (a value NAME is not a secret, D-secret1). Turned green by CORE2-2 (except the regression row).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { approveAndSign, loadVerifiedSkill, saveTokens, withUser, writeSkillVersion } from "@orchesh/db";
import type { Recipe, RecipeStep } from "@orchesh/shared";
import { q } from "../harness/checks";
import { appDb } from "@/lib/db";
import { loadReview } from "@/lib/review";
import { intentReply, intentsOf } from "../harness/brain-policy";
import { enter, leave, newCards, textOf, WA } from "../harness/states";
import { lastRun, pressSendAndConfirm, runSkill, savedSubagent } from "../harness/flows";
import { scenario } from "../harness/scenario";
import { viewOf, whatsappScript } from "../harness/explorer-policy";
import { sectionOf } from "../harness/model";

/**
 * SPEC-5 table 6.3: the intents the brain may use in a state (training mode). A7 (6.6) splits `new_task` in two:
 * `new_order` (a new chat) and `side_task` (park this run); a side task needs an open run to come back to.
 */
const ALLOWED: Record<string, string[]> = {
  NO_RUN: ["new_order", "rule", "question"],
  WAIT_APPROVE: ["steer", "confirm_done", "retry_step", "approve", "decline", "new_order", "side_task", "stop", "pause", "rule", "question"],
  REVIEW: ["answer", "confirm_done", "retry_step", "new_order", "save", "rule", "question"],
};

scenario("words:brain-offers-only-allowed-actions", { invariants: false }, async (w) => {
  const bad: string[] = [];
  for (const s of ["NO_RUN", "WAIT_APPROVE", "REVIEW"] as const) {
    const run = await enter(w, s);
    const n = w.model.log.length;
    await w.human.say("what are you doing?");
    const req = w.model.log.slice(n).find((r) => r.tool === "brain_reply" && !/<message>\(none\)<\/message>/.test(r.text));
    const got = req ? intentsOf(req).sort() : [];
    if (JSON.stringify(got) !== JSON.stringify([...ALLOWED[s]!].sort())) bad.push(`${s}: the brain's intent list is ${JSON.stringify(got)}, table 6.3 allows ${JSON.stringify(ALLOWED[s])}`);
    await leave(w, run);
  }
  assert.deepEqual(bad, []);
});

scenario("words:one-reply-per-message-no-canned-refusal", { invariants: false }, async (w) => {
  const bad: string[] = [];
  for (const s of ["NO_RUN", "WAIT_VALUE", "WAIT_APPROVE", "REVIEW"] as const) {
    const run = await enter(w, s);
    for (const msg of ["what are you doing?", "its done", "type it again", "stop"]) {
      const from = (await w.human.cards()).length;
      const brainBefore = w.model.byTool("brain_reply").filter((r) => /<message>\(none\)<\/message>/.test(r.text)).length;
      await w.human.say(msg);
      const events = w.model.byTool("brain_reply").filter((r) => /<message>\(none\)<\/message>/.test(r.text)).length - brainBefore;
      // The run's own "Click Send?" [Yes] card (asked again after a redo) is the run's, not a reply (as words-matrix).
      const runCard = (c: { data: Record<string, unknown> }) => ((c.data.buttons ?? []) as { action?: { type?: string } }[]).some((b) => b.action?.type === "approve_click");
      const replies = (await newCards(w, from)).filter((c) => c.t === "text" && !/^Used “/.test(textOf(c)) && c.data.memory === undefined && !runCard(c)).map(textOf);
      const own = replies.length - events;
      if (own !== 1) bad.push(`${s} "${msg}": ${own} replies (${replies.join(" / ")})`);
      if (replies.some((r) => /run not found|could not think|goes on by itself|another run is still open|other chat is still working|did not pass|could not take that/i.test(r))) bad.push(`${s} "${msg}": canned refusal: ${replies.join(" / ")}`);
    }
    await leave(w, run);
  }
  assert.deepEqual(bad, []);
});

scenario("words:review-after-end-no-run-not-found", { invariants: false }, async (w) => {
  await w.human.say(WA);
  await pressSendAndConfirm(w);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "done");
  const from = (await w.human.cards()).length;
  await w.human.say("I pressed Send");
  const replies = (await newCards(w, from)).filter((c) => c.t === "text").map(textOf);
  assert.ok(!replies.some((r) => /run not found/i.test(r)), `no "Run not found": ${replies.join(" / ")}`);
  assert.ok(replies.some((r) => /sent|done|finished/i.test(r)), `the reply gives the run summary: ${replies.join(" / ")}`);
  const review = await withUser(appDb(), w.user.id, (tx) => loadReview(tx, run.id)).then(() => "ok", (e: unknown) => (e instanceof Error ? e.message : String(e)));
  assert.equal(review, "ok", "the review page of the ended run answers with its summary");
});

// The WhatsApp list stays still here (rotate off): this row checks the three input paths; a list that moves between
// replays is CORE2-3's row (recipes:replay-changed-list-no-pause), which would end the 2nd replay in needs_repair first.
// D-core2-2d: green. At the approve card the side panel's main button is [Yes] for that gate id (`approve` frame with
// the gate id from the server's `gate` frame); it reaches the controller as the socket's user, as the chat's [Yes].
scenario("words:buttons-and-side-panel-same-path", { invariants: false, timeout: 120_000, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  // The same send answered three ways: the card's button, the word "yes" (refused: words never press), the side panel's button.
  const outcome: Record<string, { sent: number; status: string }> = {};
  // Each way in its own chat; the run of the way before is ended first.
  for (const way of ["button", "word", "panel"] as const) {
    await enter(w, "WAIT_APPROVE_REPLAY");
    const run = (await lastRun(w))!;
    const sent = w.sent().length;
    if (way === "button") await w.human.yes();
    else if (way === "word") await w.human.say("yes");
    else await w.human.pressContinue();
    const end = (await w.allRuns()).find((r) => r.id === run.id)!;
    outcome[way] = { sent: w.sent().length - sent, status: end.status };
    await leave(w, end);
  }
  // Panel spec 3 + 4 (owner, 15 Dec): a typed "yes" never presses (only the card's own button does): nothing sent, the run still waits.
  assert.deepEqual(outcome.word, { sent: 0, status: "waiting_human" }, "the word \"yes\" presses nothing");
  assert.deepEqual(outcome.panel, outcome.button, "the side panel = [Yes]");
  assert.deepEqual(outcome.button, { sent: 1, status: "done" });
});

scenario("words:keep-this-saves-the-rule", { invariants: false }, async (w) => {
  w.model.use({ brain_reply: (req) => /search for the contact first/.test(req.text.slice(req.text.lastIndexOf("<message>")))
    ? intentReply(req, { intent: "rule", rule: "Search for the contact first, then open the chat." })
    : intentReply(req, { intent: "question" }) });
  await w.human.newChat();
  await w.human.say("search for the contact first next time");
  const card = [...(await w.human.cards())].reverse().find((c) => (c.data.memory as { ask?: string } | undefined)?.ask === "keep");
  assert.ok(card, "a rule card asks \"Keep this?\"");
  const memoryId = (card.data.memory as { memoryId: string }).memoryId;
  await w.human.action({ type: "memory_keep", memoryId });
  const [m] = (await w.db.owner.execute(`select status from memories where id = '${memoryId}'` as never) as unknown as { rows: { status: string }[] }).rows;
  assert.equal(m?.status, "approved", "the rule is kept in the database");
  const again = (await w.human.cards()).find((c) => (c.data.memory as { memoryId?: string } | undefined)?.memoryId === memoryId);
  assert.notEqual((again?.data.memory as { ask?: string } | undefined)?.ask, "keep", "after a reload the card no longer asks to keep it (the result is in the chat, not only in the browser)");
});

scenario("words:one-rule-card-only", { invariants: false }, async (w) => {
  // The model is unsure at the chat list (STUCK, the user does one step) until the user's hint. One message that both
  // steers and says "keep this as a rule" makes ONE rule card, whichever single intent the brain names for it:
  // - steer: the hint is a new try; when it works, askKeepRule asks once to keep it (D-rev22: restored check);
  // - rule: the rule card (keepRule) is the one card; nothing asks again.
  const good = whatsappScript();
  let pick: "steer" | "rule" = "steer";
  w.model.use({
    explore_act: (req) => {
      const v = viewOf(req);
      const hinted = /search the name first/i.test(sectionOf(req.user, "Guide from the user (taught rules and guidance, may be empty)"));
      return !hinted && !v.noPage && !v.done.length ? { op: "STUCK", reason: "two chats could fit" } : good(v);
    },
    brain_reply: (req) => {
      const msg = req.text.slice(req.text.lastIndexOf("<message>"));
      if (/search the name first/.test(msg)) {
        return pick === "steer"
          ? intentReply(req, { intent: "steer", hint: "search the name first" })
          : intentReply(req, { intent: "rule", rule: "Search for the contact before you open a chat." });
      }
      if (/message chinnu/.test(msg)) return intentReply(req, { intent: "new_order", order: WA });
      return intentReply(req, { intent: "question" });
    },
  });
  for (const p of ["steer", "rule"] as const) {
    pick = p;
    await w.human.newChat();
    await w.human.say(WA);
    await w.human.say("search the name first, and keep this as a rule");
    const rules = (await w.human.cards()).filter((c) => (c.data.memory as { ask?: string } | undefined)?.ask === "keep");
    assert.equal(rules.length, 1, `${p}: one message that steers and asks for a rule makes one rule card (got ${rules.length})`);
    await leave(w, await lastRun(w));
  }
});


scenario("words:connector-value-name-not-secret", { invariants: false, world: { values: { "session.mail_1": { value: "note text for the bench", label: "Note" } } } }, async (w) => {
  // C1 / D-secret1: a connector tool whose input names a value (session.mail_1) is not refused as a secret.
  await withUser(appDb(), w.user.id, (tx) => saveTokens(tx, "demo", { access_token: "bench-token" }, { scopes: ["notes.send"], accountLabel: "bench" }));
  w.model.use({ brain_reply: (req) => /send my note/.test(req.text.slice(req.text.lastIndexOf("<message>")))
    ? intentReply(req, { intent: "question" }, { reply: "I send it with Demo.", tools: [{ name: "use_connector", tool: "demo.send_note", input: { note: "session.mail_1" } }] })
    : intentReply(req, { intent: "question" }) });
  await w.human.newChat();
  await w.human.say("send my note with demo");
  const texts = (await w.human.cards()).map(textOf).join(" / ");
  assert.doesNotMatch(texts, /looked like personal data|did not pass that on/i, "the value name is not refused");
  assert.ok(await w.human.approveAsk(), `the send asks "Send … with Demo?" [Yes]: ${texts}`);
  void runSkill;
  void savedSubagent;
});

/**
 * D-rev31: a saved skill whose Send gate has NO after-check (format 3, or a format 4 step with no `post`): "its done" with
 * nothing sent is still ONE reply, then [Yes] again, and never "do it yourself" (a hand send cannot pass there).
 */
async function resign(w: Parameters<typeof q>[0], subId: string, mutate: (r: Recipe) => Recipe, steps?: RecipeStep[]) {
  const [k] = await q<{ id: string }>(w, `select id from skills where subagent_id = '${subId}' order by version desc limit 1`);
  const sk = await withUser(appDb(), w.user.id, (tx) => loadVerifiedSkill(tx, k!.id));
  const recipe = mutate(steps ? { name: sk.recipe.name, domains: sk.recipe.domains, steps, questions: [] } as Recipe : JSON.parse(JSON.stringify(sk.recipe)) as Recipe);
  await withUser(appDb(), w.user.id, async (tx) => {
    const v = await writeSkillVersion(tx, { userId: w.user.id, subagentId: subId, files: { "recipe.json": recipe, "fieldmap.json": sk.fieldmap, "gates.json": sk.gates } });
    await approveAndSign(tx, { skillId: v.id, userId: w.user.id });
  });
}

for (const variant of ["format3", "v4-no-post"] as const) {
  scenario(`words:one-reply-at-approve-no-after-check-${variant}`, { invariants: false, timeout: 180_000, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
    const first = await enter(w, "WAIT_APPROVE_REPLAY");
    await leave(w, first);
    const [subRow] = await q<{ subagent_id: string }>(w, `select subagent_id from skills where user_id = '${w.user.id}' order by created_at desc limit 1`);
    const sub = { id: subRow!.subagent_id };
    if (variant === "format3") {
      const [train] = await q<{ ls: { training: { steps: RecipeStep[] } } }>(w, `select loop_state as ls from runs where mode = 'training' and user_id = '${w.user.id}' order by created_at desc limit 1`);
      const literal = JSON.parse(JSON.stringify(train!.ls.training.steps).replaceAll("{contact}", "chinnu").replaceAll("{message}", "hi")) as RecipeStep[];
      await resign(w, sub.id, (r) => r, literal);
    } else {
      // The first replay upgrades the skill to format 4; then the Send gate step loses its `post`.
      const up = await runSkill(w, sub.id, WA, { approve: true });
      assert.equal((await w.allRuns()).find((r) => r.id === up!.id)!.status, "done");
      await resign(w, sub.id, (r) => { for (const st of r.steps) if (st.gate === "SUBMIT") delete (st as { post?: unknown }).post; return r; });
    }
    await w.human.newChat();
    const run = (await runSkill(w, sub.id, WA))!;
    if (run.status === "ready_to_submit") await w.human.action({ type: "field_review_confirm", runId: run.id });
    const sent = w.sent().length;
    const from = (await w.human.cards()).length;
    await w.human.say("its done");
    assert.equal(w.sent().length, sent, "nothing is sent");
    const runCard = (c: { data: Record<string, unknown> }) => ((c.data.buttons ?? []) as { action?: { type?: string } }[]).some((b) => b.action?.type === "approve_click");
    const replies = (await newCards(w, from)).filter((c) => c.t === "text" && !runCard(c)).map(textOf);
    assert.equal(replies.length, 1, `one reply: ${replies.join(" / ")}`);
    assert.doesNotMatch(replies[0]!, /yourself/i, "a hand send cannot pass here: no \"do it yourself\"");
    assert.match(replies[0]!, /Press Yes/, "[Yes] is the way");
    assert.ok(await w.human.approveAsk(), "[Yes] is asked again");
    await leave(w, run);
  });
}
