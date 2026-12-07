/**
 * CORE3-VALS (live bug 7 Dec, run 01a25096): the AI typed session.run_id into WhatsApp's search box, the run id reached the
 * page, and the brain then told the owner a false reason. Rows:
 *  1  ai-picks-run-id-is-refused: an AI TYPE of session.run_id is refused by code; the page never receives it
 *  1b the explorer is never offered session.run_id (session.today stays)
 *  2  training-run-has-order-values-before-step-1, a-failed-order-propose-leaves-the-run-as-it-was
 *  3  step-label-says-the-value-label, a-stuck-run-states-the-code-fact-to-the-brain
 *  4  (invariant I11 in harness/invariants.ts runs on every row)
 *  0  a-known-card-is-closed-when-a-run-starts, the-start-audit-says-who-started-it
 */
import "../harness/env";
import assert from "node:assert/strict";
import { auditLog, eq, runValues, type Tx } from "@orchesh/db";
import { loadRunView } from "@/lib/run-view";
import { lastRun, runSkill, savedSubagent, waOrder } from "../harness/flows";
import { find, whatsappScript, type ExplorerScript } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";

const WA = "message chinnu saying hi on whatsapp";

/** A model that names session.run_id for the search box until code tells it no, then does the careful flow. */
const runIdFirst = (): ExplorerScript => {
  const base = whatsappScript();
  return (v) => {
    const box = v.noPage ? undefined : find(v, "textbox", /^search/i)[0];
    if (box && !v.lastError.includes("value_not_allowed") && !v.done.some((d) => /search/i.test(d))) {
      return { op: "TYPE", target_id: box.id, value: "session.run_id", reason: "type the contact in search" };
    }
    return base(v);
  };
};

scenario("ai-picks-run-id-is-refused", { world: { explorer: { wa: runIdFirst() } } }, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const typed = w.typed(w.browser ? "whatsapp.test" : undefined).map((t) => t.text);
  assert.ok(!typed.some((t) => t.toLowerCase() === run.id), "the run id never reached a page");
  assert.ok(w.model.byTool("explore_act").some((r) => r.answer && JSON.stringify(r.answer).includes("session.run_id")), "the model did name session.run_id");
  assert.ok(typed.includes("chinnu"), "the run recovered: the contact was searched");
  assert.equal(run.status, "ready_to_submit");
});

scenario("the-explorer-is-never-offered-the-run-id", {}, async (w) => {
  await w.human.say(WA);
  const sent = w.model.byTool("explore_act").map((r) => r.text).join("\n");
  assert.ok(!/session\.run_id/.test(sent), "session.run_id is not in any explorer request");
  assert.ok(/session\.today/.test(sent), "session.today stays offered");
});

scenario("training-run-has-order-values-before-step-1", {}, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const propose = w.model.byTool("order_propose");
  assert.equal(propose.length, 1, "one order_propose call");
  const first = w.model.byTool("explore_act")[0]!;
  assert.ok(propose[0]!.at < first.at, "the values were proposed before the first explore call");
  const names = (await w.db.owner.select({ name: runValues.name, source: runValues.source }).from(runValues).where(eq(runValues.runId, run.id)))
    .filter((r) => r.source === "order").map((r) => r.name);
  assert.ok(names.includes("session.contact") && names.includes("session.message"), `run_values holds the contact and the message (${names.join(",")})`);
  const cards = (await w.human.cards()).map((c) => String((c.data as { markdown?: string }).markdown ?? ""));
  assert.ok(cards.some((m) => m.includes("from your order as Contact")), "the Used card names the label");
});

scenario("a-failed-order-propose-leaves-the-run-as-it-was", { world: { model: { order_propose: () => ({ values: "not a list" }) } } }, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "ready_to_submit", "the run went on and the explorer filled the values as before");
  assert.deepEqual(w.typed("whatsapp.test").filter((t) => t.box === "message").map((t) => t.text), ["hi"]);
});

