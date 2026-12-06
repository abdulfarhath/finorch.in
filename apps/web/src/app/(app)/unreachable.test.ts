/**
 * loop 11.4 (SPEC-2 §2, brief 3.5): the pages from brief 2.10 (minus `/agents*`) are gone, and no
 * screen or action still sends the user to one of them. The old files are archived in
 * `pre-cleanup-2026-12-06:archive/fix-kit-v3/reference/old-pages/` (listed in loop/PROGRESS.md).
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const APP = import.meta.dirname;
const SRC = join(APP, "..", "..");

const GONE = [
  "sessions",
  "teach",
  "skills/templates",
  "skills/save",
  "skills/[subagentId]/change",
  "skills/[subagentId]/actions.ts",
  "welcome",
  "after-login",
  // U6 + U9 audit (D-166): the library and the /skills list merge into the Agents chart; /agents/[id] was a dead redirect
  "library",
  "skills/page.tsx",
  "agents/[id]",
];

for (const dir of GONE) {
  test(`${dir} is gone`, () => {
    assert.equal(existsSync(join(APP, dir)), false);
  });
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx?$/.test(n) && !n.endsWith(".test.ts") ? [p] : [];
  });
}

const LINK = /["'`](\/sessions\b|\/teach\b|\/skills\/save\/|\/skills\/templates\b|\/welcome\b|\/after-login\b|\/library\b|\/skills["'`?])|\/skills\/\$\{[^}]+\}\/change|["'`]\/agents\/\$\{/;

test("no source file links to a removed page", () => {
  const hits = files(SRC).filter((f) => LINK.test(readFileSync(f, "utf8")));
  assert.deepEqual(hits, []);
});
