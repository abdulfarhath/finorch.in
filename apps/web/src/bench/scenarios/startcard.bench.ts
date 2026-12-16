/**
 * D-startcard1: the chat-start card, end to end on the real engine with the mocked AI (bench model). The brain has the task;
 * before its run is made the user is asked where it runs ("How should I do this?": my Chrome / the live browser), or told in one
 * line when the answer is already known. The press makes the run with runs.where set and the run goes on; "Remember my choice"
 * writes users.settings.defaultWhere, so the next order gets the line, not the card.
 *
 * The live browser counts as set up here when BROWSER_LAUNCHER is local (only read, nothing is launched: the bench's fake
 * extension runs the task either way). The user's Chrome counts as connected with a paired device of their own seen lately.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { withUser } from "@orchesh/db";
import { START_CARD_TERMS } from "@orchesh/shared";
import { appDb } from "@/lib/db";
import { holdQuote } from "@/lib/credits/meter";
import { q } from "../harness/checks";
import { approveSend, lastRun, savedSubagent, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const ORDER = "message chinnu saying hi on whatsapp";

/** The live browser set up (per-run mode), for the row only. */
async function liveOn<T>(fn: () => Promise<T>): Promise<T> {
  const was = process.env.BROWSER_LAUNCHER;
  process.env.BROWSER_LAUNCHER = "local";
  try { return await fn(); } finally {
    if (was === undefined) delete process.env.BROWSER_LAUNCHER; else process.env.BROWSER_LAUNCHER = was;
  }
}

/** Credits on, FINORCH's own key "set" (a bench-only stand-in: only whether it is set is ever read). */
async function metered<T>(fn: () => Promise<T>): Promise<T> {
  process.env.FINORCH_CREDITS = "on";
  process.env.FINORCH_PLATFORM_KEY = "bench-only-not-a-key";
  try { return await fn(); } finally {
    delete process.env.FINORCH_CREDITS;
    delete process.env.FINORCH_PLATFORM_KEY;
  }
}

/** The user's own Chrome, paired and seen just now (not a live browser's run-bound device). */
const chromeConnected = (w: World) => q(w, `insert into extension_sessions (id, user_id, device_label, ext_version, last_seen, status, token_hash)
  values (gen_random_uuid(), '${w.user.id}', 'Bench Chrome', '0.0.0', now(), 'active', md5(random()::text) || md5(random()::text))`);
const setWhere = (w: World, where: string) => q(w, `update users set settings = settings || '{"defaultWhere": "${where}"}'::jsonb where id = '${w.user.id}'`);
const defaultWhere = async (w: World) =>
  (await q<{ d: string | null }>(w, `select settings->>'defaultWhere' as d from users where id = '${w.user.id}'`))[0]!.d;
const runWhere = async (w: World, id: string) =>
  (await q<{ where: string | null; reserved: number }>(w, `select "where", credits_reserved as reserved from runs where id = '${id}'`))[0]!;
const grantOnly = (w: World, credits: number) => q(w,
  `insert into credit_ledger (id, user_id, kind, amount, idempotency_key, note) values (gen_random_uuid(), '${w.user.id}', 'grant', ${credits}, 'grant:${w.user.id}:${new Date().toISOString().slice(0, 7)}', 'bench grant')`);

const holdRows = (w: World) => q<{ message_id: string; taken: boolean }>(w, `select message_id, taken_at is not null as taken from start_holds where user_id = '${w.user.id}'`);

type WhereCard = { messageId: string; markdown: string; labels: string[]; where: { pick: string; off?: string[]; picked?: string; remembered?: true; closed?: true } };
/** The open chat's start card (the newest one), with its message id for a real press. */
async function startCard(w: World): Promise<WhereCard | undefined> {
  const msgs = await w.chatMessages(w.human.chatId!);
  for (let i = msgs.length - 1; i >= 0; i--) {
    const d = msgs[i]!.card.data as { markdown?: string; buttons?: { label: string }[]; where?: WhereCard["where"] };
    if (msgs[i]!.card.t === "text" && d.where) return { messageId: msgs[i]!.id, markdown: d.markdown ?? "", labels: (d.buttons ?? []).map((b) => b.label), where: d.where };
  }
  return undefined;
}
const texts = async (w: World) => JSON.stringify(await w.human.cards());

