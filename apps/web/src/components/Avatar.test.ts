/**
 * loop 6.3: the new Avatar (SPEC-2 §3.1). Alt text per role, and the blink class only while working.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Avatar, StatusChip, SubagentCircle } from "./Avatar";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const alt = (markup: string) => /(?:alt|aria-label)="([^"]*)"/.exec(markup)?.[1];

test("alt text per role", () => {
  assert.equal(alt(html(createElement(Avatar, { role: "orchestrator" }))), "FINORCH");
  assert.equal(alt(html(createElement(Avatar, { role: "agent", palette: "gst", agent: "GST" }))), "GST agent");
  assert.equal(
    alt(html(createElement(Avatar, { role: "subagent", palette: "gst", acronym: "LUT", agent: "GST" }))),
    "LUT subagent, GST agent",
  );
  assert.equal(alt(html(createElement(Avatar, { role: "helper", glyph: "explorer" }))), "explorer helper");
});

test("mascot files per role", () => {
  assert.match(html(createElement(Avatar, { role: "orchestrator" })), /src="\/avatars\/orchestrator\.svg"/);
  assert.match(html(createElement(Avatar, { role: "agent", palette: "hr" })), /src="\/avatars\/agent-hr\.svg"/);
  assert.match(html(createElement(Avatar, { role: "helper", glyph: "router" })), /src="\/avatars\/helper-router\.svg"/);
  // a subagent is a circle, not a file
  assert.doesNotMatch(html(createElement(Avatar, { role: "subagent", palette: "hr", acronym: "EPF" })), /<img/);
});

test("blink only while working", () => {
  for (const role of ["orchestrator", "agent", "helper"] as const) {
    assert.doesNotMatch(html(createElement(Avatar, { role, glyph: "explorer" })), /av-blink/);
    assert.doesNotMatch(html(createElement(Avatar, { role, glyph: "explorer", working: false })), /av-blink/);
    assert.match(html(createElement(Avatar, { role, glyph: "explorer", working: true })), /av-blink/);
  }
  // a circle has no eyes
  assert.doesNotMatch(html(createElement(Avatar, { role: "subagent", acronym: "LUT", working: true })), /av-blink/);
});

test("decorative hides the image from screen readers", () => {
  const m = html(createElement(Avatar, { role: "agent", palette: "gst", agent: "GST", decorative: true }));
  assert.match(m, /alt=""/);
  assert.match(m, /aria-hidden="true"/);
});

test("subagent circle shows the acronym in the agent's colour token", () => {
  const m = html(createElement(SubagentCircle, { palette: "cyan", acronym: "TDS" }));
  assert.match(m, />TDS</);
  assert.match(m, /var\(--agent-cyan\)/);
  assert.doesNotMatch(m, /#[0-9a-f]{3,8}\b/i);
});

test("status chip names the state in words", () => {
  assert.match(html(createElement(StatusChip, { state: "waiting" })), /waiting on you/);
  assert.match(html(createElement(StatusChip, { state: "working", count: 1 })), /1 running/);
});
