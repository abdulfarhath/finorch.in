/** D-165 / U4: the chat header icons (new chat, previous chats) are labelled, have tooltips, and the popover lists chats. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SHELL_TERMS } from "@orchesh/shared";
import { ChatHeaderIconsView, POPOVER_CHATS } from "./ChatHeaderIconsView";

const chats = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, name: `chat ${i}`, waiting: false }));
const view = (open: boolean, pending = false) => renderToStaticMarkup(createElement(ChatHeaderIconsView, {
  open, pending, chats, current: "c1", popId: "pop", onNew: () => {}, onToggle: () => {},
}));

test("two icon buttons, each with an aria-label and the same words as a tooltip; no visible text", () => {
  const html = view(false);
  assert.match(html, new RegExp(`<button type="button" class="chat-head-icon" aria-label="${SHELL_TERMS.newChat}" title="${SHELL_TERMS.newChat}">`));
  assert.match(html, new RegExp(`aria-label="${SHELL_TERMS.previousChats}" title="${SHELL_TERMS.previousChats}"`));
  assert.equal((html.match(/<button/g) ?? []).length, 2);
  // icons only: the svg is the button's only content
  assert.doesNotMatch(html, /<button[^>]*>[^<]+</);
  assert.equal((html.match(/<svg[^>]*aria-hidden="true"/g) ?? []).length, 2);
});

test("previous chats is a disclosure: aria-expanded + aria-controls; the popover is hidden until opened", () => {
  assert.match(view(false), /aria-expanded="false" aria-controls="pop"/);
  assert.match(view(false), /<div id="pop" class="chat-head-pop" hidden="">/);
  assert.match(view(true), /aria-expanded="true" aria-controls="pop"/);
  assert.match(view(true), /<div id="pop" class="chat-head-pop">/);
});

test("the popover lists the recent chats (at most 8), the chat open now marked, then 'all chats'", () => {
  const html = view(true);
  assert.equal((html.match(/href="\/\?chat=/g) ?? []).length, POPOVER_CHATS);
  assert.match(html, /aria-current="page" href="\/\?chat=c1"/);
  assert.ok(html.includes(SHELL_TERMS.allChats));
});

test("new chat is busy while the new chat is being made", () => {
  assert.match(view(false, true), /aria-label="new chat" title="new chat" disabled="" aria-busy="true"/);
});

test("U4: the chat header holds the icons (Chat.tsx)", () => {
  const chat = readFileSync(new URL("../../app/(app)/chat/Chat.tsx", import.meta.url), "utf8");
  assert.match(chat, /<header className="chat-head">[\s\S]*<ChatHeaderIcons chatId=\{chatId\} \/>[\s\S]*<\/header>/);
});
