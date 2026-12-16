/**
 * Live run 13 (16 Dec 2026, build ad43b82), level 1. weather-hyderabad: the run opened weather.com's Today page, EXTRACTed
 * "read current temperature" and said done with "What I read: Today's high temperature will be the same as yesterday's." The
 * big "77°" stood alone in its element and "Feels Like 77°", "High 84°" carry capitalised words, so no fact source held a
 * temperature; the map model took the only fitting source, the lead paragraph. A reading with a unit is now a fact (named,
 * or "Reading shown alone (°)"), read by code with its unit.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { rules } from "@orchesh/db";
import { lastRun } from "../harness/flows";
import { intentReply } from "../harness/brain-policy";
import { viewOf, type ExploreAnswer, type ExplorerView } from "../harness/explorer-policy";
import { parseMapRequest } from "../harness/extract-policy";
import type { ModelRequest } from "../harness/model";
import { scenario } from "../harness/scenario";

const HOST = "weather.test";
const ORDER = `find today's weather in Hyderabad on ${HOST} and tell me the temperature`;

/** weather.com's Today page as the live screenshot shows it, trimmed: the current conditions card, then today's outlook. */
const TODAY = `<!doctype html><html><head><title>Hyderabad Weather Forecast and Conditions</title></head><body>
<nav><a href="/today">Today</a><a href="/hourly">Hourly</a><button>Settings</button></nav>
<main><section><div><h1>Hyderabad Weather</h1><span>As of 10:39 am GMT+5:30</span></div>
<div><span data-testid="TemperatureValue">77°</span><div>Mist</div></div>
<div><span>Feels Like</span> <span data-testid="TemperatureValue">77°</span></div>
<div><span>High <span>84°</span></span> | <span>Low <span>64°</span></span></div>
<div>Chance of Rain <span>0%</span></div></section>
<section><h2>Today's Outlook</h2><p>Today's high temperature will be the same as yesterday's.</p></section></main>
</body></html>`;

const did = (v: ExplorerView, re: RegExp) => v.done.some((d) => re.test(d));
const explorer = (v: ExplorerView): ExploreAnswer => {
  if (v.noPage) return { op: "OPEN", url: `https://${HOST}/today`, reason: "open the city's today page", plan_step: 1 };
  if (did(v, /read current temperature/)) return { op: "DONE", reason: "the temperature is told" };
  return { op: "EXTRACT", reason: "read current temperature", plan_step: 2 };
};

/** The live map model: the reading the goal asks for when a fact holds one; else (live run 13) the lead paragraph. */
const liveMap = (req: ModelRequest) => {
  const p = parseMapRequest(req);
  const facts = p.sources.find((s) => s.kind === "fields" && s.headers.some((h) => h.h.startsWith("Reading shown alone")));
  const lead = p.sources.find((s) => s.kind === "fields" && s.headers.some((h) => h.h === "Lead paragraph"));
  const src = facts ?? lead;
  if (!src) return { none_reason: "no source holds a temperature" };
  const header = facts ? src.headers.find((h) => h.h.startsWith("Reading shown alone"))!.h : "Lead paragraph";
  return { v: 1, source: { kind: src.kind, headers: src.headers.map((h) => h.h), ...(src.caption ? { caption: src.caption } : {}), index: src.index }, columns: [{ header, field: "temperature", type: facts ? "number" : "text" }], format: p.format };
};

scenario("r14:weather-hyderabad-the-answer-gives-the-temperature-with-its-unit", {
  invariants: { skip: ["I6"] },
  world: {
    model: {
      order_site: () => ({ sites: [{ name: HOST, url: `https://${HOST}/today`, sure: true }] }),
      explore_act: (req: ModelRequest) => explorer(viewOf(req)),
      extraction_map: liveMap,
      effect_check: () => ({ happened: "yes", reason: "the reading is shown" }),
    },
    brainWords: (msg: string, _s: string, req: ModelRequest) => (msg === ORDER ? intentReply(req, { intent: "new_order", order: msg }, { steps: ["Open the city's today page", "Read the temperature", "Tell you the temperature"] }) : null),
  },
}, async (w) => {
  w.browser.serve(HOST, () => ({ html: TODAY }));
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: HOST, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() }).onConflictDoNothing();
  await w.human.say(ORDER);
  await w.idle();
  const run = (await lastRun(w))!;
  const said = (await w.human.cards()).map((c) => JSON.stringify(c.data)).join("\n");
  assert.equal(run.status, "done", `the run ends done: ${said.slice(0, 600)}`);
  assert.match(said, /77°/, `the answer gives the temperature with its unit: ${said.slice(-800)}`);
  // The reading never reached a model: the map model saw names and shapes only.
  for (const r of w.model.byTool("extraction_map")) assert.ok(!/77°|84°/.test(r.text), "no reading in the map model's input");
});
