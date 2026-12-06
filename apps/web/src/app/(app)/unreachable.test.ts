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
  // D-165 / U3 + U9 (owner, 6 Dec night): your turn is gone (what needs the user is a card in the chat); the /chat
  // redirect page is gone (the chats rail and the chat header list the chats); the old settings redirects are gone.
  "your-turn",
  "chat/page.tsx",
  "chat/redirect.test.ts",
  "settings/rules/page.tsx",
  // U6 + U9 audit (D-166): the library and the /skills list merge into the Agents chart; /agents/[id] was a dead redirect
  "library",
  "skills/page.tsx",
  "agents/[id]",
];

// U9: the right panel ("now" slot, your-turn block) and the router-pick diagram are gone; the live line is in the chat.
const GONE_SRC = [
  "components/shell/ActivityPanel.tsx",
  "components/shell/now-slot.tsx",
  "components/shell/actions.ts",
  "components/DispatchDiagram.tsx",
  "components/DispatchDiagram.test.ts",
];

for (const path of GONE_SRC) {
  test(`${path} is gone`, () => {
    assert.equal(existsSync(join(SRC, path)), false);
  });
}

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

const LINK = /["'`](\/your-turn\b|\/sessions\b|\/teach\b|\/skills\/save\/|\/skills\/templates\b|\/welcome\b|\/after-login\b|\/library\b|\/skills["'`?])|\/skills\/\$\{[^}]+\}\/change|["'`]\/agents\/\$\{/;

test("no source file links to a removed page", () => {
  const hits = files(SRC).filter((f) => LINK.test(readFileSync(f, "utf8")));
  assert.deepEqual(hits, []);
});
