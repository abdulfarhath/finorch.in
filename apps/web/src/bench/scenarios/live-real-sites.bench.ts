/**
 * Live real-site test (owner, 10 Dec 2026; harness apps/simulator/src/live, report docs/review/live/): findings that
 * the fake model can reproduce, one scenario each.
 * - L1: the order's model calls all fail (no key in the live container; here every request errors). The router posts
 *   its error card and no run starts; the brain's fallback words "so I start your task as you wrote it" must then NOT
 *   follow it (a false promise, I8). A run that does start keeps those words.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { THINK_FAILED_START } from "@/lib/brain/brain";
import { q } from "../harness/checks";
import { scenario } from "../harness/scenario";

const down = () => { throw new Error("model down (bench)"); };
const said = (cards: { t: string; data: unknown }[]) => cards.map((c) => JSON.stringify(c.data)).join("\n");

scenario("live:L1-no-false-start-when-the-order-cannot-start", { world: { model: { brain_reply: down, route_skill: down, show_card: down, order_site: down } } }, async (w) => {
  await w.human.say("open the population page of hyderabad on wikipedia and tell me the number");
  const runs = await q<{ n: number }>(w, `select count(*)::int n from runs where user_id = '${w.user.id}'`);
  const cards = await w.human.cards();
  assert.equal(runs[0]!.n, 0, "no run could start: every model call failed");
  assert.ok(cards.some((c) => c.t === "error"), `the failure is said on an error card: ${said(cards)}`);
  assert.ok(!said(cards).includes(THINK_FAILED_START), `no "I start your task" when nothing started: ${said(cards)}`);
});

scenario("live:L1-fallback-words-stay-when-the-task-starts", { world: { model: { brain_reply: down } } }, async (w) => {
  // Only the brain is down: the router still starts the learning run, so the fallback words are true and stay.
  await w.human.say("message chinnu saying hi on whatsapp");
  const runs = await q<{ n: number }>(w, `select count(*)::int n from runs where user_id = '${w.user.id}'`);
  assert.equal(runs[0]!.n, 1, "the learning run started");
  assert.ok(said(await w.human.cards()).includes(THINK_FAILED_START), "the fallback words say what happened");
});

// L1 + review MED 6: a side task while a run is live parks that run only together with the side task's start; if
// the router cannot place the side task (its model call fails), the live run is never left parked with nothing new.
scenario("live:L1-side-task-that-cannot-start-parks-nothing", { invariants: false, timeout: 120_000 }, async (w) => {
  await w.human.say("message chinnu saying hi on whatsapp");
  const wa = (await w.allRuns())[0]!;
  const chat = w.human.chatId;
  w.model.use({ route_skill: down, show_card: down, order_site: down });
  await w.human.say("meanwhile play husn song on youtube");
  const runs = await w.allRuns();
  const parked = (await q<{ parked_run_id: string | null }>(w, `select parked_run_id from chat_task_state where chat_id = '${chat}'`))[0]?.parked_run_id ?? null;
  if (parked) assert.ok(runs.some((r) => r.id !== wa.id), "a parked run always has the side task that parked it");
  assert.ok(!said(await w.human.cards(chat)).includes(THINK_FAILED_START), "no false start words");
  assert.ok(!["stopped", "failed"].includes(runs.find((r) => r.id === wa.id)!.status), "the live run is not ended by it");
});
