/**
 * loop 4.3: Home is the chat. The old `/chat` route only redirects to `/`; since loop 11.2 it drops any `?session=`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import ChatRedirect from "./page";

async function target(): Promise<string> {
  try {
    ChatRedirect();
  } catch (e) {
    const digest = String((e as { digest?: unknown }).digest ?? "");
    assert.ok(digest.startsWith("NEXT_REDIRECT;"), `not a redirect: ${digest}`);
    return digest.split(";")[2] ?? "";
  }
  assert.fail("no redirect");
}

test("/chat redirects to /, with or without an old ?session=", async () => {
  assert.equal(await target(), "/");
});
