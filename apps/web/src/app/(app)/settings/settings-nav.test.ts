/** D-168 / U10: the left list of settings sections (Profile … This browser), the open one marked, then help. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsNavView } from "./SettingsNavView";

const view = (current: Parameters<typeof SettingsNavView>[0]["current"]) => renderToStaticMarkup(createElement(SettingsNavView, { current }));

test("a labelled nav with the nine sections in order, then help", () => {
  const html = view("profile");
  assert.match(html, /<nav class="settings-nav" aria-label="settings sections">/);
  const links = [...html.matchAll(/href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(links, [
    "/settings profile", "/settings/memory memory", "/settings/sites sites", "/settings/usage usage", "/settings/credits credits",
    "/settings/files files", "/settings/security security", "/settings/browser this browser", "/settings/tasks tasks", "/settings/api API", "/help help",
  ]);
});

test("the section open now is marked with aria-current, only one", () => {
  const html = view("memory");
  assert.match(html, /aria-current="page" href="\/settings\/memory"/);
  assert.equal((html.match(/aria-current/g) ?? []).length, 1);
});

test("the settings layout holds the list and the section beside it", () => {
  const layout = readFileSync(new URL("./layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /<SettingsNav \/>[\s\S]*\{children\}/);
});

test("memory is a section with search and forget (the old memory content, not a separate page)", () => {
  const page = readFileSync(new URL("./memory/page.tsx", import.meta.url), "utf8");
  assert.match(page, /<MemorySection q=\{q\} \/>/);
  const section = readFileSync(new URL("./memory/MemorySection.tsx", import.meta.url), "utf8");
  assert.match(section, /<form role="search"/);
  assert.match(section, /<ForgetOne /);
});
