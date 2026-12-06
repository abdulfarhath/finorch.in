/** D-156: the connectors page: search, card letters, one card per connector, state as a word, notify only where useful. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CONNECTORS, canConnect, canNotify } from "@orchesh/shared";
import { NAV } from "../../../components/shell/nav";
import { readFileSync } from "node:fs";
import { ConnectorsGrid, markOf, matchConnectors } from "./ConnectorsGrid";

test("search: every word must match; empty search shows all", () => {
  assert.equal(matchConnectors(CONNECTORS, "").length, CONNECTORS.length);
  assert.deepEqual(matchConnectors(CONNECTORS, "tally").map((x) => x.id), ["tally"]);
  assert.ok(matchConnectors(CONNECTORS, "GST partner").every((x) => /gst/i.test(`${x.name} ${x.how}`)));
  assert.ok(matchConnectors(CONNECTORS, "coming soon").every((x) => x.state === "soon"));
  assert.deepEqual(matchConnectors(CONNECTORS, "zzz-nothing"), []);
});

test("card letters: first letters of the first two words", () => {
  assert.equal(markOf("Google Drive"), "GD");
  assert.equal(markOf("TallyPrime"), "T");
  assert.equal(markOf("e-Way Bill"), "EW");
});

test("the page shows every connector once, its state as a word, and notify me only where it helps", () => {
  const html = renderToStaticMarkup(createElement(ConnectorsGrid, { shown: CONNECTORS, on: new Set(["gmail"]), pending: false, onToggle: () => {} }));
  assert.equal((html.match(/class="conn-card well"/g) ?? []).length, CONNECTORS.length);
  assert.equal((html.match(/<button/g) ?? []).length, CONNECTORS.filter(canNotify).length, "no connect button without onConnect");
  assert.match(html, /aria-pressed="true" aria-label="stop the note for Gmail"/);
  assert.match(html, /aria-label="notify me when Slack is ready"/);
  assert.match(html, /<span class="conn-chip is-connected">connected<\/span>/);
  assert.match(renderToStaticMarkup(createElement(ConnectorsGrid, { shown: [], on: new Set<string>(), pending: false, onToggle: () => {} })), /No connector matches/);
});

test("the menu has a connectors row with its own icon", () => {
  const row = NAV.find((n) => n.href === "/connectors");
  assert.ok(row);
  assert.equal(row.label, "connectors");
  // icons.tsx builds JSX when it loads (not runnable here): check its source names the icon
  const icons = readFileSync(new URL("../../../components/shell/icons.tsx", import.meta.url), "utf8");
  assert.match(icons, new RegExp(`\\n  ${row.icon}: <svg`));
});

test("C3a: TallyPrime has ONE button, connect; it shows working, connected or the error in plain words", () => {
  const tally = CONNECTORS.filter((x) => x.id === "tally");
  const draw = (links: Record<string, { at: "idle" | "working" | "ok" | "error"; line?: string }>) =>
    renderToStaticMarkup(createElement(ConnectorsGrid, { shown: tally, on: new Set<string>(), pending: false, onToggle: () => {}, links, onConnect: () => {} }));
  const idle = draw({});
  assert.equal((idle.match(/<button/g) ?? []).length, 1, "one button per card");
  assert.match(idle, /aria-label="connect TallyPrime on this computer"[^>]*>connect<\/button>/);
  assert.match(idle, /<span class="conn-chip is-local">on your computer<\/span>/);
  const working = draw({ tally: { at: "working" } });
  assert.match(working, /disabled=""[^>]*>connecting…<\/button>/);
  assert.match(working, /press allow in it/);
  const ok = draw({ tally: { at: "ok", line: "Connected to TallyPrime. Open companies: 2." } });
  assert.match(ok, /<span class="conn-chip is-connected">connected<\/span>/);
  assert.match(ok, /role="status" class="small muted">Connected to TallyPrime/);
  assert.match(ok, />test again<\/button>/);
  const bad = draw({ tally: { at: "error", line: "Tally is not open." } });
  assert.match(bad, /role="status" class="small conn-err">Tally is not open.<\/span>/);
  assert.match(bad, />connect<\/button>/);
  const all = renderToStaticMarkup(createElement(ConnectorsGrid, { shown: CONNECTORS, on: new Set<string>(), pending: false, onToggle: () => {}, onConnect: () => {} }));
  assert.equal((all.match(/<button/g) ?? []).length, CONNECTORS.filter((x) => canNotify(x) || canConnect(x)).length);
});
