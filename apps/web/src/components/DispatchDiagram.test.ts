/**
 * loop 7.1: the dispatch diagram (SPEC-2 §3.2, §4.5). Its input is ids and names only, and the
 * reduced-motion render is the final state: the picked subagent at full strength.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { countShapes, dispatchLayout, dispatchShapes, dispatchStatus } from "@orchesh/shared";
import { avatarSrc } from "./Avatar";
import { DispatchDiagram, DispatchNow, dispatchPick, type DispatchDiagramProps } from "./DispatchDiagram";

// Compile-time: the props are exactly these keys. A new key (a value, the order text) fails typecheck.
type Keys = keyof DispatchDiagramProps;
const PROP_KEYS: Record<Keys, true> = {
  agents: true,
  agentId: true,
  subagents: true,
  subagentId: true,
  reducedMotion: true,
  className: true,
};
type NoValueField = "value" extends Keys ? never : "values" extends Keys ? never : true;
const noValueField: NoValueField = true;

const props: DispatchDiagramProps = {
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

const html = (p: DispatchDiagramProps) => renderToStaticMarkup(createElement(DispatchDiagram, p));

test("props carry ids and names only", () => {
  assert.equal(noValueField, true);
  assert.deepEqual(Object.keys(PROP_KEYS).sort(), ["agentId", "agents", "className", "reducedMotion", "subagentId", "subagents"]);
  for (const a of props.agents) assert.deepEqual(Object.keys(a).sort(), ["id", "name", "palette"]);
});

test("reduced motion renders the final state: picked subagent at full strength", () => {
  const m = html({ ...props, reducedMotion: true });
  assert.match(m, /class="dd dd-still"/);
  const picked = /<g class="dd-sub dd-subpick"[^>]*opacity="([^"]+)"/.exec(m);
  assert.equal(picked?.[1], "1");
  // the other subagents are faded, the ring is on
  assert.equal((m.match(/<g class="dd-sub"[^>]*opacity="0.35"/g) ?? []).length, 2);
  assert.match(m, /class="dd-ring"/);
});

test("one status line names the agent and the subagent, or learning", () => {
  const m = html(props);
  assert.equal((m.match(/role="status"/g) ?? []).length, 1);
  assert.match(m, /GST agent picked subagent LUT renewal/);
  assert.equal(dispatchStatus({ ...props, subagentId: "new" }), "GST agent starts learning");
  const learning = html({ ...props, subagentId: "new" });
  assert.match(learning, /dd-new/);
});

test("tokens only, no hard-coded colour", () => {
  assert.doesNotMatch(html(props), /#[0-9a-f]{3,8}\b/i);
  assert.match(html(props), /var\(--agent-gst\)/);
});

test("web draws the shared builder's node count (loop 7.3)", () => {
  for (const p of [props, { ...props, subagentId: "new" }, { ...props, agentId: "x", subagentId: "new" }]) {
    const drawn = (html(p).match(/<(path|image|circle|text|g)[\s>/]/g) ?? []).length;
    assert.equal(drawn, countShapes(dispatchShapes(p, (role, palette) => avatarSrc(role, palette))));
  }
});

test("layout keeps the picked agent and subagent when lists are long", () => {
  const agents = Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, name: `A${i}`, palette: "gst" as const }));
  const subagents = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, name: `S${i}` }));
  const l = dispatchLayout({ agents, agentId: "a11", subagents, subagentId: "s11" });
  assert.ok(l.agents.length <= 8);
  assert.ok(l.subagents.length <= 6);
  assert.equal(l.agents.filter((a) => a.picked).map((a) => a.id).join(), "a11");
  assert.equal(l.subagents.filter((s) => s.picked).map((s) => s.id).join(), "s11");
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
