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
import { and, auditLog, eq, messages, putRunValue, readRunValueForTyping, rules, runValues, type Tx } from "@orchesh/db";
import { fillFromOrder, proposeFromOrder, reapplyOrderValues } from "@/lib/order-values";
import { loadRunView } from "@/lib/run-view";
import { asOwner } from "../harness/gov-skills";
import { intentReply } from "../harness/brain-policy";
import { sectionOf } from "../harness/model";
import { lastRun, runSkill, savedSubagent, waOrder } from "../harness/flows";
import { find, whatsappScript, type ExplorerScript } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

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
  assert.ok(brain.some((r) => /last step done \(action and value label by code; element name from the page\): "type Contact in /.test(r.text)), "the brain got the code fact");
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

// ── review fixes ───────────────────────────────────────────────────────────────────────────────────────────

const runValueRowsOf = async (w: World, runId: string) =>
  w.db.owner.select({ name: runValues.name, label: runValues.label, source: runValues.source }).from(runValues).where(eq(runValues.runId, runId));

scenario("a-proposed-name-or-label-that-holds-the-value-is-not-kept", {
  world: { model: { order_propose: () => ({ values: [
    { name: "session.chinnu", label: "chinnu", quote: "chinnu", role: "person" },
    { name: "session.contact", label: "chinnu", quote: "chinnu", role: "person" },
    { name: "session.message", label: "Message", quote: "hi", role: "message" },
  ] }) } },
}, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const rows = await runValueRowsOf(w, run.id);
  assert.ok(!rows.some((r) => r.name === "session.chinnu"), "a name that holds the value is dropped");
  assert.ok(!rows.some((r) => r.label.toLowerCase().includes("chinnu")), `no label holds the value (${rows.map((r) => r.label).join(",")})`);
  assert.equal(rows.find((r) => r.name === "session.contact")?.label, "Contact", "the label is the name's own words");
});

scenario("an-asked-label-that-holds-a-value-is-not-kept", {
  world: { explorer: { wa: (() => { const b = whatsappScript(); let asked = false; return (v) => (!v.noPage && !asked && (asked = true) ? { op: "ASK", ask: { name: "session.who", label: "chinnu" }, reason: "ask who" } : b(v)); })() } },
}, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const rows = await runValueRowsOf(w, run.id);
  assert.ok(!rows.some((r) => r.label.toLowerCase().includes("chinnu")), `no label holds the value (${rows.map((r) => r.label).join(",")})`);
});

const ofRun = async (w: World) => {
  const run = (await lastRun(w))!;
  return { userId: w.user.id, sessionId: run.sessionId!, runId: run.id };
};

scenario("propose-refuses-built-in-secret-and-unquoted-values", {
  world: { model: { order_propose: () => ({ values: [
    { name: "session.run_id", label: "Run id", quote: "hi", role: "other" },
    { name: "session.password", label: "Password", quote: "hi", role: "other" },
    { name: "session.card_holder", label: "Card holder", quote: "hi", role: "other" },
    { name: "session.contact", label: "Contact", quote: "bob", role: "person" },
  ] }) } },
}, async (w) => {
  await w.human.say(WA); // the run creation made the same proposals
  const ctx = await ofRun(w);
  const kept = (await runValueRowsOf(w, ctx.runId)).filter((r) => ["session.run_id", "session.password", "session.card_holder"].includes(r.name) || r.label === "Contact");
  assert.deepEqual(kept, [], "nothing proposed was kept");
  const got = await proposeFromOrder(w.db.owner as unknown as Tx, ctx, "message chinnu saying hi on whatsapp");
  assert.deepEqual(got, [], "a built-in, a secret and a quote that is not in the order are all refused");
});

// Live run 8 (ae-contact-l1, "attach the file I attached (finorch-test-upload.png)"): the order named the owner's attached file
// and it was saved as a text value; every name of that file then held a value of the user and R2 hid the file from the AI.
scenario("propose-never-saves-the-attached-files-name-as-a-value", {
  world: { model: { order_propose: () => ({ values: [
    { name: "session.attachment_file", label: "Attachment file", quote: "finorch-test-upload.png", role: "other" },
    { name: "session.subject", label: "Subject", quote: "Test", role: "other" },
  ] }) } },
}, async (w) => {
  await w.human.say(WA);
  const ctx = await ofRun(w);
  const { putSessionBytes } = await import("@/lib/sessions-api");
  const order = "send the contact form, Subject Test, attach the file I attached (finorch-test-upload.png)";
  await asOwner(w, async (tx) => {
    await putSessionBytes(tx, { id: w.user.id }, { sessionId: ctx.sessionId, name: "file.finorch_test_upload", fileName: "finorch-test-upload.png", mime: "image/png", bytes: Buffer.from("x") });
    const got = await proposeFromOrder(tx, ctx, order);
    assert.deepEqual(got.map((g) => g.name), ["session.subject"], "the subject is a value; the attached file's name is not");
  });
});

