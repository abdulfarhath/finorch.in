/**
 * loop 8.8: the kept cards (step track, chips, "saved subagent" / "learning" badge) use tokens only,
 * so they render the same in light and dark (SPEC-2 §3.3, §3.4 h).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RunProgress } from "./renderers/run";
import type { RunProgressData } from "./schemas";

const here = import.meta.dirname;
const tpl = readFileSync(resolve(here, "templates.css"), "utf8");
const hallmark = readFileSync(resolve(here, "../../app/hallmark.css"), "utf8");

/** Custom properties of the first block whose opening matches. */
function block(src: string, open: RegExp): Set<string> {
  const m = open.exec(src);
  assert.ok(m, `no block ${open}`);
  const body = src.slice(m.index + m[0].length);
  return new Set([...body.slice(0, body.indexOf("}")).matchAll(/(--[\w-]+)\s*:/g)].map((x) => x[1]!));
}
const DARK = block(hallmark, /:root,\s*\[data-theme="dark"\]\s*\{/);
const LIGHT = block(hallmark, /\n\[data-theme="light"\]\s*\{/);

test("templates.css has no hard-coded colour", () => {
  const noComments = tpl.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(noComments, /#[0-9a-f]{3,8}\b/i, "hex colour");
  assert.doesNotMatch(noComments, /\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(/i, "colour function");
  // named colours as a value (white-space is a property, not a colour)
  assert.doesNotMatch(noComments, /:\s*[^;]*\b(?:white|black|red|green|blue|gray|grey|orange|yellow)\b(?!-)/i, "named colour");
});

test("every colour token templates.css uses has a dark and a light value", () => {
  const used = new Set([...tpl.matchAll(/var\((--(?:color|agent)-[\w-]+)/g)].map((m) => m[1]!));
  assert.ok(used.size > 0);
  for (const k of used) {
    assert.ok(DARK.has(k), `${k} has no dark value`);
    assert.ok(LIGHT.has(k), `${k} has no light value`);
  }
});

const run = (mode: "training" | "replay") =>
  ({
    runId: "00000000-0000-4000-8000-000000000001",
    facts: {
      runLabel: "run 1",
      title: "GST / registration",
      who: "gst",
      mode,
      status: "running",
      steps: [
        { no: 1, title: "open the form", method: "rule", status: "done", tokens: 0 },
        { no: 2, title: "fill trade name", method: "ai", status: "running", tokens: 1200 },
        { no: 3, title: "sign in", method: null, status: "todo", tokens: null },
      ],
      totalSteps: 3,
      tokens: 1200,
      elapsedSec: 42,
    },
  }) as RunProgressData;

const render = (d: RunProgressData) => renderToStaticMarkup(createElement(RunProgress, { data: d, onAction: () => {} }));

test("run_progress shows a saved-subagent badge on a replay and a learning badge on training", () => {
  const replay = render(run("replay"));
  assert.match(replay, /class="tpl-badge tpl-badge--saved"[^>]*>saved subagent</);
  const learning = render(run("training"));
  assert.match(learning, /class="tpl-badge tpl-badge--learning"[^>]*>learning</);
});

test("the step track, chips and badge carry no inline colour and every class is styled", () => {
  const html = render(run("training"));
  assert.match(html, /<ol class="tpl-steps"/);
  assert.equal((html.match(/class="tpl-step tpl-step--/g) ?? []).length, 3);
  assert.match(html, /class="tpl-chip"/);
  // an inline colour may only be a token with a dark and a light value (the subagent circle's agent colour)
  for (const [, style] of html.matchAll(/style="([^"]*)"/g)) {
    for (const decl of style!.split(";")) {
      const [prop, value = ""] = decl.split(":");
      if (!/colou?r|background|border|fill|stroke/i.test(prop ?? "")) continue;
      const token = /^var\((--[\w-]+)\)$/.exec(value.trim())?.[1];
      assert.ok(token && DARK.has(token) && LIGHT.has(token), `hard-coded inline colour: ${decl}`);
    }
  }
  for (const cls of ["tpl-steps", "tpl-step", "tpl-step--done", "tpl-step--running", "tpl-step--todo", "tpl-chip", "tpl-badge", "tpl-badge--saved", "tpl-badge--learning"]) {
    assert.match(tpl, new RegExp(`\\.${cls}\\b`), `.${cls} is not in templates.css`);
  }
});
