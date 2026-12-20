/** D-fetchflow1: the dev page's fixtures are real events (the same schema), and its states are what their names say. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { zFetchEvent } from "@orchesh/shared";
import { DEMO_STATES, DEMO_T0, DEMO_TIMELINE, demoEventsUntil } from "./demo.fixtures";
import { flowFrom, flowLines, flowMode } from "./state";

test("every fixture event parses with the real schema", () => {
  for (const s of DEMO_TIMELINE) assert.ok(zFetchEvent.safeParse(s.event).success, JSON.stringify(s.event));
});

test("the named states", () => {
  const at = (k: keyof typeof DEMO_STATES) => flowFrom(demoEventsUntil(DEMO_STATES[k]));
  const phases = (k: keyof typeof DEMO_STATES) => flowLines(at(k)).map((l) => `${l.key}:${l.phase}`);
  assert.deepEqual(phases("connect"), ["outlook:connect", "onedrive:connect", "gmail:connect"]);
  assert.deepEqual(phases("fetch"), ["outlook:fetch", "sharepoint:fetch", "gmail:connect"]);
  assert.deepEqual(phases("read"), ["outlook:read", "sharepoint:fetch", "gmail:connect"]);
  assert.deepEqual(phases("error"), ["outlook:read", "sharepoint:read", "gmail:error"]);
  assert.deepEqual(phases("done"), ["outlook:done", "sharepoint:done", "gmail:error"]);
  assert.equal(flowMode(at("folded"), DEMO_T0 + DEMO_STATES.folded), "folded");
});

test("the dev page is not served in production", () => {
  const page = readFileSync(join(import.meta.dirname, "../../app/dev/fetch-flow/page.tsx"), "utf8");
  assert.match(page, /if \(process\.env\.NODE_ENV === "production"\) notFound\(\);/);
});
