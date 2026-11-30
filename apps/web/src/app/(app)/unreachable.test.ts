/**
 * loop 9.10 (SPEC-2 §2, brief 2.10): the pages no screen links to any more only redirect to `/`.
 * `/agents` and `/agents/[id]` stay (SPEC-2 §2). The files stay until stage 3 (brief 3.5).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import AfterLogin from "./after-login/page";
import SessionPage from "./sessions/[id]/page";
import NewSessionPage from "./sessions/new/page";
import SessionsPage from "./sessions/page";
import ChangePage from "./skills/[subagentId]/change/page";
import SaveSubagentPage from "./skills/save/[draftSkillId]/page";
import TemplatesPage from "./skills/templates/page";
import TeachRunPage from "./teach/[id]/page";
import TeachPage from "./teach/page";
import WelcomePage from "./welcome/page";

async function target(run: () => unknown): Promise<string> {
  try {
    await run();
  } catch (e) {
    const digest = String((e as { digest?: unknown }).digest ?? "");
    assert.ok(digest.startsWith("NEXT_REDIRECT;"), `not a redirect: ${digest}`);
    return digest.split(";")[2] ?? "";
  }
  assert.fail("no redirect");
}

const ROUTES: [string, () => unknown][] = [
  ["/sessions", SessionsPage],
  ["/sessions/new", NewSessionPage],
  ["/sessions/[id]", SessionPage],
  ["/teach", TeachPage],
  ["/teach/[id]", TeachRunPage],
  ["/skills/templates", TemplatesPage],
  ["/skills/save/[id]", SaveSubagentPage],
  ["/skills/[id]/change", ChangePage],
  ["/welcome", WelcomePage],
  ["/after-login", AfterLogin],
];

for (const [route, page] of ROUTES) {
  test(`${route} redirects to /`, async () => {
    assert.equal(await target(page), "/");
  });
}