// Owner 9 Dec: "search for chinnu, not hi" must change the run's value (the contact was "hi"), and say what changed.
// invariants off: the run was driven with the wrong value on purpose (I3), and the order text a correction is read from holds the new value (I9).
scenario("a-correction-changes-the-order-values-of-the-run", {
  invariants: false,
  world: { model: { order_propose: () => ({ values: [{ name: "session.contact", label: "Contact", quote: "hi", role: "person" }] }) } },
}, async (w) => {
  await w.human.say(WA);
  const ctx = await ofRun(w);
  await asOwner(w, async (tx) => {
    await putRunValue(tx, { userId: ctx.userId, runId: ctx.runId, name: "session.note", value: "hi", source: "you", label: "Note" });
    const read = async (name: string) => (await readRunValueForTyping(tx, ctx.runId, name))?.value;
    assert.equal(await read("session.contact"), "hi", "the wrong value the order gave");
    w.model.use({ order_values: () => ({ answers: [{ name: "session.contact", quote: "chinnu", role: "person" }] }) });
    const changed = await reapplyOrderValues(tx, ctx, WA, "search for chinnu");
    assert.deepEqual(changed.changed.map((c) => [c.name, c.quote]), [["session.contact", "chinnu"]]);
    assert.equal(await read("session.contact"), "chinnu", "the run's value changed");
    assert.equal(await read("session.note"), "hi", "a value the user typed is never touched");
    const again = await reapplyOrderValues(tx, ctx, WA, "search for chinnu");
    assert.deepEqual(again.changed, [], "nothing changed the second time");
    assert.equal(again.same.length, 1, "the correction names a value that already holds it");
    w.model.use({ order_values: () => ({ answers: [{ name: "session.contact", quote: "hi", role: "person" }] }) });
    assert.deepEqual((await reapplyOrderValues(tx, ctx, WA, "click the search icon first")).changed, [], "a quote that is not in the correction flips nothing");
  });
});

// Opus review 9 Dec: "hi" sits inside "which": a substring check let the AI's "hi" flip the contact on a step hint.
scenario("a-quote-inside-another-word-of-the-correction-flips-nothing", { invariants: false }, async (w) => {
  await w.human.say(WA);
  const ctx = await ofRun(w);
  await asOwner(w, async (tx) => {
    assert.equal((await readRunValueForTyping(tx, ctx.runId, "session.contact"))?.value, "chinnu", "the order gave chinnu");
    w.model.use({ order_values: () => ({ answers: [{ name: "session.contact", quote: "hi", role: "person" }] }) });
    const r = await reapplyOrderValues(tx, ctx, WA, "click the chat which is first");
    assert.deepEqual(r.changed, [], "nothing changed");
    assert.equal((await readRunValueForTyping(tx, ctx.runId, "session.contact"))?.value, "chinnu", "the value stays");
  });
});

scenario("propose-keeps-a-value-the-user-typed", {}, async (w) => {
  await w.human.say(WA);
  const ctx = await ofRun(w);
  await putRunValue(w.db.owner as unknown as Tx, { userId: ctx.userId, runId: ctx.runId, name: "session.contact", value: "Ravi", source: "you", label: "Contact" });
  w.model.use({ order_propose: () => ({ values: [{ name: "session.contact", label: "Contact", quote: "chinnu", role: "person" }] }) });
  const got = await proposeFromOrder(w.db.owner as unknown as Tx, ctx, "message chinnu saying hi on whatsapp");
  assert.deepEqual(got, [], "nothing saved over it");
  assert.equal((await runValueRowsOf(w, ctx.runId)).find((r) => r.name === "session.contact")?.source, "you");
});

