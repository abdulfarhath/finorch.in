/** D-startcard1: the chat-start card's decision (pure): inputs -> card / line / choices. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { choiceLabel, cardNote, decideStart, lineText, orderNeedsDsc, placeWithoutAsking, quoteText, typedPlace, type PlaceQuote, type StartFacts } from "./start-card.ts";
import { START_CARD_TERMS } from "./terms.ts";

const q = (likely: number, hold: number, o: Partial<PlaceQuote> = {}): PlaceQuote => ({ low: likely, likely, high: likely, basis: "plan", hold, ...o });
/** Credits on: the user's Chrome ~100 (hold 150), the live browser ~114 (hold 171). */
const credits = (balance: number) => ({ balance, local: q(100, 150, { low: 60, high: 150 }), server: q(114, 171, { low: 74, high: 164 }) });
const base: StartFacts = { defaultWhere: "ask", chosen: false, extension: true, live: true, dsc: false, credits: null };
const f = (o: Partial<StartFacts>): StartFacts => ({ ...base, ...o });

test("ask (none saved), live set up, Chrome connected: the card with both places, my Chrome picked first", () => {
  const d = decideStart(f({}));
  assert.equal(d.kind, "card");
  if (d.kind !== "card") return;
  assert.deepEqual(d.choices.map((c) => [c.where, c.fits]), [["local", true], ["server", true]]);
  assert.equal(d.pick, "local");
  assert.equal(d.why, null);
  assert.equal(d.balance, undefined, "credits off: no balance");
  assert.deepEqual(d.choices.map(choiceLabel), ["Use my Chrome", "Use the live browser"], "credits off: the same choice without numbers");
  assert.equal(cardNote(d), "");
});

test("ask saved explicitly behaves the same as none saved", () => {
  assert.deepEqual(decideStart(f({ chosen: true })), decideStart(f({})));
});

test("credits on: each choice carries its quote, and the card shows the balance", () => {
  const d = decideStart(f({ credits: credits(500) }));
  assert.equal(d.kind, "card");
  if (d.kind !== "card") return;
  assert.deepEqual(d.choices.map(choiceLabel), ["Use my Chrome ~60-150 credits", "Use the live browser ~74-164 credits"]);
  assert.equal(d.balance, 500);
  assert.equal(cardNote(d), "You have 500 credits.");
});

test("a default in Settings: no card, one line that says where and how to change it", () => {
  assert.deepEqual(decideStart(f({ defaultWhere: "local", chosen: true })), { kind: "go", where: "local", line: "default" });
  assert.deepEqual(decideStart(f({ defaultWhere: "server", chosen: true })), { kind: "go", where: "server", line: "default" });
  assert.equal(lineText("default", "local"), "This runs in your Chrome. To change it, go to Settings > Tasks.");
  assert.equal(lineText("default", "server"), "This runs in the live browser. To change it, go to Settings > Tasks.");
  // The default holds even with Chrome not connected (the user chose it; the start says what to do).
  assert.deepEqual(decideStart(f({ defaultWhere: "local", chosen: true, extension: false })), { kind: "go", where: "local", line: "default" });
});

test("Chrome not connected: the live browser is picked first and the card says why", () => {
  const d = decideStart(f({ extension: false }));
  assert.equal(d.kind, "card");
  if (d.kind !== "card") return;
  assert.equal(d.pick, "server");
  assert.equal(d.why, "no_extension");
  assert.equal(cardNote(d), START_CARD_TERMS.noExtension);
});

test("live browser not set up: only my Chrome, no card; a line only for a user who chose something", () => {
  assert.deepEqual(decideStart(f({ live: false })), { kind: "go", where: "local", line: null }, "the old world: nothing new said");
  assert.deepEqual(decideStart(f({ live: false, chosen: true })), { kind: "go", where: "local", line: "no_live" });
  assert.deepEqual(decideStart(f({ live: false, defaultWhere: "server", chosen: true })), { kind: "go", where: "local", line: "no_live" });
  assert.deepEqual(decideStart(f({ live: false, defaultWhere: "local", chosen: true })), { kind: "go", where: "local", line: "default" });
  assert.deepEqual(decideStart(f({ live: false, extension: false, credits: credits(0) })).kind, "go", "never a card without the live browser");
  assert.equal(lineText("no_live", "local"), "The live browser is not set up here, so this runs in your Chrome.");
});

test("a DSC task: only my Chrome, whatever the setting", () => {
  for (const defaultWhere of ["ask", "local", "server"] as const) {
    for (const extension of [true, false]) {
      assert.deepEqual(decideStart(f({ dsc: true, defaultWhere, extension })), { kind: "go", where: "local", line: "dsc" }, `${defaultWhere} ext=${extension}`);
    }
  }
  assert.equal(lineText("dsc", "local"), "This task needs your DSC token, so it runs in your Chrome.");
});

test("balance too low for the live browser: it is off and my Chrome is picked", () => {
  // 160 covers my Chrome's hold (150), not the live browser's (171).
  const d = decideStart(f({ extension: false, credits: credits(160) }));
  assert.equal(d.kind, "card");
  if (d.kind !== "card") return;
  assert.deepEqual(d.choices.map((c) => [c.where, c.fits]), [["local", true], ["server", false]]);
  assert.equal(d.pick, "local", "never pick a place whose hold the balance does not cover");
  assert.equal(d.why, "low_balance");
  assert.equal(cardNote(d), "You do not have enough credits for the live browser. You have 160 credits.");
});