scenario("startcard:ask-then-my-chrome-run-proceeds", {}, (w) => liveOn(async () => {
  await chromeConnected(w);
  const r = await w.human.say(ORDER);
  assert.equal(await lastRun(w), undefined, "nothing starts before the choice");
  assert.equal(r.start, undefined);
  assert.equal(r.status, START_CARD_TERMS.status, "the status line says the choice waits");
  const card = (await startCard(w))!;
  assert.ok(card, "the card is posted");
  assert.equal(card.markdown, START_CARD_TERMS.question, "credits off: the question alone, no numbers");
  assert.deepEqual(card.labels, ["Use my Chrome", "Use the live browser"], "Chrome connected: my Chrome first");
  assert.equal(card.where.pick, "local");
  // D-startcard2: the held start is a row (not the web process's memory): a restart or a second process keeps it.
  assert.deepEqual(await holdRows(w), [{ message_id: card.messageId, taken: false }], "the start is held in start_holds, bound to the card");

  const p = await w.human.action({ type: "where_pick", where: "local" }, w.human.chatId, card.messageId);
  assert.equal(p.error, undefined);
  const run = (await lastRun(w))!;
  assert.ok(run, "the press starts the task");
  assert.equal((await runWhere(w, run.id)).where, "local", "runs.where is the choice");
  assert.equal((await startCard(w))!.where.picked, "local", "the card now says where it runs");
  assert.equal(await defaultWhere(w), null, "no tick: the setting is not written");
  assert.deepEqual(await holdRows(w), [{ message_id: card.messageId, taken: true }], "the press took the hold (once)");
  const again = await w.human.action({ type: "where_pick", where: "server" }, w.human.chatId, card.messageId);
  assert.ok(again.error, "a second press starts nothing");
  assert.equal((await w.allRuns()).length, 1);

  await approveSend(w);
  assert.equal((await lastRun(w))!.status, "done", "the run goes on to the end");
}));

scenario("startcard:no-chrome-live-browser-first-remember-writes-the-setting", {}, (w) => liveOn(async () => {
  await w.human.say(ORDER);
  const card = (await startCard(w))!;
  assert.equal(card.where.pick, "server", "Chrome not connected: the live browser is picked");
  assert.deepEqual(card.labels, ["Use the live browser", "Use my Chrome"]);
  assert.match(card.markdown, new RegExp(START_CARD_TERMS.noExtension.replace(/\./g, "\\.")), "and the card says why in one line");

  await w.human.action({ type: "where_pick", where: "server", remember: true }, w.human.chatId, card.messageId);
  const run = (await lastRun(w))!;
  assert.equal((await runWhere(w, run.id)).where, "server", "runs.where is the choice");
  assert.equal(await defaultWhere(w), "server", "Remember my choice writes the setting");
  assert.deepEqual([(await startCard(w))!.where.picked, (await startCard(w))!.where.remembered], ["server", true]);
  await approveSend(w);
  assert.equal((await lastRun(w))!.status, "done");

  // The next order: no card, one line, the run made in the live browser.
  await w.human.newChat();
  const r2 = await w.human.say(ORDER);
  assert.equal(await startCard(w), undefined, "a set default asks nothing");
  const run2 = (await lastRun(w))!;
  assert.notEqual(run2.id, run.id);
  assert.ok(r2.start, "the run starts at once");
  assert.equal((await runWhere(w, run2.id)).where, "server");
  assert.ok((await texts(w)).includes(START_CARD_TERMS.lineDefault("server")), "the line says where it runs and how to change it");
}));

scenario("startcard:credits-numbers-balance-and-the-hold-prices-the-chosen-place", {}, (w) => metered(() => liveOn(async () => {
  await chromeConnected(w);
  const holds = await withUser(appDb(), w.user.id, async (tx) => ({
    local: (await holdQuote(tx, { userId: w.user.id, where: "local" })).hold,
    server: (await holdQuote(tx, { userId: w.user.id, where: "server" })).hold,
  }));
  assert.ok(holds.server > holds.local, "the live browser costs more to hold");
  await w.human.say(ORDER);
  const card = (await startCard(w))!;
  assert.match(card.labels[0]!, /^Use my Chrome ~[\d,–-]+ credits$/, "each choice says what it costs");
  assert.match(card.labels[1]!, /^Use the live browser ~[\d,–-]+ credits$/);
  assert.match(card.markdown, /You have 500 credits\./, "and the balance");

  await w.human.action({ type: "where_pick", where: "server" }, w.human.chatId, card.messageId);
  const run = (await lastRun(w))!;
  const row = await runWhere(w, run.id);
  assert.equal(row.where, "server");
  assert.equal(row.reserved, holds.server, "the hold at start prices the live browser");
})));

