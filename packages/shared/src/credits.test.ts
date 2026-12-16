/** Credits (credits plan, D-credits1..6): the pure math. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aiCredits, ASK_AT, balanceOf, browserCredits, canStart, creditsMode, creditsOfUsd, DEFAULT_STOP_ABOVE, endCause, estimateFrom, extendBy, fallbackRates,
  LEDGER_KEY, monthKey, monthlyRows, needsAsk, pots, priceAt, requestUsd, reserveFor, runUse, settle, stopAboveOf, taskClass, tokenRates,
  type LedgerRow, type PriceRow,
} from "./credits.ts";

const FROM = new Date("2026-12-01T00:00:00Z");
const NOW = new Date("2026-12-16T10:00:00Z");
/** The seeded price book of 0044. */
const BOOK: PriceRow[] = [
  ...[["claude-opus-5-5", 4, 5, "0.20", 20], ["claude-sonnet-5-5", 2, 2.5, "0.10", 10], ["claude-haiku-5-5", "0.10", "0.125", "0.01", "0.50"]].flatMap(([m, i, w, r, o]) => [
    { resource: m as string, unit: "mtok_input" as const, usdPerUnit: i!, validFrom: FROM },
    { resource: m as string, unit: "mtok_cache_write" as const, usdPerUnit: w!, validFrom: FROM },
    { resource: m as string, unit: "mtok_cache_read" as const, usdPerUnit: r!, validFrom: FROM },
    { resource: m as string, unit: "mtok_output" as const, usdPerUnit: o!, validFrom: FROM },
  ]),
  { resource: "browser", unit: "start", usdPerUnit: "0.005", validFrom: FROM },
  { resource: "browser", unit: "minute", usdPerUnit: "0.001", validFrom: FROM },
  { resource: "stream", unit: "gb", usdPerUnit: "0", validFrom: FROM },
];
const opus = (inputT: number, outputT: number, cacheReadT = 0, cacheWriteT = 0, createdAt = NOW) => ({ model: "claude-opus-5-5", inputT, outputT, cacheReadT, cacheWriteT, createdAt });

test("1 credit = US$0.001, rounded up; tiny float noise is not a credit; 0 and less = 0", () => {
  assert.equal(creditsOfUsd(0.001), 1);
  assert.equal(creditsOfUsd(0.0010001), 2);
  assert.equal(creditsOfUsd(0.1 + 0.2), 300, "0.30000000000000004 is 300, not 301");
  assert.equal(creditsOfUsd(0), 0);
  assert.equal(creditsOfUsd(-1), 0);
});

test("price book: the row in force at the time (a price change is a new row); strings from numeric are read", () => {
  const later = new Date("2027-02-01T00:00:00Z");
  const book = [...BOOK, { resource: "claude-opus-5-5", unit: "mtok_output" as const, usdPerUnit: "25", validFrom: later }];
  assert.equal(priceAt(book, "claude-opus-5-5", "mtok_output", NOW), 20);
  assert.equal(priceAt(book, "claude-opus-5-5", "mtok_output", new Date("2027-03-01T00:00:00Z")), 25);
  assert.equal(priceAt(book, "claude-opus-5-5", "mtok_output", new Date("2026-11-01T00:00:00Z")), undefined, "before any row: no price");
  assert.deepEqual(tokenRates(BOOK, "claude-haiku-5-5", NOW), { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 });
});

test("AI credits from ai_usage rows at list price: Opus in 4 / write 5 / read 0.20 / out 20 per 1M", () => {
  // 10,000 in ($0.04) + 2,000 out ($0.04) + 50,000 cache read ($0.01) + 4,000 cache write ($0.02) = $0.11 = 110 credits
  assert.ok(Math.abs(requestUsd(opus(10_000, 2_000, 50_000, 4_000), BOOK) - 0.11) < 1e-12);
  assert.equal(aiCredits([opus(10_000, 2_000, 50_000, 4_000)], BOOK), 110);
  // rounded once over the set: two requests of $0.0004 each = 1 credit, not 2
  assert.equal(aiCredits([opus(100, 0), opus(100, 0)], BOOK), 1);
  assert.equal(aiCredits([{ model: "claude-sonnet-5-5", inputT: 100_000, outputT: 0, cacheReadT: 0, cacheWriteT: 0, createdAt: NOW }], BOOK), 200);
  assert.equal(aiCredits([], BOOK), 0);
});

