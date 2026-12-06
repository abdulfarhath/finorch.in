/** D-158 (P5b): the settings switch "Keep files the site downloads as evidence": states, help line, plain words. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DOWNLOADS_TERMS } from "@orchesh/shared";
import { DownloadsToggleView, type ToggleSaid, type ToggleState } from "./DownloadsToggleView";

const view = (state: ToggleState, said: ToggleSaid = null) => renderToStaticMarkup(createElement(DownloadsToggleView, { state, said, onChange: () => {} }));

test("off: an unchecked switch with the label and one help line", () => {
  const html = view("off");
  assert.match(html, /<input type="checkbox" role="switch" aria-checked="false" aria-describedby="dl-help"/);
  assert.doesNotMatch(html, /disabled/);
  assert.ok(html.includes(DOWNLOADS_TERMS.toggle));
  assert.match(html, /<p class="note" id="dl-help">During a run, a file the site downloads/);
  assert.doesNotMatch(html, /role="status"/);
});

test("on: checked; the result of a change is said once", () => {
  assert.match(view("on"), /aria-checked="true"[^>]*checked=""/);
  assert.match(view("on", "turnedOn"), /role="status">On\. Files the site downloads during a run are kept\./);
  assert.match(view("off", "refused"), /class="errline" role="status">The browser did not allow it\. Nothing changed\./);
});

test("no extension, checking, asking: the switch is disabled and the line says why", () => {
  assert.match(view("none"), /disabled=""/);
  assert.ok(view("none").includes(DOWNLOADS_TERMS.noExtension));
  assert.match(view("checking"), /disabled=""[\s\S]*Checking the extension/);
  assert.match(view("asking"), /disabled=""[\s\S]*small FINORCH window/);
});

test("the settings page puts the switch in the this-browser section", () => {
  const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");
  assert.match(page, /<DownloadsToggle extensionId=\{extensionId\(\)\} \/>/);
});