scenario("startcard:too-few-credits-for-the-live-browser-offers-my-chrome-and-never-starts-without-its-hold", {}, (w) => metered(() => liveOn(async () => {
  await chromeConnected(w);
  await setWhere(w, "server");
  const holds = await withUser(appDb(), w.user.id, async (tx) => ({
    local: (await holdQuote(tx, { userId: w.user.id, where: "local" })).hold,
    server: (await holdQuote(tx, { userId: w.user.id, where: "server" })).hold,
  }));
  await grantOnly(w, holds.local); // enough for my Chrome, not for the live browser
  await w.human.say(ORDER);
  assert.equal(await lastRun(w), undefined, "the default place cannot get its hold: nothing starts");
  const card = (await startCard(w))!;
  assert.ok(card, "the cheaper place is offered");
  assert.equal(card.where.pick, "local");
  assert.deepEqual(card.where.off, ["server"]);
  assert.match(card.markdown, /You do not have enough credits for the live browser\./);

  const refused = await w.human.action({ type: "where_pick", where: "server" }, w.human.chatId, card.messageId);
  assert.ok(refused.error, "the place without its hold cannot be pressed");
  assert.equal(await lastRun(w), undefined);
  const typed = await w.human.say("live browser"); // D-startcard3: nor typed
  assert.equal(typed.error, START_CARD_TERMS.lowBalance("server"), "the typed choice is refused with the card's own reason");
  assert.equal(await lastRun(w), undefined);
  assert.ok(!(await texts(w)).includes("\"live browser\""), "a refused typed choice writes nothing (the box gets its words back)");
  await w.human.action({ type: "where_pick", where: "local" }, w.human.chatId, card.messageId);
  const run = (await lastRun(w))!;
  assert.deepEqual(await runWhere(w, run.id), { where: "local", reserved: holds.local });
  assert.equal(await defaultWhere(w), "server", "no tick: the setting stays");
})));

scenario("startcard:live-browser-not-set-up-runs-in-my-chrome-with-one-line", {}, async (w) => {
  await setWhere(w, "server");
  const r = await w.human.say(ORDER);
  assert.equal(await startCard(w), undefined, "only my Chrome: no card");
  const run = (await lastRun(w))!;
  assert.ok(r.start);
  assert.equal((await runWhere(w, run.id)).where, "local");
  assert.ok((await texts(w)).includes(START_CARD_TERMS.lineNoLive), "one line says why");
});

scenario("startcard:a-saved-skill-run-from-its-page-asks-in-the-chat-then-replays-at-the-chosen-place", {}, async (w) => {
  await waOrder(w, ORDER, { save: true }); // the live browser not set up: learned in my Chrome, no card
  const skill = await savedSubagent(w);
  const learned = (await lastRun(w))!;
  await liveOn(async () => {
    await chromeConnected(w);
    const r = await w.human.action({ type: "start_run", subagentId: skill.id }); // the skill page's [Run]
    assert.equal(r.start, undefined, "nothing starts before the choice");
    assert.equal(r.status, START_CARD_TERMS.status, "the page is told the choice waits in the chat (it opens the chat)");
    assert.ok(r.chatId);
    assert.equal((await lastRun(w))!.id, learned.id);
    const card = (await startCard(w))!;
    await w.human.action({ type: "where_pick", where: "server" }, w.human.chatId, card.messageId);
    const run = (await lastRun(w))!;
    assert.notEqual(run.id, learned.id, "the press starts the replay");
    assert.equal(run.mode, "replay");
    assert.equal((await runWhere(w, run.id)).where, "server");
  });
});

scenario("startcard:a-new-chat-drops-the-held-start-and-the-old-card-says-closed", {}, (w) => liveOn(async () => {
  await chromeConnected(w);
  await w.human.say(ORDER);
  const card = (await startCard(w))!;
  const old = w.human.chatId!;
  assert.equal((await holdRows(w)).length, 1);
  await w.human.newChat();
  assert.deepEqual(await holdRows(w), [], "the new chat closed the old one: its held start is gone");
  const p = await w.human.action({ type: "where_pick", where: "local" }, old, card.messageId);
  assert.equal(p.error, START_CARD_TERMS.closed, "a press on the old card says the choice is closed");
  assert.equal(await lastRun(w), undefined, "and starts nothing");
}));

