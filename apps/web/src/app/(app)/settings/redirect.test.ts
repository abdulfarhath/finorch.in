/**
 * D-168 / U10 (owner, 6 Dec night): settings in one place, a left list of sections (Profile, Memory, Sites, Usage,
 * Files, Security, This browser), each a route under /settings. Old URLs land on the matching section: the pages
 * /memory, /usage and /files, the anchors of loop 9.8's one long page, and /settings/devices/pair (simulator e2e).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import FilesRedirect from "../files/page";
import MemoryRedirect from "../memory/page";
import UsageRedirect from "../usage/page";
import PairRedirect from "./devices/pair/page";
import ProfileRedirect from "./profile/page";
import { OLD_ANCHORS, SECTIONS, sectionHref, sectionOfHash, sectionOfPath, settingsHref } from "./sections";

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

test("the settings sections, in list order", () => {
  assert.deepEqual(SECTIONS, ["profile", "memory", "sites", "usage", "credits", "files", "security", "browser", "tasks", "api"]);
});

test("each section is its own route; profile is /settings", () => {
  assert.equal(sectionHref("profile"), "/settings");
  assert.equal(sectionHref("memory"), "/settings/memory");
  assert.equal(sectionHref("browser"), "/settings/browser");
});

test("settingsHref takes a section or an old anchor name, and keeps a clean domain", () => {
  assert.equal(settingsHref("sites", "example.com"), "/settings/sites?domain=example.com");
  assert.equal(settingsHref("api-key"), "/settings/usage");
  assert.equal(settingsHref("sign-out"), "/settings/security");
  assert.equal(settingsHref("theme"), "/settings");
});

test("an old /settings#anchor link maps to its section", () => {
  for (const [anchor, section] of Object.entries(OLD_ANCHORS)) assert.equal(sectionOfHash(`#${anchor}`), section);
  assert.equal(sectionOfHash("#nothing"), null);
  assert.equal(sectionOfHash(""), null);
  assert.equal(sectionOfHash("#constructor"), null, "only own keys");
});

test("the section shown at a path (for the list's aria-current)", () => {
  assert.equal(sectionOfPath("/settings"), "profile");
  assert.equal(sectionOfPath("/settings/memory"), "memory");
  assert.equal(sectionOfPath("/settings/devices/pair"), "profile");
});

test("/memory redirects to the memory section", async () => {
  assert.equal(await target(() => MemoryRedirect({ searchParams: Promise.resolve({}) })), "/settings/memory");
});

test("/usage redirects to the usage section, keeping ?by=", async () => {
  assert.equal(await target(() => UsageRedirect({ searchParams: Promise.resolve({}) })), "/settings/usage");
  assert.equal(await target(() => UsageRedirect({ searchParams: Promise.resolve({ by: "run" }) })), "/settings/usage?by=run");
});

test("/files redirects to the files section, keeping ?kind= and ?file= (chat file cards)", async () => {
  assert.equal(
    await target(() => FilesRedirect({ searchParams: Promise.resolve({ kind: "upload", file: "f1", other: "x" }) })),
    "/settings/files?kind=upload&file=f1",
  );
  assert.equal(await target(() => FilesRedirect({ searchParams: Promise.resolve({ file: ["a", "b"] }) })), "/settings/files");
});

test("/settings/profile redirects to /settings", async () => {
  assert.equal(await target(() => ProfileRedirect()), "/settings");
});

test("/settings/devices/pair redirects to the this-browser section", async () => {
  assert.equal(await target(() => PairRedirect()), "/settings/browser");
});