test("a prompt over 100K tokens is 5x (the whole request); exactly 100K is not", () => {
  const at100k = requestUsd(opus(100_000, 1_000), BOOK);
  const over = requestUsd(opus(100_001, 1_000), BOOK);
  assert.ok(Math.abs(at100k - (0.4 + 0.02)) < 1e-12);
  assert.ok(Math.abs(over - 5 * (100_001 * 4 + 1_000 * 20) / 1e6) < 1e-12);
  assert.ok(requestUsd(opus(40_000, 0, 70_000), BOOK) > requestUsd(opus(40_000, 0, 50_000), BOOK) * 2, "cache reads count toward the prompt size");
});

test("an unknown model is priced as the dearest known model (never under-charge); a book with no model = 0", () => {
  assert.deepEqual(fallbackRates(BOOK, NOW), tokenRates(BOOK, "claude-opus-5-5", NOW));
  assert.equal(aiCredits([{ ...opus(10_000, 2_000), model: "some-new-model" }], BOOK), aiCredits([opus(10_000, 2_000)], BOOK));
  assert.equal(aiCredits([opus(10_000, 2_000)], BOOK.filter((r) => !r.unit.startsWith("mtok_"))), 0);
});

test("live browser: 5 credits to start + 1 per started minute; the user's own Chrome is 0", () => {
  assert.equal(browserCredits({ live: false, ms: 3_600_000 }, BOOK, NOW), 0);
  assert.equal(browserCredits({ live: true, ms: 0 }, BOOK, NOW), 5);
  assert.equal(browserCredits({ live: true, ms: 60_000 }, BOOK, NOW), 6);
  assert.equal(browserCredits({ live: true, ms: 60_001 }, BOOK, NOW), 7, "a started minute counts");
  assert.equal(browserCredits({ live: true, ms: 25 * 60_000, streamBytes: 5e9 }, BOOK, NOW), 30, "stream data is 0 per GB in the book");
  assert.equal(browserCredits({ live: true, ms: 4 * 60_000 }, [], NOW), 9, "no browser rows: the plan's own numbers");
});

test("D1: BYOK pays 0 AI credits; no platform key = everyone is BYOK; platform key + no own key = AI credits", () => {
  assert.equal(creditsMode({ platformKeyOn: false, ownKey: false }), "byok");
  assert.equal(creditsMode({ platformKeyOn: false, ownKey: true }), "byok");
  assert.equal(creditsMode({ platformKeyOn: true, ownKey: true }), "byok");
  assert.equal(creditsMode({ platformKeyOn: true, ownKey: false }), "platform");
  const usage = [opus(10_000, 2_000, 50_000, 4_000)];
  assert.deepEqual(runUse({ mode: "byok", usage, browser: { live: true, ms: 120_000 }, book: BOOK, at: NOW }), { ai: 0, browser: 7, total: 7 });
  assert.deepEqual(runUse({ mode: "platform", usage, browser: { live: false, ms: 0 }, book: BOOK, at: NOW }), { ai: 110, browser: 0, total: 110 });
});

test("reserve 1.5x the estimate, never above the user's stop-above setting; start only when the balance covers the hold", () => {
  assert.equal(reserveFor(100), 150);
  assert.equal(reserveFor(101), 152, "rounded up");
  assert.equal(reserveFor(250), DEFAULT_STOP_ABOVE, "1.5 x 250 = 375 > 300: the hold is the stop-above line");
  assert.equal(reserveFor(250, 1000), 375);
  assert.equal(reserveFor(0), 0);
  assert.equal(reserveFor(-5), 0);
  assert.equal(canStart(150, 150), true);
  assert.equal(canStart(149, 150), false);
  assert.equal(canStart(-20, 0), true, "a run that holds nothing (BYOK in the user's Chrome) always starts");
  assert.equal(stopAboveOf(undefined), 300);
  assert.equal(stopAboveOf(500), 500);
  assert.equal(stopAboveOf(5), 300, "below the minimum: the default");
  assert.equal(stopAboveOf(12.5), 300);
  assert.equal(stopAboveOf("400"), 300);
});

test("ask at 90% of the hold; a go-on adds half the hold (at least 20)", () => {
  assert.equal(ASK_AT, 0.9);
  assert.equal(needsAsk(134, 150), false);
  assert.equal(needsAsk(135, 150), true);
  assert.equal(needsAsk(0, 0), false, "nothing used, nothing held: no ask");
  assert.equal(needsAsk(1, 0), true, "anything used with no hold asks");
  assert.equal(extendBy(150), 75);
  assert.equal(extendBy(10), 20);
  assert.equal(extendBy(0), 20);
});

