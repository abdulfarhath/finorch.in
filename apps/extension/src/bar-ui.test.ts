// Panel features 5 and 6: the checklist and the "Your turn" card as the side panel draws them (jsdom).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { planProgress } from "@orchesh/shared";
import { barView, onPlanFrame, onTabCheck } from "./progress.ts";

const { JSDOM } = createRequire(new URL("../../web/package.json", import.meta.url))("jsdom") as { JSDOM: new (html: string, o?: object) => { window: object } };
const dom = new JSDOM("<!doctype html><body></body>");
Object.defineProperty(globalThis, "document", { value: (dom.window as { document: Document }).document, configurable: true, writable: true });
const { renderBar, turnView } = await import("./bar-ui.ts");

const RUN = "00000000-0000-4000-8000-000000000056";
const PLAN = ["Open the portal", "Fill the form", "Type the captcha", "Press Next"];

function els() {
  document.body.innerHTML = `<section id="bar" hidden><span id="c"></span><span id="u"></span><div id="m" role="progressbar"><span id="f"></span></div><p id="w"></p><ul id="l"></ul></section>`;
  const $ = (id: string) => document.getElementById(id)!;
  return { bar: $("bar"), count: $("c"), updated: $("u"), meter: $("m"), fill: $("f"), waiting: $("w"), list: $("l") as HTMLUListElement };
}

test("the checklist draws its count, Updated line, bar, Waiting for you and one marked row per step", () => {
  const e = els();
  const b = onPlanFrame(onTabCheck(undefined, RUN, 1), RUN, planProgress(PLAN, 2, { kind: "you" })!);
  renderBar(e, barView(b, { runId: RUN, phase: "running" }, { hold: true, time: () => "3:04 PM" }));
  assert.equal(e.bar.hidden, false);
  assert.equal(e.count.textContent, "2 of 4 steps");
  assert.equal(e.updated.textContent, "Updated 3:04 PM");
  assert.equal(e.waiting.textContent, "Waiting for you");
  assert.equal(e.waiting.hidden, false);
  assert.equal(e.meter.getAttribute("aria-valuenow"), "2");
  assert.equal(e.meter.getAttribute("aria-valuemax"), "4");
  assert.equal(e.fill.style.width, "50%");
  const rows = Array.from(e.list.children);
  assert.deepEqual(rows.map((r) => r.className), ["xp-step is-done", "xp-step is-done", "xp-step is-you", "xp-step is-todo"]);
  assert.deepEqual(rows.map((r) => r.querySelector(".xp-step__mark")!.textContent), ["✓", "✓", "●", "○"]);
  assert.equal(rows[2]!.querySelector(".sr-only")!.textContent, ", waiting for you", "the state is said in words, not by colour only");
});

test("a failed step draws a red cross with its reason; no plan hides the checklist", () => {
  const e = els();
  const b = onPlanFrame(onTabCheck(undefined, RUN, 1), RUN, planProgress(PLAN, 1, { kind: "fail", why: "tried 3 times" })!);
  renderBar(e, barView(b, { runId: RUN, phase: "stuck" }, { hold: false, time: () => "x" }));
  const fail = e.list.children[1]!;
  assert.equal(fail.className, "xp-step is-fail");
  assert.equal(fail.querySelector(".xp-step__mark")!.textContent, "×");
  assert.equal(fail.querySelector(".xp-step__why")!.textContent, "tried 3 times");
  renderBar(e, null);
  assert.equal(e.bar.hidden, true);
  assert.equal(e.list.children.length, 0);
});

test("Your turn: a captcha, an OTP, DSC / EVC, a guarded step; an approve question is not the user's step", () => {
  const g = (kind: string, more: object = {}) => ({ kind, at: 1, paused: false, ...more }) as Parameters<typeof turnView>[0];
  assert.deepEqual(turnView(g("CAPTCHA")), { title: "Your turn: Type the captcha" });
  assert.deepEqual(turnView(g("OTP")), { title: "Your turn: Enter the OTP" });
  assert.deepEqual(turnView(g("DSC")), { title: "Your turn: Sign with your DSC" });
  assert.deepEqual(turnView(g("EVC")), { title: "Your turn: Verify with EVC" });
  assert.deepEqual(turnView(g("PAYMENT")), { title: "Your turn: Pay" });
  assert.deepEqual(turnView(g("SUBMIT")), { title: "Your turn: Submit" }, "a Submit nobody asks about (said not now, or a stop): the user's");
  assert.deepEqual(turnView(g("SUBMIT", { guard: "declaration" })), { title: "Your turn: Tick the declaration" });
  assert.equal(turnView(g("SUBMIT", { approveId: "g1" })), null, "the approve question has its own [Yes]");
  assert.equal(turnView(undefined), null);
});