scenario("a-closed-known-card-refuses-its-buttons", {}, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  await w.human.newChat();
  await w.human.say(WA);
  const known = (await w.db.owner.select({ id: messages.id, card: messages.card }).from(messages)).filter((m) => (m.card as { data?: { known?: unknown } }).data?.known).at(-1)!;
  const sub = (known.card as { data: { known: { subagentId: string } } }).data.known.subagentId;
  await w.human.action({ type: "teach_start", mode: "training", taskText: WA }, undefined, known.id); // the press that starts a run
  const runsBefore = (await w.allRuns()).length;
  const r1 = await w.human.action({ type: "run_start", subagentId: sub, taskText: WA }, undefined, known.id);
  const r2 = await w.human.action({ type: "teach_start", mode: "training", taskText: WA }, undefined, known.id);
  assert.match(String((r1 as { error?: string }).error), /offer is closed/);
  assert.match(String((r2 as { error?: string }).error), /offer is closed/);
  assert.equal((await w.allRuns()).length, runsBefore, "no new run from the old card");
});

scenario("a-run-it-replay-closes-the-known-card", {}, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  await w.human.newChat();
  await w.human.say(WA);
  const card = [...(await w.human.cards())].reverse().find((c) => c.data.known)!;
  await w.human.action({ type: "run_start", subagentId: (card.data.known as { subagentId: string }).subagentId, taskText: WA });
  const after = [...(await w.human.cards())].find((c) => c.data.known)!;
  assert.equal((after.data.known as { closed?: boolean }).closed, true, "[run it] closes the offer too");
});

scenario("a-held-start-resumed-by-the-rule-card-audits-code", {}, async (w) => {
  await w.db.owner.update(rules).set({ approvedAt: null }).where(and(eq(rules.domain, "whatsapp.test"), eq(rules.userId, w.user.id)));
  await w.human.say(WA);
  const sub = await w.human.action({ type: "missing_data_submit", values: [{ key: "site_address", value: "https://whatsapp.test/" }], fileKeys: [] });
  assert.ok(!("error" in sub), JSON.stringify(sub)); // the site question: the start is then held for the rule
  assert.equal((await w.allRuns()).length, 0, "the start is held for the site rule");
  const [rule] = await w.db.owner.select({ id: rules.id }).from(rules).where(and(eq(rules.domain, "whatsapp.test"), eq(rules.userId, w.user.id)));
  await w.human.action({ type: "confirm_rule", ruleId: rule!.id, verdict: "allow" });
  const run = (await lastRun(w))!;
  assert.ok(run, "the held start ran after allow " + JSON.stringify((await w.human.cards()).map((c) => [c.t, JSON.stringify(c.data).slice(0, 140)])));
  const row = (await w.db.owner.select({ actor: auditLog.actor, target: auditLog.target }).from(auditLog).where(eq(auditLog.action, "run.training.start")))
    .find((a) => String(a.target).startsWith(run.id));
  assert.equal(row?.actor, "code");
});

scenario("a-relearn-start-does-not-propose-values", { invariants: false }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  (w.wa.opts as { searchLabel: string }).searchLabel = "Find a chat";
  const good = { act: w.model.policy("act")!, explore_act: w.model.policy("explore_act")! };
  w.model.use({ act: () => ({ op: "BLOCKED", reason: "no element fits" }), explore_act: () => ({ op: "STUCK", reason: "no element fits" }) });
  for (let i = 0; i < 2; i++) {
    const r = await runSkill(w, sub.id, WA);
    await w.human.action({ type: "run_stop", runId: r!.id }).catch(() => undefined);
  }
  w.model.use(good);
  const before = w.model.byTool("order_propose").length;
  await w.human.say("message husn saying hello on whatsapp");
  assert.equal((await lastRun(w))!.mode, "training", "the re-learn started");
  assert.equal(w.model.byTool("order_propose").length, before, "a re-learn fills its values through the skill, not through a proposal");
});

// ── Owner 9 Dec: a correction said in the chat during a live run ────────────────────────────────────────────────

/** The run types the contact, then is unsure (STUCK) until the user's hint, then does the careful flow. */
const stuckAfterSearch = (): ExplorerScript => {
  const base = whatsappScript();
  return (v) => {
    const hinted = /search for chinnu|search icon/i.test(sectionOf(v.req.user, "Guide from the user (taught rules and guidance, may be empty)"));
    return !hinted && v.done.some((d) => /search/i.test(d)) && !v.noPage ? { op: "STUCK", reason: "the search shows no chat" } : base(v);
  };
};
// Owner 15 Dec: a contact and a message on the same "hi" can no longer both be proposed (the message keeps it). The wrong
// contact here is the case code cannot see: the AI said "hi" is the person and nothing else claimed it.
const WRONG_CONTACT = { order_propose: () => ({ values: [{ name: "session.contact", label: "Contact", quote: "hi", role: "person" }] }) };
const MESSAGE_HI = { name: "session.message", quote: "hi", role: "message" };
const steerWords = (msg: string, _state: string, req: Parameters<typeof intentReply>[0]) =>
  /^(search for chinnu|click the search icon)/i.test(msg) ? intentReply(req, { intent: "steer", hint: msg }) : null;