test("D5 cause: never started / our fault = ours; stop = user's; failed learning = new task; failed replay = up to step N", () => {
  assert.equal(endCause({ status: "failed", runMode: "replay", started: false }), "our_fault");
  assert.equal(endCause({ status: "done", runMode: "replay", started: true, ourFault: true }), "our_fault");
  assert.equal(endCause({ status: "done", runMode: "training", started: true }), "done");
  assert.equal(endCause({ status: "stopped", runMode: "training", started: true }), "user_stopped");
  assert.equal(endCause({ status: "failed", runMode: "training", started: true }), "agent_failed_new");
  assert.equal(endCause({ status: "failed", runMode: "replay", started: true }), "replay_failed");
});

test("D5 settle: charge used (never above the hold), release the hold, refund by cause", () => {
  assert.deepEqual(settle({ reserved: 150, ai: 90, browser: 10, cause: "done" }), { release: 150, charge: 100, refund: 0, net: 100, cause: "done" });
  assert.deepEqual(settle({ reserved: 150, ai: 90, browser: 10, cause: "user_stopped" }), { release: 150, charge: 100, refund: 0, net: 100, cause: "user_stopped" });
  assert.deepEqual(settle({ reserved: 150, ai: 90, browser: 10, cause: "our_fault" }), { release: 150, charge: 100, refund: 100, net: 0, cause: "our_fault" });
  // failed new task: browser refunded in full, AI half (45 of 90): the user pays 45
  assert.deepEqual(settle({ reserved: 150, ai: 91, browser: 10, cause: "agent_failed_new" }), { release: 150, charge: 101, refund: 55, net: 46, cause: "agent_failed_new" });
  assert.deepEqual(settle({ reserved: 150, ai: 60, browser: 0, cause: "replay_failed" }), { release: 150, charge: 60, refund: 0, net: 60, cause: "replay_failed" });
  // an overshoot past the hold is FINORCH's: the charge stops at the hold
  assert.deepEqual(settle({ reserved: 150, ai: 160, browser: 5, cause: "done" }), { release: 150, charge: 150, refund: 0, net: 150, cause: "done" });
  assert.deepEqual(settle({ reserved: 0, ai: 0, browser: 0, cause: "done" }), { release: 0, charge: 0, refund: 0, net: 0, cause: "done" });
});

const row = (kind: LedgerRow["kind"], amount: number, at: string, extra: Partial<LedgerRow> = {}): LedgerRow => ({ kind, amount, createdAt: new Date(at), ...extra });

test("balance: the sum of the ledger; holds are already off it and are shown apart", () => {
  const rows = [
    row("grant", 500, "2026-12-01"),
    row("reserve", -150, "2026-12-02", { runId: "a" }),
    row("release", 150, "2026-12-02", { runId: "a" }), row("charge", -100, "2026-12-02", { runId: "a" }),
    row("reserve", -60, "2026-12-03", { runId: "b" }), row("reserve", -30, "2026-12-03", { runId: "b" }),
  ];
  assert.deepEqual(balanceOf(rows), { total: 310, held: 90 });
  assert.deepEqual(balanceOf([]), { total: 0, held: 0 });
});

test("pots: a charge takes plan credits first, then the top-up that ends first; a refund goes back to the plan pot", () => {
  const rows = [
    row("grant", 100, "2026-10-01"),
    row("topup", 1000, "2026-10-05", { idempotencyKey: "t-late", expiresAt: new Date("2027-10-05") }),
    row("topup", 1000, "2026-09-05", { idempotencyKey: "t-early", expiresAt: new Date("2027-09-05") }),
    row("charge", -300, "2026-10-10"),
    row("refund", 50, "2026-10-11"),
  ];
  const p = pots(rows);
  assert.equal(p.plan, 50);
  assert.deepEqual(p.lots.map((l) => [l.key, l.remaining]), [["t-early", 800], ["t-late", 1000]]);
  assert.equal(pots([row("grant", 10, "2026-10-01"), row("charge", -30, "2026-10-02")]).plan, -20, "more than both pots: the plan pot goes below 0");
  assert.equal(pots([row("topup", 1000, "2026-01-01", { idempotencyKey: "t1" }), row("expire", -400, "2027-01-02", { note: "topup:t1" })]).lots[0]!.remaining, 600);
});

