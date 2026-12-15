/** D-stop: the Settings switch "Stop before final submit": its label, the help line the owner approved, and where it is drawn. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { STOP_FINAL_TERMS } from "@orchesh/shared";
import { StopFinalToggleView } from "./StopFinalToggleView";

const view = (on: boolean, said: string | null = null, pending = false) =>
  renderToStaticMarkup(createElement(StopFinalToggleView, { on, pending, said, onChange: () => {} }));

test("on: a checked switch with the label and the help line (payments and signing always wait)", () => {
  const html = view(true);
  assert.match(html, /<input type="checkbox" role="switch" aria-checked="true" aria-describedby="stop-final-help"[^>]*checked=""/);
  assert.ok(html.includes("Stop before final submit"));
  assert.ok(html.includes("Stops before the final filing submit on government and bank sites. Payments and digital signing always wait for you."));
  assert.doesNotMatch(html, /role="status"/);
});

test("off and a failed save: unchecked; the error line is said once", () => {
  assert.match(view(false), /aria-checked="false"/);
  assert.match(view(false, STOP_FINAL_TERMS.failed), /class="errline" role="status">Could not save\. Try again\./);
  assert.match(view(true, STOP_FINAL_TERMS.saved), /class="note" role="status">Saved\./);
  assert.match(view(true, null, true), /disabled=""/);
});

test("Settings › Profile draws the switch with the owner's stored value", () => {
  const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");
  assert.match(page, /<StopFinalToggle initial=\{stop\} \/>/);
  assert.match(page, /stopFinalOf\(tx, u\.id\)/);
});
