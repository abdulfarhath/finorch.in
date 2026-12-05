/**
 * M6 E3 + E4 (owner, 6 Dec 2026): no "stop it and do my new order" / "new task" guessing UI in a chat; one open run at
 * a time per user. A first or next order while ANOTHER chat's run works gets a small card in THIS chat:
 * "Your other chat is still working: <name>." with [go to it] and [stop it]. The other chat is not changed.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { zTemplateAction } from "../components/templates/actions";
import { parseTemplate } from "../components/templates/parse";
import { Text } from "../components/templates/renderers/data";
import type { TextData } from "../components/templates/schemas";
import { OTHER_CHAT_GO, OTHER_CHAT_STOP, otherChatCard, otherChatWords, replyOtherChat } from "./other-chat";

const RUN = "0190a000-0000-7000-8000-000000000101";
const THIS_CHAT = "0190a000-0000-7000-8000-000000000201";
const OTHER_CHAT = "0190a000-0000-7000-8000-000000000202";

test("E3: no card schema accepts newOrder or newTask", () => {
  const bad = [
    { markdown: "x", newOrder: { runId: RUN, taskText: "search chinnu" } },
    { markdown: "x", newTask: true },
  ];
  for (const data of bad) assert.equal(parseTemplate({ t: "text", v: 1, data }).ok, false, JSON.stringify(data));
  assert.equal(parseTemplate({ t: "text", v: 1, data: { markdown: "x" } }).ok, true);
});

test("E3: the stop_and_order and new_task actions are gone", () => {
  assert.equal(zTemplateAction.safeParse({ type: "stop_and_order", runId: RUN, taskText: "x" }).success, false);
  assert.equal(zTemplateAction.safeParse({ type: "new_task" }).success, false);
});

test("E4: the other-chat card names the run and has [go to it] and [stop it]; it parses as a text card", () => {
  const card = otherChatCard({ runId: RUN, chatId: OTHER_CHAT, name: "send hi to chinnu" }, "search amazon for shoes");
  const p = parseTemplate(card);
  assert.ok(p.ok);
  const data = card.data as TextData;
  assert.equal(data.markdown, otherChatWords("send hi to chinnu"));
  assert.equal(data.markdown, "Your other chat is still working: send hi to chinnu.");
  const html = renderToStaticMarkup(createElement(Text, { data, onAction: () => {} }));
  assert.ok(html.includes(OTHER_CHAT_GO) && html.includes(OTHER_CHAT_STOP), html);
  assert.ok(!/new order|new task/i.test(html), "no guessing words");
  // [go to it] opens that chat; [stop it] stops only that run, then starts this order here.
  assert.ok(zTemplateAction.safeParse({ type: "open_chat", chatId: OTHER_CHAT }).success);
  assert.ok(zTemplateAction.safeParse({ type: "stop_other", runId: RUN, taskText: "search amazon for shoes" }).success);
});

test("E4: a run with no chat (started outside a chat) still gets the card; [go to it] opens the run", () => {
  const card = otherChatCard({ runId: RUN, chatId: null, name: "run 7" }, "x");
  assert.ok(parseTemplate(card).ok);
  assert.equal((card.data as TextData).otherChat?.chatId, undefined);
});

test("E4: the busy reply is written to THIS chat only; the other chat gets nothing", async () => {
  const writes: { chatId: string; role: string; order: boolean }[] = [];
  await replyOtherChat(
    async (chatId, role, _card, order) => { writes.push({ chatId, role, order }); },
    THIS_CHAT, { runId: RUN, chatId: OTHER_CHAT, name: "send hi" }, "search amazon", { first: true },
  );
  assert.deepEqual(writes.map((w) => w.chatId), [THIS_CHAT, THIS_CHAT]);
  assert.deepEqual(writes.map((w) => w.role), ["user", "assistant"]);
  assert.equal(writes[0]!.order, true, "the first order of a chat keeps its order mark");
  assert.ok(!writes.some((w) => w.chatId === OTHER_CHAT));
});
