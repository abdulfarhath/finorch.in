/** Credits plan: Settings > Credits (balance, plan, read-only history, the stop-above setting, no payments: D6). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CREDITS_PAGE_TERMS as T } from "@orchesh/shared";
import { zCreditStopForm } from "@/lib/settings";
import { CreditsView, type CreditsData } from "./CreditsView";

const data = (o: Partial<CreditsData> = {}): CreditsData => ({
  on: true, money: { total: 1234, held: 150 }, plan: { name: "Free", credits: 500 }, shown: 50,
  lines: [
    { id: "a", kind: "charge", amount: -24, createdAt: new Date("2026-12-16T10:00:00Z"), runId: "r1" },
    { id: "b", kind: "release", amount: 150, createdAt: new Date("2026-12-16T10:00:00Z"), runId: "r1" },
    { id: "c", kind: "grant", amount: 500, createdAt: new Date("2026-12-01T00:00:00Z"), runId: null },
  ],
  ...o,
});
const view = (d: CreditsData) => renderToStaticMarkup(createElement(CreditsView, { data: d, buy: createElement("i", null, "BUY"), stop: createElement("i", null, "STOP") }));

test("the balance, what running tasks hold, the plan, then the buy and stop slots", () => {
  const html = view(data());
  assert.match(html, /<span class="value">1,234<\/span>/);
  assert.ok(html.includes(T.heldLine("150")));
  assert.ok(html.includes(T.planLine("Free", "500")));
  assert.ok(html.indexOf("BUY") < html.indexOf("STOP") && html.indexOf("STOP") < html.indexOf(T.historyHeading));
  assert.ok(!html.includes(T.offNote), "credits on: no off note");
});

test("the history is read-only: plain words per line, signed amounts, the task linked; no button or form", () => {
  const html = view(data());
  for (const k of ["charge", "release", "grant"] as const) assert.ok(html.includes(T.kinds[k]));
  assert.ok(html.includes("−24") && html.includes("+150") && html.includes("+500"));
  assert.equal((html.match(/href="\/runs\/r1"/g) ?? []).length, 2);
  assert.doesNotMatch(html.slice(html.indexOf(T.historyHeading)), /<button|<form|<input/);
});

test("credits off: the off note; nothing held, no held line; an empty history says so", () => {
  const html = view(data({ on: false, money: { total: 0, held: 0 }, lines: [] }));
  assert.ok(html.includes(T.offNote));
  assert.ok(!html.includes(T.heldLine("0")));
  assert.ok(html.includes(T.historyEmpty));
});

test("stop above: whole numbers 10 to 100,000 only (the server action checks the same schema)", () => {
  assert.equal(zCreditStopForm.safeParse({ creditStopAbove: "300" }).data?.creditStopAbove, 300);
  for (const bad of ["9", "100001", "12.5", "x", ""]) assert.equal(zCreditStopForm.safeParse({ creditStopAbove: bad }).success, false, bad);
  const actions = readFileSync(new URL("./actions.ts", import.meta.url), "utf8");
  assert.match(actions, /^"use server";/);
  assert.match(actions, /zCreditStopForm\.safeParse\(input\)/);
  assert.match(actions, /auditAs\(/);
});

test("D6: no payment code: the buy button only says payments are not set up yet", () => {
  const controls = readFileSync(new URL("./CreditControls.tsx", import.meta.url), "utf8");
  assert.match(controls, /T\.buyNote/);
  assert.doesNotMatch(controls + readFileSync(new URL("./actions.ts", import.meta.url), "utf8"), /razorpay|stripe|checkout|fetch\(|payment_?intent/i);
  assert.match(T.buyNote, /Payments are not set up yet/);
});
