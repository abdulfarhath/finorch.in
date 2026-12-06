/** D-165 / U2: the chat list beside the menu (and in the chat header popover): links, the chat open now, "all chats". */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SHELL_TERMS } from "@orchesh/shared";
import { ChatsPanel } from "./ChatsPanel";
import { ALL_CHATS_HREF, CHATS_PANEL_ID } from "./nav";

const chats = [
  { id: "a1", name: "msg chinnu on whatsapp" },
  { id: "b2", name: "play husn on youtube" },
];
const view = (props: Parameters<typeof ChatsPanel>[0]) => renderToStaticMarkup(createElement(ChatsPanel, props));

test("a labelled region with the id the chats button controls", () => {
  const html = view({ chats });
  assert.match(html, new RegExp(`<section id="${CHATS_PANEL_ID}" class="chats-panel" aria-labelledby="chats-panel-h">`));
  assert.match(html, /<h2 id="chats-panel-h"[^>]*>chats<\/h2>/);
});

test("one link per chat, opening it on home, then 'all chats'", () => {
  const html = view({ chats });
  assert.match(html, /<a class="chat-mini-row" title="msg chinnu on whatsapp" href="\/\?chat=a1">msg chinnu on whatsapp<\/a>/);
  assert.match(html, /href="\/\?chat=b2"/);
  assert.ok(html.includes(`href="${ALL_CHATS_HREF}">${SHELL_TERMS.allChats}</a>`));
  assert.equal((html.match(/<li>/g) ?? []).length, 3);
});

test("the chat open now is marked with aria-current", () => {
  const html = view({ chats, current: "b2" });
  assert.match(html, /aria-current="page" href="\/\?chat=b2"/);
  assert.equal((html.match(/aria-current/g) ?? []).length, 1);
});

test("no chat yet: one plain line, and 'all chats' still there", () => {
  const html = view({ chats: [] });
  assert.ok(html.includes(SHELL_TERMS.noChats));
  assert.ok(html.includes(SHELL_TERMS.allChats));
});
