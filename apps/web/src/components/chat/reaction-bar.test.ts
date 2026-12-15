/** Panel feature 2: the 👍 / 👎 buttons as the chat draws them, and which agent messages take them. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { REACTION_TERMS } from "@orchesh/shared";
import { ReactionBar, nextVote, takesReaction } from "./reaction-bar";

const draw = (vote: "up" | "down" | null) => renderToStaticMarkup(createElement(ReactionBar, { vote, busy: false, onVote: () => {} }));
const pressed = (h: string) => [...h.matchAll(/aria-label="([^"]+)"[^>]*aria-pressed="true"/g)].map((m) => m[1]);

test("two buttons in a labelled group; the saved vote shows pressed", () => {
  const none = draw(null);
  assert.match(none, new RegExp(`role="group" aria-label="${REACTION_TERMS.group}"`));
  assert.equal((none.match(/<button/g) ?? []).length, 2);
  assert.deepEqual(pressed(none), []);
  assert.deepEqual(pressed(draw("up")), [REACTION_TERMS.up]);
  assert.deepEqual(pressed(draw("down")), [REACTION_TERMS.down]);
});

test("every agent bubble takes a reaction; user messages, step lines and the 👎 question do not", () => {
  assert.equal(takesReaction({ role: "assistant", card: { t: "text", data: { markdown: "Done." } } }), true);
  assert.equal(takesReaction({ role: "assistant", card: { t: "result", data: {} } }), true);
  assert.equal(takesReaction({ role: "user", card: { t: "text", data: { markdown: "hi" } } }), false);
  assert.equal(takesReaction({ role: "assistant", card: { t: "run_progress", data: {} } }), false);
  assert.equal(takesReaction({ role: "assistant", card: { t: "text", data: { markdown: "What should I change?", feedbackAsk: { messageId: "x" } } } }), false);
});

test("the same vote again sends nothing; the other vote switches", () => {
  assert.equal(nextVote("up", "up"), null);
  assert.equal(nextVote(null, "down"), "down");
  assert.equal(nextVote("down", "up"), "up");
});
