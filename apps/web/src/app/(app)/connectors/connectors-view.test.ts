/** D-156, D-169: the connectors page: app accounts only, search, card letters, one control per card, no notify me. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CONNECTORS } from "@orchesh/shared";
import { NAV } from "../../../components/shell/nav";
import { readFileSync } from "node:fs";
import { ConnectorsGrid, cardControl, markOf, matchConnectors, type LinkState, type LocalLink } from "./ConnectorsGrid";

type GridProps = Parameters<typeof ConnectorsGrid>[0];
const draw = (p: Partial<GridProps> = {}) => renderToStaticMarkup(createElement(ConnectorsGrid, { shown: CONNECTORS, pending: false, ...p }));
/** The cards of the page, by connector id (the HTML of each <li>). */
const cards = (html: string) => Object.fromEntries([...html.matchAll(/<li class="conn-card well" data-id="([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/li>/g)].map((m) => [m[1]!, m[2]!]));
/** The controls of one card: a button, a [connect] link, or the muted "not set up". */
const controls = (card: string) => (card.match(/<button|<a class="btn|class="small muted conn-off"/g) ?? []).length;

test("search: every word must match; empty search shows all", () => {
  assert.equal(matchConnectors(CONNECTORS, "").length, CONNECTORS.length);
  assert.deepEqual(matchConnectors(CONNECTORS, "tally").map((x) => x.id), ["tally"]);
  assert.ok(matchConnectors(CONNECTORS, "team chat").some((x) => x.id === "slack"), "group names match");
  assert.deepEqual(matchConnectors(CONNECTORS, "zzz-nothing"), []);
});

test("D-169: more than 12 cards, so the page keeps its search box", () => {
  assert.ok(CONNECTORS.length > 12);
  const view = readFileSync(new URL("./ConnectorsView.tsx", import.meta.url), "utf8");
  assert.match(view, /type="search"/);
});

test("card letters: first letters of the first two words", () => {
  assert.equal(markOf("Google Drive"), "GD");
  assert.equal(markOf("TallyPrime"), "T");
  assert.equal(markOf("Zoho CRM"), "ZC");
});

test("D-169: every card has a letter, a name, one line and exactly one control; no state chips, no notify me", () => {
  const html = draw({ onConnectLocal: () => {}, mcp: { count: 0, open: false, onToggle: () => {} } });
  const all = cards(html);
  assert.deepEqual(Object.keys(all).sort(), CONNECTORS.map((x) => x.id).sort());
  for (const [id, card] of Object.entries(all)) {
    assert.equal(controls(card), 1, `${id}: one control`);
    assert.match(card, /class="conn-mark"/);
    assert.match(card, /class="conn-name"/);
  }
  assert.doesNotMatch(html, /conn-chip|notify|coming soon|needs a partner|works in your tab/i);
  assert.match(all.gmail!, /class="small muted conn-off">not set up</);
  assert.match(all.mcp!, /<button type="button" id="conn-mcp-toggle" class="btn btn--secondary btn--sm conn-btn" aria-label="connect Custom MCP server" aria-expanded="false" aria-controls="conn-mcp">connect<\/button>/);
  assert.match(renderToStaticMarkup(createElement(ConnectorsGrid, { shown: [], pending: false })), /No connector matches/);
});

test("D-169: the one control follows the state: connected, set up, not set up, local", () => {
  const by = (id: string) => CONNECTORS.find((x) => x.id === id)!;
  const links: Record<string, LinkState> = {
    gmail: { connected: { label: "ca@firm.example", status: "connected" }, ready: true },
    slack: { ready: true },
    outlook: { connected: { label: null, status: "expired" } },
  };
  assert.equal(cardControl(by("gmail"), links.gmail, true), "disconnect");
  assert.equal(cardControl(by("outlook"), links.outlook, true), "disconnect");
  assert.equal(cardControl(by("slack"), links.slack, true), "connect");
  assert.equal(cardControl(by("notion"), undefined, true), "not-set-up");
  assert.equal(cardControl(by("tally"), undefined, true), "local");
  assert.equal(cardControl(by("tally"), undefined, false), "not-set-up", "no local [connect] without the extension call");

  const all = cards(draw({ links, onConnectLocal: () => {} }));
  for (const [id, card] of Object.entries(all)) assert.equal(controls(card), 1, `${id}: one control`);
  assert.match(all.gmail!, /connected as ca@firm\.example/);
  assert.match(all.gmail!, /aria-label="disconnect Gmail"/);
  assert.doesNotMatch(all.gmail!, /not set up|>connect</);
  assert.match(all.slack!, /<a class="btn btn--secondary btn--sm conn-btn" href="\/api\/connect\/slack\/start" aria-label="connect Slack">connect<\/a>/);
  assert.match(all.outlook!, /the link ended: connect again/);
  assert.match(all.outlook!, /aria-label="disconnect Outlook"/);
  assert.match(all.notion!, /not set up/);
});

test("D-169: the Custom MCP card opens its form inline (a disclosure); no standalone panel", () => {
  const mcp = CONNECTORS.filter((x) => x.id === "mcp");
  const panel = createElement("section", { id: "conn-mcp" }, "FORM");
  const closed = draw({ shown: mcp, mcp: { count: 0, open: false, onToggle: () => {} }, mcpPanel: panel });
  assert.match(closed, /aria-expanded="false" aria-controls="conn-mcp">connect</);
  assert.doesNotMatch(closed, /FORM/, "collapsed: no form");
  assert.equal(controls(cards(closed).mcp!), 1);
  const open = draw({ shown: mcp, mcp: { count: 0, open: true, onToggle: () => {} }, mcpPanel: panel });
  assert.match(open, /aria-expanded="true" aria-controls="conn-mcp">connect</);
  assert.match(open, /<\/ul><section id="conn-mcp">FORM<\/section>/, "expanded: the form sits right under the cards of its group");
  const some = draw({ shown: mcp, mcp: { count: 2, open: false, onToggle: () => {} }, mcpPanel: panel });
  assert.match(cards(some).mcp!, /2 servers/);
  assert.match(cards(some).mcp!, /aria-expanded="false" aria-controls="conn-mcp">manage</);
  assert.equal(controls(cards(some).mcp!), 1);
  const page = readFileSync(new URL("./page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(page, /McpPanel/, "the page has no standalone MCP panel");
  const view = readFileSync(new URL("./McpPanel.tsx", import.meta.url), "utf8");
  assert.match(view, /Escape/, "Esc closes the form");
  assert.match(view, /\.focus\(\)/, "focus moves to the link field");
  assert.doesNotMatch(view, /<h2/, "no second heading for the same thing");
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
  const one = (local: Record<string, LocalLink>) => draw({ shown: tally, local, onConnectLocal: () => {} });
  const idle = one({});
  assert.equal((idle.match(/<button/g) ?? []).length, 1, "one button per card");
  assert.match(idle, /aria-label="connect TallyPrime on this computer"[^>]*>connect<\/button>/);
  assert.doesNotMatch(idle, /conn-chip/);
  const working = one({ tally: { at: "working" } });
  assert.match(working, /disabled=""[^>]*>connecting…<\/button>/);
  assert.match(working, /press allow in it/);
  const ok = one({ tally: { at: "ok", line: "Connected to TallyPrime. Open companies: 2." } });
  assert.match(ok, /role="status" class="small muted">Connected to TallyPrime/);
  assert.match(ok, />test again<\/button>/);
  assert.equal((ok.match(/<button/g) ?? []).length, 1);
  const bad = one({ tally: { at: "error", line: "Tally is not open." } });
  assert.match(bad, /role="status" class="small conn-err">Tally is not open.<\/span>/);
  assert.match(bad, />connect<\/button>/);
});

test("D-169: the notify me action is gone from the page and its server actions", () => {
  for (const f of ["./actions.ts", "./ConnectorsView.tsx", "./page.tsx", "./McpPanel.tsx"]) {
    const src = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.doesNotMatch(src, /notify|ConnectorInterest/i, f);
  }
});

test("C4: a custom MCP server shows its tools with allow / ask-first marks; server text is plain text", async () => {
  const { McpServers } = await import("./McpServers");
  const html = renderToStaticMarkup(createElement(McpServers, {
    servers: [{ provider: "mcp:tools.example.com", host: "tools.example.com", status: "connected", tools: [
      { name: "search_ledger", description: "Search <b>it</b>", allowed: true, ask: false },
      { name: "post_entry", description: "", allowed: false, ask: true },
    ] }],
    pending: false, onMark: () => {}, onDisconnect: () => {},
  }));
  assert.match(html, /tools\.example\.com/);
  assert.doesNotMatch(html, /conn-chip/, "no state chips");
  assert.match(html, /aria-label="disconnect tools\.example\.com"/);
  assert.match(html, /aria-label="allow search_ledger" checked=""/);
  assert.match(html, /aria-label="ask me before it runs: post_entry" disabled="" checked=""/, "ask-first cannot change while the tool is not allowed");
  assert.match(html, /Search &lt;b&gt;it&lt;\/b&gt;/, "server text is escaped");
  assert.equal(renderToStaticMarkup(createElement(McpServers, { servers: [], pending: false, onMark: () => {}, onDisconnect: () => {} })), "");
});

test("D-163, D-172: Zoho Books and Zoho CRM say 'not set up' with no button until their keys are set, then [connect], then [disconnect]", () => {
  for (const [id, name] of [["zoho-books", "Zoho Books"], ["zoho-crm", "Zoho CRM"]] as const) {
    const shown = CONNECTORS.filter((x) => x.id === id);
    const card = (links: Record<string, LinkState>) => renderToStaticMarkup(createElement(ConnectorsGrid, { shown, pending: false, links }));
    const off = card({});
    assert.match(off, /class="small muted conn-off">not set up</);
    assert.doesNotMatch(off, /<button|<a /, "no connect without the app keys");
    const ready = card({ [id]: { ready: true } });
    assert.ok(ready.includes(`<a class="btn btn--secondary btn--sm conn-btn" href="/api/connect/${id}/start" aria-label="connect ${name}">connect</a>`));
    assert.doesNotMatch(ready, /not set up/);
    const linked = card({ [id]: { ready: true, connected: { label: null, status: "connected" } } });
    assert.match(linked, /<span class="small muted">connected<\/span>/);
    assert.ok(linked.includes(`aria-label="disconnect ${name}"`));
  }
});