scenario("a-spoken-correction-changes-the-value-says-so-and-redoes-the-type", {
  invariants: false,
  world: { explorer: { wa: stuckAfterSearch() }, model: { ...WRONG_CONTACT, order_values: () => ({ answers: [{ name: "session.contact", quote: "chinnu", role: "person" }, MESSAGE_HI] }), } , brainWords: steerWords },
}, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "waiting_human", "the run is unsure and waits");
  await w.human.say("search for chinnu in the search box first");
  await w.idle();
  const value = await asOwner(w, (tx) => readRunValueForTyping(tx, run.id, "session.contact"));
  assert.equal(value?.value, "chinnu", "the run's value changed");
  const cards = (await w.human.cards()).map((c) => String((c.data as { markdown?: string }).markdown ?? ""));
  assert.ok(cards.some((m) => m.includes("Used “chinnu” from your order as Contact")), "the Used card says what changed");
  const reply = (await w.human.cards()).map((c) => JSON.stringify(c.data)).join("\n");
  assert.ok(reply.includes("Contact is now “chinnu”"), "code says what changed, not the brain's promise");
  const lastExplore = w.model.byTool("explore_act").map((r) => r.text).join("\n");
  assert.ok(lastExplore.includes("Do that step again with the new value"), "the explorer was told to do the typing step again");
});

scenario("a-spoken-step-hint-changes-no-value-and-says-no-value-changed", {
  invariants: false,
  world: { explorer: { wa: stuckAfterSearch() }, model: { ...WRONG_CONTACT, order_values: () => ({ answers: [{ name: "session.contact", quote: "hi", role: "person" }, MESSAGE_HI] }), } , brainWords: steerWords },
}, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  await w.human.say("click the search icon first");
  await w.idle();
  const value = await asOwner(w, (tx) => readRunValueForTyping(tx, run.id, "session.contact"));
  assert.equal(value?.value, "hi", "no value changed");
  const all = (await w.human.cards()).map((c) => JSON.stringify(c.data)).join("\n");
  assert.ok(!/ is now “/.test(all), "no 'is now' for a step hint");
});

// Owner 9 Dec: "text hi to chinnu on whatsapp": the slot "Contact name to message" took "hi" because its label had the word
// message. The AI names each quote's value and role; code only verifies. Through fillFromOrder with a stubbed AI transport.
const TEXT_HI = "text hi to chinnu on whatsapp";
const SLOTS = [{ name: "session.recipient", label: "Contact name to message" }, { name: "session.body", label: "Message to send" }];
const slotRow = (title: string, answers: unknown[], expect: { contact?: string; message?: string }) =>
  scenario(title, { invariants: false, world: { model: { order_propose: () => ({ values: [] }) } } }, async (w) => {
    await w.human.say(WA);
    const ctx = await ofRun(w);
    await asOwner(w, async (tx) => {
      w.model.use({ order_values: () => ({ answers }) });
      await fillFromOrder(tx, ctx, TEXT_HI, SLOTS);
      const contact = (await readRunValueForTyping(tx, ctx.runId, "session.recipient"))?.value;
      const message = (await readRunValueForTyping(tx, ctx.runId, "session.body"))?.value;
      assert.notEqual(contact, "hi", "hi is never the contact");
      assert.equal(contact, expect.contact, "the contact slot");
      assert.equal(message, expect.message, "the message slot");
    });
  });
slotRow("order-slots-text-hi-to-chinnu-the-ai-roles-decide", [{ name: "session.recipient", quote: "chinnu", role: "person" }, { name: "session.body", quote: "hi", role: "message" }], { contact: "chinnu", message: "hi" });
slotRow("order-slots-answer-without-a-role-is-thrown-away", [{ name: "session.recipient", quote: "hi" }, { name: "session.body", quote: "hi" }], {});
slotRow("order-slots-role-other-never-takes-the-contact-before-a-person", [{ name: "session.recipient", quote: "hi", role: "other" }, { name: "session.body", quote: "hi", role: "message" }, { name: "session.other", quote: "chinnu", role: "person" }], { message: "hi" });