scenario("startcard:a-start-refused-at-the-press-keeps-the-hold-for-another-press", {}, (w) => metered(() => liveOn(async () => {
  await chromeConnected(w);
  await w.human.say(ORDER); // this month's grant (500) covers both places
  const card = (await startCard(w))!;
  // The balance is spent before the press (another task's charge): the start is refused by the meter.
  await q(w, `insert into credit_ledger (id, user_id, kind, amount, idempotency_key, note) values (gen_random_uuid(), '${w.user.id}', 'expire', -500, 'bench-spent:${w.user.id}', 'bench spend')`);
  const refused = await w.human.action({ type: "where_pick", where: "local" }, w.human.chatId, card.messageId);
  assert.ok(refused.error, "the press is refused in plain words");
  assert.equal(await lastRun(w), undefined, "nothing starts without its hold");
  assert.deepEqual(await holdRows(w), [{ message_id: card.messageId, taken: false }], "the refused start rolled back: the hold stays");
  assert.equal((await startCard(w))!.where.picked, undefined, "the card stays open");

  await q(w, `insert into credit_ledger (id, user_id, kind, amount, idempotency_key, note) values (gen_random_uuid(), '${w.user.id}', 'refund', 500, 'bench-back:${w.user.id}', 'bench refund')`);
  const p = await w.human.action({ type: "where_pick", where: "local" }, w.human.chatId, card.messageId);
  assert.equal(p.error, undefined, "a second press starts it");
  assert.equal((await runWhere(w, (await lastRun(w))!.id)).where, "local");
})));

/** The card `id` as it is now (picked / closed). */
async function cardNow(w: World, id: string): Promise<WhereCard["where"] | undefined> {
  const m = (await w.chatMessages(w.human.chatId!)).find((x) => x.id === id);
  return (m?.card.data as { where?: WhereCard["where"] } | undefined)?.where;
}

scenario("startcard:a-typed-answer-picks-the-place-like-the-press", {}, (w) => liveOn(async () => {
  await chromeConnected(w);
  await w.human.say(ORDER);
  const card = (await startCard(w))!;
  const r = await w.human.say("Use Chrome");
  assert.equal(r.error, undefined);
  const run = (await lastRun(w))!;
  assert.ok(run, "the typed answer starts the task, as the press does");
  assert.equal((await runWhere(w, run.id)).where, "local");
  assert.equal((await cardNow(w, card.messageId))?.picked, "local", "the card says where it runs");
  assert.deepEqual(await holdRows(w), [{ message_id: card.messageId, taken: true }]);
  assert.ok((await texts(w)).includes("Use Chrome"), "the typed words stay as the user's message");
  await approveSend(w);
  assert.equal((await lastRun(w))!.status, "done");

  await w.human.newChat();
  await w.human.say(ORDER);
  const card2 = (await startCard(w))!;
  await w.human.say("LIVE");
  const run2 = (await lastRun(w))!;
  assert.notEqual(run2.id, run.id);
  assert.equal((await runWhere(w, run2.id)).where, "server", "any letter case");
  assert.equal((await cardNow(w, card2.messageId))?.picked, "server");
}));

scenario("startcard:a-typed-stop-drops-the-held-start-in-one-line", {}, (w) => liveOn(async () => {
  await chromeConnected(w);
  await w.human.say(ORDER);
  const card = (await startCard(w))!;
  const r = await w.human.say("Cancel");
  assert.equal(r.status, START_CARD_TERMS.dropped, "one line says the start is dropped");
  assert.ok((await texts(w)).includes(START_CARD_TERMS.dropped));
  assert.deepEqual(await holdRows(w), [], "the held start is gone");
  assert.equal((await cardNow(w, card.messageId))?.closed, true, "the card is closed");
  assert.equal(await lastRun(w), undefined, "nothing starts");
  const p = await w.human.action({ type: "where_pick", where: "local" }, w.human.chatId, card.messageId);
  assert.equal(p.error, START_CARD_TERMS.closed, "a later press says the choice is closed");
  assert.equal(await lastRun(w), undefined);
}));

scenario("startcard:other-words-while-the-card-waits-go-to-the-brain", {}, (w) => liveOn(async () => {
  await chromeConnected(w);
  await w.human.say(ORDER);
  const card = (await startCard(w))!;
  await w.human.say("what does the live browser cost?");
  assert.equal((await cardNow(w, card.messageId))?.picked, undefined, "a longer message is never read as the card's answer");
  assert.ok(!(await w.allRuns()).some((x) => x.where === "server"), "nothing started in the live browser");
}));
