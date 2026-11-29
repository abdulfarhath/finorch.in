/**
 * loop 4.3: Home is the chat. The old `/chat` route only redirects to `/`, and keeps a valid `?session=` id.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import ChatRedirect from "./page";

const SESSION = "0190a000-0000-7000-8000-000000000001";

async function target(session?: string): Promise<string> {
  try {
    await ChatRedirect({ searchParams: Promise.resolve({ session }) });
  } catch (e) {
    const digest = String((e as { digest?: unknown }).digest ?? "");
    assert.ok(digest.startsWith("NEXT_REDIRECT;"), `not a redirect: ${digest}`);
    return digest.split(";")[2] ?? "";
  }
  assert.fail("no redirect");
}

test("/chat redirects to /", async () => {
  assert.equal(await target(), "/");
});

test("/chat?session=<id> redirects to /?session=<id>", async () => {
  assert.equal(await target(SESSION), `/?session=${SESSION}`);
});

test("/chat drops a session value that is not an id", async () => {
  assert.equal(await target("../x"), "/");
});
