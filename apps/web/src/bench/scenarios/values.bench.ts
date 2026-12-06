/**
 * CORE2-0 bench, audit row "old order values typed" ("husn song" in WhatsApp, "chinnu" in YouTube) and R2.
 * SPEC-5 §7.2 values:*. Turned green by CORE2-1 (order-scoped values, one startRun) except the R2 regression.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { profileTable, q, runValuesProblems, subagentOf } from "../harness/checks";
import { approveSend, lastCard, lastRun, runSkill, typedOn, waOrder, ytOrder } from "../harness/flows";
import { i1, i9 } from "../harness/invariants";
import { scenario } from "../harness/scenario";
import { HOSTS } from "../harness/world";
import { POST as createRunRoute } from "@/app/api/runs/route";

const WA = "message chinnu saying hi on whatsapp";
const YT = "play husn song on youtube";

// Two items in knownRed ("CORE2-1+CORE2-5"): on 3ee61c1 the same-chat order also runs in the chat's OLD tab (a
// follow-up has no start page: the extension takes the allowed tab used last), so order-scoped values alone do not
// fix what the owner sees; the run must also open its own site (CORE2-5). The item that lands LAST removes the flag.
//
// CORE2-1 landed (order-scoped values: run_values per run, one value step at every start). Its part is removed from
// every flag. Still red, and why (checked on lane/core2-1):
// - same chat (wa-then-yt, yt-then-wa) and side task: CORE2-5, the follow-up runs in the chat's old tab (each run's
//   run_values already hold exactly its own order's values). The YouTube learning run may then still trip I9 (below).
// CORE2-3 landed (recipe format 4: {param} labels, start page, strict targets): the new-chat rows, the [run] button
// and POST /api/runs are green (their flags are removed).
// land13 (CORE2-1 + CORE2-3 merged onto CORE2-5 phase 2, D-land13): wa-then-yt-same-chat and side-task-values-isolated
// are green (flags removed); yt-then-wa-same-chat stays red under CORE2-5.

scenario("values:wa-then-yt-same-chat", {}, async (w) => {
  await waOrder(w, WA);
  await ytOrder(w, YT);
  assert.deepEqual(typedOn(w, HOSTS.wa), ["chinnu", "hi"]);
  assert.deepEqual(typedOn(w, HOSTS.yt), ["husn song"]);
  assert.equal((await w.chats()).length, 1, "both orders in the same chat");
  const runs = await w.allRuns();
  assert.equal(runs.length, 2);
  assert.deepEqual(runs.map((r) => r.status), ["done", "done"]);
  // CORE2-1: each order's values belong to its run (run_values), not to the user's hidden session.
  assert.deepEqual(await runValuesProblems(w), [], "run_values: each run holds exactly its own order's values");
});

scenario("values:wa-then-yt-new-chat", {}, async (w) => {
  await waOrder(w, WA);
  await w.human.newChat();
  await ytOrder(w, YT);
  assert.deepEqual(typedOn(w, HOSTS.wa), ["chinnu", "hi"]);
  assert.deepEqual(typedOn(w, HOSTS.yt), ["husn song"]);
  assert.equal((await w.chats()).length, 2);
  assert.deepEqual(await runValuesProblems(w), [], "run_values: each run holds exactly its own order's values");
});

scenario("values:yt-then-wa-same-chat", { knownRed: "CORE2-5" }, async (w) => {
  await ytOrder(w, YT);
  await waOrder(w, WA);
  assert.ok(!typedOn(w, HOSTS.wa).some((t) => /husn/i.test(t)), "no husn in WhatsApp");
  assert.ok(!typedOn(w, HOSTS.yt).some((t) => /chinnu/i.test(t)), "no chinnu in YouTube");
  assert.deepEqual(typedOn(w, HOSTS.wa), ["chinnu", "hi"]);
  assert.deepEqual(w.sent().map((s) => [s.contact, s.text]), [["chinnu", "hi"]]);
  assert.deepEqual(await runValuesProblems(w), [], "run_values: each run holds exactly its own order's values");
});

scenario("values:yt-then-wa-new-chat", {}, async (w) => {
  await ytOrder(w, YT);
  await w.human.newChat();
  await waOrder(w, WA);
  assert.ok(!typedOn(w, HOSTS.wa).some((t) => /husn/i.test(t)), "no husn in WhatsApp");
  assert.deepEqual(typedOn(w, HOSTS.wa), ["chinnu", "hi"]);
  assert.deepEqual(await runValuesProblems(w), [], "run_values: each run holds exactly its own order's values");
});

// The page stays the same between loads here (no rotation, no new chat on top): this row is about values only; the
// changing list is recipes:replay-changed-list-no-pause (CORE2-3).
const STABLE = { wa: { rotate: false, newOnTop: false } };

scenario("values:run-button-other-contact", { world: STABLE }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const saved = (await lastCard(w, "result"))!.data.save as { draftSkillId: string };
  const subagentId = (await subagentOf(w, saved.draftSkillId)).id;
  const before = w.browser.events.length;
  // The skill page's [run] with a new order: "message husn saying hello".
  await runSkill(w, subagentId, "message husn saying hello on whatsapp", { approve: true });
  const after = w.browser.events.slice(before).filter((e) => e.kind === "typed").map((e) => String(e.data.text));
  assert.ok(after.length > 0, "the [run] typed the new order's values");
  assert.ok(after.every((t) => ["husn", "hello"].includes(t)), `typed only husn / hello, got ${JSON.stringify(after)}`);
  assert.deepEqual(w.sent().at(-1), { contact: "husn", text: "hello", tab: w.sent().at(-1)!.tab });
});

scenario("values:retry-uses-own-values", {}, async (w) => {
  // Run A stops before Send (the owner stops it); a newer order B runs to the end; then A is retried.
  await w.human.say(WA);
  const a = (await lastRun(w))!;
  await w.human.action({ type: "run_stop", runId: a.id });
  await w.human.newChat();
  await waOrder(w, "message husn saying hello on whatsapp");
  const before = w.browser.events.length;
  await w.human.open((await w.chats())[0]!.id);
  await w.human.action({ type: "run_retry", runId: a.id });
  const retried = w.browser.events.slice(before).filter((e) => e.kind === "typed").map((e) => String(e.data.text));
  assert.ok(retried.length > 0, "the retry typed something");
  assert.ok(retried.every((t) => ["chinnu", "hi"].includes(t)), `the retry of A types A's values (chinnu, hi), got ${JSON.stringify(retried)}`);
  assert.deepEqual(i1(w, await w.allRuns()), []);
});

scenario("values:side-task-values-isolated", {}, async (w) => {
  // The WhatsApp run waits at Send; a side task in the same chat plays a song; then the parked run resumes.
  // D-rev24 (A7, D-core2-2a): a side task is said as one ("first …"); a plain new order while a run is open opens a
  // new chat (no park), so the side task is asked for in words.
  await w.human.say(WA);
  const wa = (await lastRun(w))!;
  assert.equal(wa.status, "ready_to_submit");
  await w.human.say(`first ${YT}`);
  const back = await w.human.button(/^resume$|back|go back/i);
  assert.ok(back, "the side task ended with a [resume] for the parked run");
  await w.human.click(back.label);
  await approveSend(w);
  assert.ok(!typedOn(w, HOSTS.yt).some((t) => /chinnu|^hi$/i.test(t)), `no WhatsApp value in YouTube: ${JSON.stringify(typedOn(w, HOSTS.yt))}`);
  assert.deepEqual(typedOn(w, HOSTS.yt), ["husn song"]);
  assert.deepEqual(w.sent().map((s) => [s.contact, s.text]), [["chinnu", "hi"]], "the parked run sent hi to chinnu");
});

scenario("values:api-runs-start-same-path", { world: STABLE }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const saved = (await lastCard(w, "result"))!.data.save as { draftSkillId: string };
  const subagentId = (await subagentOf(w, saved.draftSkillId)).id;
  const before = w.browser.events.length;
  const res = await w.as(() => createRunRoute(new Request("http://app.bench.test/api/runs", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ subagentId, values: { "session.contact": "husn", "session.message": "hello" } }),
  })));
  assert.equal(res.status, 201, `POST /api/runs with values: ${res.status} ${await res.clone().text()}`);
  const { run } = (await res.json()) as { run: { id: string; mode: "replay" | "prepare" } };
  await w.ext.start({ run_id: run.id, mode: run.mode });
  await w.idle();
  await approveSend(w);
  const typed = w.browser.events.slice(before).filter((e) => e.kind === "typed").map((e) => String(e.data.text));
  assert.deepEqual(typed.filter((t) => t), ["husn", "hello"]);
});

scenario("values:profile-pan-kept", { world: { values: { "session.pan": { value: "ABCPE1234F", label: "PAN" } } } }, async (w) => {
  // The PAN is a profile value (profile scope, CORE2-1); a WhatsApp order later does not clear it; no run writes it.
  assert.ok(await profileTable(w, "profile_values"), "profile_values: the profile scope exists");
  await waOrder(w, WA);
  const [pan] = await q<{ n: number }>(w, `select count(*)::int as n from profile_values where user_id = '${w.user.id}' and name = 'profile.pan' and valid`);
  assert.equal(pan!.n, 1, "profile.pan is still set after a WhatsApp order");
  // V-5: nothing writes a run value into the profile. The WhatsApp order's values stay with its run.
  const names = await q<{ name: string }>(w, `select name from profile_values where user_id = '${w.user.id}' order by name`);
  assert.deepEqual(names.map((r) => r.name), ["profile.pan"], "no run wrote a profile value");
  assert.deepEqual(await runValuesProblems(w), [], "the order's values are run values");
});
// CORE2-1: the world's `values` seed now goes through the user's profile write path (saveProfileValues, what settings /
// a profile card call), so the PAN is a profile value. The /lite run that reads it from the profile is
// lite:login-fill-captcha-submit-yes (its world values are profile values too).

// SPEC-5 §7.2 expected this row green on 3ee61c1. The bench found an R2 leak on the owner's YouTube order: the
// learning run saves the clicked result's label "husn song (official video)" (it holds the value; only a label EQUAL
// to a value is dropped today) in the recipe, and the tidy request sends it to the model. CORE2-3 RC-3 / RC-10
// (labels become {param}; a recipe never holds a value) fixes it. Learnings: loop/LEARNINGS.md (CORE2-0).
// Owner decision 7 Dec 2026 (R3): list labels are NOT hidden; the explorer may see a row named after a contact ("husn").
// R2 is unchanged: code-originated values never reach a model (typed values, session/profile values, tool arguments,
// recipe_tidy / route / brain prompts, failure reasons). i9 allows only the quoted labels of the page-table rows.
scenario("values:model-never-sees-values", {}, async (w) => {
  // Each order in its own chat (the same-chat leak is part of values:wa-then-yt-same-chat, CORE2-1).
  await waOrder(w, WA);
  await w.human.newChat();
  await ytOrder(w, YT);
  // I9 runs in the invariants too; here it is the scenario's own check, with the values named.
  assert.deepEqual(i9(w, await w.allRuns(), ["chinnu", "husn song"]), []);
  assert.ok(w.model.byTool("explore_act").length > 0, "the explorer was asked");
  // Everything of an explorer request except the quoted row labels of its page table stays value-free (R2).
  for (const r of w.model.byTool("explore_act")) {
    const page = r.text.slice(r.text.lastIndexOf("<page>"));
    const stateOnly = page.split("\n").map((l) => l.replace(/^(\[\d+\] \w+) "(?:[^"\\]|\\.)*"/, "$1")).join("\n");
    assert.ok(!/chinnu|husn/i.test(stateOnly), `explorer request #${r.n}: the page table holds a value outside a row label`);
  }
  // Tool arguments the explorer returned never carry a value (the model names session.x; code types it).
  for (const a of w.model.byTool("explore_act")) assert.ok(!/chinnu|husn/i.test(JSON.stringify(a.answer ?? "")), `explorer answer #${a.n} holds a value`);
});
