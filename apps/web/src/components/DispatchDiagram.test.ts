/**
 * M2 U1/U2: the compact "now" form of the router's pick (DispatchNow). Its input is ids and names only.
 * Review fix 9: the old full dispatch diagram (DispatchDiagram, loop 7.1) had no caller left and is gone; the shared
 * builder (dispatchShapes) stays for the extension side panel.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { DispatchInput } from "@orchesh/shared";
import * as mod from "./DispatchDiagram";
import { DispatchNow, dispatchPick } from "./DispatchDiagram";

// Compile-time: the input is exactly these keys. A new key (a value, the order text) fails typecheck.
type Keys = keyof DispatchInput;
const PROP_KEYS: Record<Keys, true> = { agents: true, agentId: true, subagents: true, subagentId: true };
type NoValueField = "value" extends Keys ? never : "values" extends Keys ? never : true;
const noValueField: NoValueField = true;

const props: DispatchInput = {
  agents: [
    { id: "a1", name: "GST", palette: "gst" },
    { id: "a2", name: "Income tax", palette: "shopping" },
    { id: "a3", name: "Payroll", palette: "hr" },
  ],
  agentId: "a1",
  subagents: [
    { id: "s1", name: "GSTR-3B", acronym: "3B" },
    { id: "s2", name: "LUT renewal", acronym: "LUT" },
    { id: "s3", name: "Refund" },
  ],
  subagentId: "s2",
};

test("props carry ids and names only", () => {
  assert.equal(noValueField, true);
  assert.deepEqual(Object.keys(PROP_KEYS).sort(), ["agentId", "agents", "subagentId", "subagents"]);
  for (const a of props.agents) assert.deepEqual(Object.keys(a).sort(), ["id", "name", "palette"]);
});

test("review fix 9: the old diagram component and the old live-line CSS are gone", () => {
  assert.equal("DispatchDiagram" in mod, false);
  const css = readFileSync(resolve(import.meta.dirname, "../app/hallmark.css"), "utf8");
  assert.doesNotMatch(css, /\.live-lines?\b/);
  assert.doesNotMatch(css, /\.dd[-\s{:]/);
});

// M2 U1/U2: the compact "now" form shows only this order's pick and one live line.
const now = (p: Parameters<typeof DispatchNow>[0]) => renderToStaticMarkup(createElement(DispatchNow, p));

test("compact form: only the picked subagent, no other subagents, no dashed bubble", () => {
  const m = now({ dispatch: props, line: null });
  assert.match(m, /LUT renewal/);
  assert.doesNotMatch(m, /GSTR-3B|Refund/);
  assert.doesNotMatch(m, /dd-new|dn-new|<svg[^>]*viewBox="0 0 620/);
  assert.match(m, /GST agent picked subagent LUT renewal/);
  assert.equal((m.match(/av-circle/g) ?? []).length, 1);
});

test("compact form: a new subagent gets a small new label", () => {
  assert.deepEqual(dispatchPick({ ...props, subagentId: "new" }).isNew, true);
  const m = now({ dispatch: { ...props, subagentId: "new" }, line: null });
  assert.match(m, /class="dn-new"[^>]*>new</);
  assert.match(m, /GST agent starts learning/);
});

test("compact form: one live line, the one passed in; no diagram without a pick", () => {
  const m = now({ dispatch: null, line: { runId: "r1", status: "running", line: "Step 1 of about 10" } });
  assert.doesNotMatch(m, /dn-pick/);
  assert.equal((m.match(/class="dn-line"/g) ?? []).length, 1);
  assert.match(m, /Step 1 of about 10/);
  assert.match(m, /is-working/);
  assert.match(now({ dispatch: null, line: { runId: "r1", status: "waiting_human", line: "x" } }), /is-waiting/);
});
