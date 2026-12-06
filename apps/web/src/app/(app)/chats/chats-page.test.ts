/**
 * D-165 (review of lane ui-agents): "all chats" (the chat list beside the menu and the chat header popover) must open
 * one real place that lists every chat: /chats, with a search.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatList } from "../../../components/shell/ChatsPanel";
import { ALL_CHATS_HREF } from "../../../components/shell/nav";
import { filterChats } from "./filter";

const APP = join(import.meta.dirname, "..");

test("the 'all chats' link target is a real page", () => {
  assert.equal(ALL_CHATS_HREF, "/chats");
  assert.ok(existsSync(join(APP, ALL_CHATS_HREF.slice(1), "page.tsx")), `${ALL_CHATS_HREF} has no page.tsx`);
});

test("the page lists every chat (no menu-size limit) and has a search form", () => {
  const page = readFileSync(join(import.meta.dirname, "page.tsx"), "utf8");
  assert.match(page, /chatList\(tx, ALL_CHATS_MAX\)/);
  assert.match(page, /<form role="search" method="get" action="\/chats"/);
  assert.match(page, /<ChatList chats=\{rows\} all=\{false\} \/>/);
});

const chats = [
  { id: "a", name: "msg chinnu on WhatsApp", waiting: false },
  { id: "b", name: "play husn on youtube", waiting: false },
  { id: "c", name: "GSTR-1 Nov", waiting: false },
];

test("search: every word must be in the name, case-blind; empty search shows all", () => {
  assert.deepEqual(filterChats(chats, "").map((c) => c.id), ["a", "b", "c"]);
  assert.deepEqual(filterChats(chats, "  ").map((c) => c.id), ["a", "b", "c"]);
  assert.deepEqual(filterChats(chats, "whatsapp").map((c) => c.id), ["a"]);
  assert.deepEqual(filterChats(chats, "on chinnu").map((c) => c.id), ["a"]);
  assert.deepEqual(filterChats(chats, "gstr nov").map((c) => c.id), ["c"]);
  assert.deepEqual(filterChats(chats, "zoho"), []);
});

test("on the page itself the list has no 'all chats' link to itself", () => {
  const html = renderToStaticMarkup(createElement(ChatList, { chats, all: false }));
  assert.doesNotMatch(html, /all chats/);
  assert.equal((html.match(/href="\/\?chat=/g) ?? []).length, 3);
});

test("a server page can render the list: no event handler without onPick (Next refuses one on a client Link)", () => {
  const src = readFileSync(join(import.meta.dirname, "..", "..", "..", "components", "shell", "ChatsPanel.tsx"), "utf8");
  assert.doesNotMatch(src, /onClick=\{\(\) => onPick\?\./);
  assert.match(src, /onClick=\{onPick \? \(\) => onPick\(href\) : undefined\}/);
});
