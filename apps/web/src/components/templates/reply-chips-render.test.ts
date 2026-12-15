/**
 * Panel feature 1: the reply chips as the chat draws them. Under the newest message only (Chat.tsx gives LatestOk =
 * newest && nothing on its way && the order box is empty), the agent's own chips first, never on a card with its own
 * buttons or on a question about a stop-list act; a stored card with bad chips is refused (protocol).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseTemplate } from "./parse";
import { REGISTRY } from "./registry";
import { LatestOk } from "./ui";

const noop = () => {};
const render = (data: unknown, latest: boolean) =>
  renderToStaticMarkup(createElement(LatestOk.Provider, { value: latest }, REGISTRY.text.versions[1]!.render(data, noop)!));
const chipsOf = (h: string) => [...h.matchAll(/<button type="button" class="tpl-chip">([^<]*)<\/button>/g)].map((m) => m[1]);

test("the agent's chips show under the newest message, with \"Or type your answer.\"", () => {
  const h = render({ markdown: "I found two chats. Which one?", chips: ["Chinnu", "Chinnu Work"] }, true);
  assert.deepEqual(chipsOf(h), ["Chinnu", "Chinnu Work"]);
  assert.match(h, /<span class="tpl-chips__or">Or type your answer\.<\/span>/);
});

test("hidden on an older message and while the user types (LatestOk false)", () => {
  assert.deepEqual(chipsOf(render({ markdown: "Which one?", chips: ["Chinnu", "Chinnu Work"] }, false)), []);
});

test("the agent's chips win over the question's own options", () => {
  assert.deepEqual(chipsOf(render({ markdown: "Which app: WhatsApp or Telegram?", chips: ["Signal"] }, true)), ["Signal"]);
  assert.deepEqual(chipsOf(render({ markdown: "Which app: WhatsApp or Telegram?" }, true)), ["WhatsApp", "Telegram"]);
});

test("no chips on a question about a final submit or a payment, even when the card holds some", () => {
  assert.deepEqual(chipsOf(render({ markdown: "Should I submit the return now?", chips: ["Yes", "No"] }, true)), []);
  assert.deepEqual(chipsOf(render({ markdown: "Should I pay the fee now?" }, true)), []);
});

test("a card with its own buttons keeps them and shows no chips", () => {
  const h = render({ markdown: "Keep this rule?", chips: ["Yes"], memory: { memoryId: "m1", ask: "keep" } }, true);
  assert.deepEqual(chipsOf(h), []);
});

test("protocol: a stored text card with more than 3 chips, a long chip or a stop-list chip is refused", () => {
  const ok = parseTemplate({ t: "text", v: 1, data: { markdown: "Which one?", chips: ["A", "B", "C"] } });
  assert.equal(ok.ok, true);
  for (const chips of [["A", "B", "C", "D"], ["x".repeat(25)], ["Pay now"], ["Submit it"], []]) {
    assert.equal(parseTemplate({ t: "text", v: 1, data: { markdown: "Which one?", chips } }).ok, false, JSON.stringify(chips));
  }
  assert.equal(parseTemplate({ t: "text", v: 1, data: { markdown: "Which one?", chips: ["A"] } }, { from: "ai" }).ok, false, "never from the AI's own card");
});