test("D3 monthly grant: once a month (idempotent by key), rollover capped at 2 months, expired top-ups go", () => {
  const user = "u1";
  // first month: just the grant
  assert.deepEqual(monthlyRows({ userId: user, monthly: 500, rows: [], now: NOW }), [
    { kind: "grant", amount: 500, idempotencyKey: LEDGER_KEY.grant(user, "2026-12"), note: "plan credits 2026-12" },
  ]);
  // the same month again: nothing
  const granted = [row("grant", 500, "2026-12-01", { idempotencyKey: LEDGER_KEY.grant(user, "2026-12") })];
  assert.deepEqual(monthlyRows({ userId: user, monthly: 500, rows: granted, now: NOW }), []);
  // three months unused: 1,500 plan credits; at the 4th month's grant 1,000 (2 months) carry over, 500 expire
  const three = ["2026-09", "2026-10", "2026-11"].map((m) => row("grant", 500, `${m}-01`, { idempotencyKey: LEDGER_KEY.grant(user, m) }));
  const out = monthlyRows({ userId: user, monthly: 500, rows: three, now: NOW });
  assert.deepEqual(out.map((r) => [r.kind, r.amount]), [["expire", -500], ["grant", 500]]);
  assert.equal(out[0]!.idempotencyKey, LEDGER_KEY.expirePlan(user, "2026-12"));
  // a top-up past its 12 months: what is left of it expires; a live one stays
  const lots = [
    row("topup", 1000, "2025-11-01", { idempotencyKey: "pack-old", expiresAt: new Date("2026-11-01") }),
    row("topup", 1000, "2026-06-01", { idempotencyKey: "pack-new", expiresAt: new Date("2027-06-01") }),
    row("charge", -200, "2026-11-20"),
  ];
  const out2 = monthlyRows({ userId: user, monthly: 500, rows: lots, now: NOW });
  assert.deepEqual(out2.map((r) => [r.kind, r.amount, r.note]), [["expire", -800, "topup:pack-old"], ["grant", 500, "plan credits 2026-12"]]);
  assert.equal(monthKey(new Date("2026-12-31T23:59:59Z")), "2026-12");
  assert.equal(monthKey(new Date("2027-01-01T00:00:00Z")), "2027-01");
});

test("ledger keys are unique per run and per user + month", () => {
  assert.notEqual(LEDGER_KEY.reserve("r", 1), LEDGER_KEY.reserve("r", 2));
  assert.notEqual(LEDGER_KEY.grant("a", "2026-12"), LEDGER_KEY.grant("b", "2026-12"));
  for (const k of [LEDGER_KEY.release("r"), LEDGER_KEY.charge("r"), LEDGER_KEY.refund("r"), LEDGER_KEY.expirePlan("u", "2026-12")]) assert.ok(k.length <= 120);
});

test("estimate (1): a saved skill's own past runs; fewer than 3 = a wider range; never below the mean", () => {
  const e = estimateFrom({ history: [20, 30, 40], steps: 5, where: "local", aiBilled: true });
  assert.deepEqual(e, { low: 20, likely: 30, high: 40, basis: "history", cls: "form" });
  const one = estimateFrom({ history: [20], steps: 2, where: "local", aiBilled: true });
  assert.deepEqual([one.low, one.likely, one.high], [20, 20, 30], "one run: high = 1.5 x");
  assert.equal(estimateFrom({ history: [10, 11], where: "local", aiBilled: true }).likely, 11, "10.5 rounds up");
});

test("estimate (2): a new task's plan steps x the site class; a government portal host is a portal task", () => {
  assert.deepEqual(estimateFrom({ steps: 3, where: "local", aiBilled: true }), { low: 36, likely: 60, high: 90, basis: "plan", cls: "short" });
  assert.equal(estimateFrom({ steps: 8, where: "local", aiBilled: true }).likely, 100);
  assert.equal(estimateFrom({ steps: 25, where: "local", aiBilled: true }).likely, 250);
  assert.equal(estimateFrom({ steps: 3, portalHost: true, where: "local", aiBilled: true }).cls, "portal");
});

test("estimate (3): no plan = the form class with the full short..portal range", () => {
  assert.deepEqual(estimateFrom({ where: "local", aiBilled: true }), { low: 60, likely: 100, high: 250, basis: "class", cls: "form" });
});

test("estimate: the live browser adds start 5 + the class minutes (short 4, form 9, portal 25); BYOK has no AI part", () => {
  const live = estimateFrom({ steps: 8, where: "server", aiBilled: true, book: BOOK, at: NOW });
  assert.deepEqual([live.low, live.likely, live.high], [60 + 14, 100 + 14, 150 + 14]);
  assert.deepEqual(estimateFrom({ where: "server", aiBilled: false, book: BOOK, at: NOW }), { low: 9, likely: 14, high: 30, basis: "class", cls: "form" });
  assert.deepEqual(estimateFrom({ history: [50, 60, 70], where: "local", aiBilled: false }), { low: 0, likely: 0, high: 0, basis: "history", cls: "form" }, "BYOK in the user's Chrome costs no credits");
  assert.equal(taskClass(0), "form");
  assert.equal(taskClass(3), "short");
  assert.equal(taskClass(10), "form");
  assert.equal(taskClass(11), "portal");
});