const lying = (): ExplorerScript => {
  const base = whatsappScript();
  return (v) => {
    const a = base(v);
    return a.op === "TYPE" && /search/i.test(a.reason) ? { ...a, reason: "type the run id in search" } : a;
  };
};

scenario("step-label-says-the-value-label", { world: { explorer: { wa: lying() } } }, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const view = await loadRunView(w.db.owner as unknown as Tx, run.id);
  const typed = view.steps.find((s) => /^type Contact in /.test(s.intent));
  assert.ok(typed, `a step is named by code from the value label (${view.steps.map((s) => s.intent).join(" | ")})`);
  assert.ok(!view.steps.some((s) => /run id/i.test(s.intent)), "the AI's lying words are not the step name");
  assert.equal(typed.aiIntent, "type the run id in search", "the AI intent stays as a secondary field");
});

scenario("a-stuck-run-states-the-code-fact-to-the-brain", {
  world: { explorer: { wa: (() => { const b = whatsappScript(); return (v) => (v.done.some((d) => /search/i.test(d)) ? { op: "STUCK", reason: "the search shows no chat" } : b(v)); })() } },
}, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "waiting_human");
  const brain = w.model.byTool("brain_reply");
  assert.ok(brain.some((r) => /last step done \(named by code, true\): "type Contact in /.test(r.text)), "the brain got the code fact");
});

scenario("a-known-card-is-closed-when-a-run-starts", {}, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  await w.human.newChat();
  await w.human.say(WA);
  const card = [...(await w.human.cards())].reverse().find((c) => c.data.known);
  assert.ok(card, "the known skill is offered");
  await w.human.action({ type: "teach_start", mode: "training", taskText: WA });
  const after = [...(await w.human.cards())].find((c) => c.data.known);
  assert.equal((after!.data.known as { closed?: boolean }).closed, true, "the offer is closed once a run started");
  const audits = await w.db.owner.select({ actor: auditLog.actor, action: auditLog.action }).from(auditLog).where(eq(auditLog.userId, w.user.id));
  assert.ok(audits.some((a) => a.action === "run.training.start" && a.actor === "user"), "a button press is the user's start");
});

scenario("a-known-card-learn-again-carries-the-skill-start-page", {}, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  await w.human.newChat();
  await w.human.say(WA);
  const card = [...(await w.human.cards())].reverse().find((c) => c.data.known);
  const known = card?.data.known as { startUrl?: string } | undefined;
  assert.equal(known?.startUrl, "https://whatsapp.test/", "the card carries the skill's start page");
  await w.human.action({ type: "teach_start", mode: "training", taskText: WA, startUrl: known!.startUrl });
  assert.equal(((await lastRun(w))!.loopState as { training?: { startUrl?: string } }).training?.startUrl, "https://whatsapp.test/", "learning starts on the skill's page");
  assert.equal(w.model.byTool("order_site").length, 0, "no site question: the page is known");
});

scenario("a-due-relearn-audits-code-as-the-actor", { invariants: false }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  (w.wa.opts as { searchLabel: string }).searchLabel = "Find a chat";
  w.model.use({ act: () => ({ op: "BLOCKED", reason: "no element fits" }), explore_act: () => ({ op: "STUCK", reason: "no element fits" }) });
  for (let i = 0; i < 2; i++) {
    const r = await runSkill(w, sub.id, WA);
    assert.equal((await w.allRuns()).find((x) => x.id === r!.id)!.status, "needs_repair");
    await w.human.action({ type: "run_stop", runId: r!.id }).catch(() => undefined);
  }
  await w.human.say("message husn saying hello on whatsapp");
  const next = (await lastRun(w))!;
  assert.equal(next.mode, "training", "the due re-learn started by itself");
  const row = (await w.db.owner.select({ actor: auditLog.actor, target: auditLog.target }).from(auditLog).where(eq(auditLog.action, "run.training.start")))
    .find((a) => String(a.target).startsWith(next.id));
  assert.equal(row?.actor, "code", "code started it, not the user");
});
