/**
 * loop 9.8 (SPEC-2 §2, brief 2.7): Settings is one page. The old sub-routes only redirect into its sections;
 * the rules page keeps a clean `?domain=` (the chat's "check site" link) and drops anything else.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import PairRedirect from "./devices/pair/page";
import RulesRedirect from "./rules/page";
import SecurityRedirect from "./security/page";
import { SECTIONS } from "./sections";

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

test("the settings page has the five sections in order", () => {
  assert.deepEqual(SECTIONS, ["api-key", "sites", "browser", "theme", "sign-out"]);
});

test("/settings/rules redirects to the sites section", async () => {
  assert.equal(await target(() => RulesRedirect({ searchParams: Promise.resolve({}) })), "/settings#sites");
});

test("/settings/rules?domain= keeps a clean host", async () => {
  assert.equal(
    await target(() => RulesRedirect({ searchParams: Promise.resolve({ domain: "Example.com" }) })),
    "/settings?domain=example.com#sites",
  );
});

test("/settings/rules drops a domain that is not a host", async () => {
  assert.equal(
    await target(() => RulesRedirect({ searchParams: Promise.resolve({ domain: "https://x.com/a?b#c" }) })),
    "/settings#sites",
  );
});

test("/settings/security redirects to the sign-out section", async () => {
  assert.equal(await target(() => SecurityRedirect()), "/settings#sign-out");
});

test("/settings/devices/pair redirects to the browser section", async () => {
  assert.equal(await target(() => PairRedirect()), "/settings#browser");
});