test("default live browser with too few credits for it: the cheaper place is offered on the card", () => {
  const d = decideStart(f({ defaultWhere: "server", chosen: true, credits: credits(160) }));
  assert.equal(d.kind, "card");
  if (d.kind !== "card") return;
  assert.equal(d.pick, "local");
  assert.equal(d.why, "low_balance");
  assert.equal(d.choices.find((c) => c.where === "server")!.fits, false);
  // Chrome connected, the live browser off for credits: my Chrome is picked anyway, and the card still says why the other is off.
  const e = decideStart(f({ credits: credits(160) }));
  assert.equal(e.kind === "card" && e.why, "low_balance");
});

test("neither place fits: no card, my Chrome, so the meter's own NO_CREDITS words are what the user reads", () => {
  assert.deepEqual(decideStart(f({ credits: credits(20) })), { kind: "go", where: "local", line: null });
  assert.deepEqual(decideStart(f({ defaultWhere: "server", chosen: true, credits: credits(20) })), { kind: "go", where: "server", line: "default" });
});

test("a free place (own AI key, my Chrome: hold 0) always fits", () => {
  const d = decideStart(f({ credits: { balance: 0, local: q(0, 0), server: q(14, 21, { low: 9, high: 30 }) } }));
  assert.equal(d.kind, "card");
  if (d.kind !== "card") return;
  assert.deepEqual(d.choices.map((c) => c.fits), [true, false]);
  assert.equal(choiceLabel(d.choices[0]!), "Use my Chrome no credits");
});

test("quotes: one number when past runs agree, a range when unsure, never under the likely cost", () => {
  assert.equal(quoteText({ low: 90, likely: 100, high: 110, basis: "history" }), "~100 credits");
  assert.equal(quoteText({ low: 60, likely: 100, high: 250, basis: "class" }), "~60-250 credits");
  assert.equal(quoteText({ low: 60, likely: 100, high: 150, basis: "history" }), "~60-150 credits", "past runs that differ a lot: a range");
  assert.equal(quoteText({ low: 100, likely: 100, high: 100, basis: "plan" }), "~100 credits");
  assert.equal(quoteText({ low: 1200, likely: 2000, high: 3500, basis: "class" }), "~1,200-3,500 credits");
});

test("every button label fits the text card's 40-character limit", () => {
  const big = q(12345, 18518, { low: 10000, high: 99999 });
  for (const where of ["local", "server"] as const) assert.ok(choiceLabel({ where, fits: true, quote: big }).length <= 40);
});

test("order words that name the DSC token", () => {
  assert.equal(orderNeedsDsc("file the GST return with DSC"), true);
  assert.equal(orderNeedsDsc("sign it with my digital signature"), true);
  assert.equal(orderNeedsDsc("message chinnu saying hi on whatsapp"), false);
  assert.equal(orderNeedsDsc("discuss the plan"), false);
});

// D-startcard3: a short typed answer while the card waits
test("typed answer: a short reply that plainly picks a place, in any letter case, acts like the press", () => {
  for (const t of ["my chrome", "My Chrome", "use chrome", "USE MY CHROME", "Use my Chrome.", "chrome", "in my chrome please", "use my browser"]) {
    assert.equal(typedPlace(t), "local", t);
  }
  for (const t of ["live browser", "Live", "LIVE", "cloud", "use the live browser", "Use the live browser!", "the cloud", "use cloud", "run in the live browser"]) {
    assert.equal(typedPlace(t), "server", t);
  }
});

test("typed answer: the card's own button labels count, costs included", () => {
  const buttons = [{ label: "Use my Chrome ~100 credits", where: "local" as const }, { label: "Use the live browser ~74-164 credits", where: "server" as const }];
  assert.equal(typedPlace("use my chrome ~100 credits", buttons), "local");
  assert.equal(typedPlace("Use the live browser ~74-164 credits", buttons), "server");
  assert.equal(typedPlace(START_CARD_TERMS.myChrome()), "local");
  assert.equal(typedPlace(START_CARD_TERMS.live()), "server");
});

test("typed answer: stop and cancel drop the held start; anything else goes to the brain", () => {
  for (const t of ["stop", "Cancel", "STOP.", "cancel it", "never mind"]) assert.equal(typedPlace(t), "stop", t);
  for (const t of ["", "  ", "message chinnu saying hi on whatsapp", "use my chrome and send it to amma too", "why chrome?", "is the live browser safe",
    "don't use chrome", "chrome or live?", "stop the other task", "x".repeat(80)]) {
    assert.equal(typedPlace(t), null, t);
  }
});

// D-startcard4: no one to answer the card (an API run, a list's first row)
test("no card possible: the saved place (the live browser only when set up and it fits); ask or none = my Chrome", () => {
  assert.equal(placeWithoutAsking(f({})), "local", "none saved");
  assert.equal(placeWithoutAsking(f({ chosen: true })), "local", "ask saved");
  assert.equal(placeWithoutAsking(f({ extension: false })), "local", "ask, Chrome not connected: still my Chrome (no card)");
  assert.equal(placeWithoutAsking(f({ defaultWhere: "local" })), "local");
  assert.equal(placeWithoutAsking(f({ defaultWhere: "server" })), "server");
  assert.equal(placeWithoutAsking(f({ defaultWhere: "server", live: false })), "local", "the live browser not set up");
  assert.equal(placeWithoutAsking(f({ defaultWhere: "server", dsc: true })), "local", "a DSC task");
  assert.equal(placeWithoutAsking(f({ defaultWhere: "server", credits: credits(160) })), "local", "the live browser's hold does not fit, my Chrome's does");
  assert.equal(placeWithoutAsking(f({ defaultWhere: "server", credits: credits(500) })), "server");
  assert.equal(placeWithoutAsking(f({ defaultWhere: "server", credits: credits(10) })), "server", "neither fits: the meter refuses at the saved place");
});
