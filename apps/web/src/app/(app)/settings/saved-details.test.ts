/**
 * CORE2-1b (D-core2-1b4): Settings › Profile › saved details: the profile values by plain name and source, the value
 * always hidden, change / forget per row (no change for a password: only the login card keeps one).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SavedDetailsView, canChange, type SavedDetailRow } from "./SavedDetailsView";

const rows: SavedDetailRow[] = [
  { name: "profile.pan", label: "PAN", source: "you", valid: true },
  { name: "profile.gstin", label: "GSTIN (from file.gst_cert)", source: "upload", valid: false },
];
const view = (r: SavedDetailRow[], controls?: (x: SavedDetailRow) => string) =>
  renderToStaticMarkup(createElement(SavedDetailsView, { rows: r, ...(controls ? { controls } : {}) }));

test("each saved detail shows by its plain name and source; the value and the code name never show", () => {
  const html = view(rows);
  assert.match(html, /<h2 id="saved-h">saved details<\/h2>/);
  assert.match(html, /<th scope="row">PAN<\/th><td class="readout">you<\/td>/);
  assert.match(html, /<th scope="row">GSTIN<\/th><td class="readout">a file<\/td>/);
  assert.equal((html.match(/••••••/g) ?? []).length, 2, "every value is hidden");
  assert.doesNotMatch(html, /profile\.pan|session\.pan|file\.gst_cert/, "no code names on screen");
  assert.match(html, /readout wait"><span aria-label="hidden">••••••<\/span> · check it/, "a value that fails its check says so");
});

test("the controls render once per row, with the row", () => {
  const html = view(rows, (r) => `[${r.name}]`);
  assert.equal((html.match(/\[profile\.(pan|gstin)\]/g) ?? []).length, 2);
});

test("no saved detail: one plain line, no table", () => {
  const html = view([]);
  assert.doesNotMatch(html, /<table/);
  assert.match(html, /Nothing saved yet/);
});

test("a password is forgotten here, never changed here", () => {
  assert.ok(canChange("profile.pan"));
  assert.ok(!canChange("profile.password_portal_test"));
});

test("the profile page holds the saved details; actions go through the user's own write path under RLS", () => {
  const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");
  assert.match(page, /<SavedDetails \/>/);
  const actions = readFileSync(new URL("./saved-details-actions.ts", import.meta.url), "utf8");
  assert.match(actions, /^"use server";/);
  assert.match(actions, /withRequestUser\(\(tx, user\) => saveProfileValues\(tx, user,/);
  assert.match(actions, /forgetProfileValue\(tx, user\.id, n\.data\)/);
  assert.doesNotMatch(actions, /readProfileValueForTyping|decrypt/, "settings never opens a value");
});
