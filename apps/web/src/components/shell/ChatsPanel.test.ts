/** D-165 / U2: the chat list beside the menu (and in the chat header popover): links, the chat open now, "all chats". */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SHELL_TERMS } from "@orchesh/shared";
import { ChatsPanel, anyWaiting } from "./ChatsPanel";
import { ALL_CHATS_HREF, CHATS_PANEL_ID } from "./nav";

const chats = [
  { id: "a1", name: "msg chinnu on whatsapp", waiting: false },
  { id: "b2", name: "play husn on youtube", waiting: false },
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

// D-rev18 (3): the your-turn count is gone, so a chat whose run waits for the user shows a small dot with words.
test("D-rev18: a chat that waits for you has a dot with an aria-label; the others have none", () => {
  const html = view({ chats: [chats[0]!, { ...chats[1]!, waiting: true }] });
  assert.equal((html.match(/class="chat-mini-dot"/g) ?? []).length, 1);
  assert.match(html, new RegExp(`href="/\\?chat=b2">play husn on youtube<span class="chat-mini-dot" role="img" aria-label="${SHELL_TERMS.waitsForYou}"></span></a>`));
});

test("D-rev18: the chats rail icon shows a dot when any chat waits", () => {
  assert.equal(anyWaiting(chats), false);
  assert.equal(anyWaiting([...chats, { id: "c", name: "x", waiting: true }]), true);
  const nav = readFileSync(new URL("./SideNav.tsx", import.meta.url), "utf8");
  assert.match(nav, /anyWaiting\(data\.chats\) && <span className="snav-dot" role="img" aria-label=\{T\.chatWaits\} \/>/);
});
