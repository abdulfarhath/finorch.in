/**
 * loop 8.2 (SPEC-2 §3.4 b): mascot motion (blink, idle look, thinking pulse) is CSS only, and every
 * rule and keyframe of it sits inside `@media (prefers-reduced-motion: no-preference)`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Avatar } from "../components/Avatar";

const root = resolve(import.meta.dirname, "../../../..");
const FILES = ["apps/web/src/app/hallmark.css", "apps/extension/static/hallmark.css"];
const MOTION = ["av-blink", "av-look", "av-think"];
const NO_PREF = /@media\s*\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)/;

/** Every block prelude (selector or at-rule) with the preludes of the blocks around it. */
function preludes(src: string): { prelude: string; outer: string[] }[] {
  const css = src.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: { prelude: string; outer: string[] }[] = [];
  const stack: string[] = [];
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "{") {
      const prelude = css.slice(start, i).split(/[;}]/).pop()!.trim();
      out.push({ prelude, outer: [...stack] });
      stack.push(prelude);
      start = i + 1;
    } else if (c === "}") {
      stack.pop();
      start = i + 1;
    } else if (c === ";") start = i + 1;
  }
  return out;
}

for (const file of FILES) {
  test(`${file}: every mascot motion rule is inside a no-preference media query`, () => {
    const blocks = preludes(readFileSync(resolve(root, file), "utf8"));
    for (const name of MOTION) {
      const hits = blocks.filter((b) => b.prelude.includes(name));
      assert.ok(hits.some((b) => b.prelude.startsWith("@keyframes")), `${name}: no keyframes`);
      assert.ok(hits.some((b) => !b.prelude.startsWith("@")), `${name}: no rule`);
      for (const b of hits) assert.ok(b.outer.some((o) => NO_PREF.test(o)), `${file}: "${b.prelude}" outside no-preference`);
    }
  });
}

test("Avatar mood picks the motion class; a circle never moves", () => {
  const html = (p: Parameters<typeof Avatar>[0]) => renderToStaticMarkup(createElement(Avatar, p));
  assert.match(html({ role: "orchestrator", mood: "idle" }), /av-look/);
  assert.match(html({ role: "orchestrator", mood: "thinking" }), /av-think/);
  assert.doesNotMatch(html({ role: "orchestrator" }), /av-look|av-think/);
  assert.doesNotMatch(html({ role: "subagent", acronym: "LUT", mood: "thinking" }), /av-think|av-look/);
});
