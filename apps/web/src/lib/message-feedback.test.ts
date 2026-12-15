import { strict as assert } from "node:assert";
import { test } from "node:test";
import { REACTION_TERMS } from "@orchesh/shared";
import { askCard, react, takeFeedbackNote, type NoteDeps, type ReactDeps, type SavedReaction } from "./message-feedback";

const MSG = "11111111-1111-4111-8111-111111111111";
const CHAT = "22222222-2222-4222-8222-222222222222";

function reactFakes(saved: Omit<SavedReaction, "chatId" | "id" | "markdown"> & { markdown?: string }) {
  const log: string[] = [];
  const posted: { chatId: string; card: unknown; id: string }[] = [];
  const deps: ReactDeps = {
    save: async (r) => {
      log.push(`save:${r.vote}`);
      return { id: "row1", chatId: CHAT, markdown: "Which chat should I open for the return?", ...saved };
    },
    post: async (chatId, card, id) => {
      log.push("post");
      posted.push({ chatId, card, id });
    },
    setAsk: async (rowId, askId) => {
      log.push(`setAsk:${rowId}:${askId === posted[0]?.id}`);
    },
  };
  return { deps, log, posted };
}

test("👍 keeps only the reaction: no reply, no question", async () => {
  const f = reactFakes({ vote: "up", before: null });
  const out = await react({ messageId: MSG, vote: "up" }, f.deps);
  assert.deepEqual(out, { vote: "up", asked: false, chatId: CHAT });
  assert.deepEqual(f.log, ["save:up"]);
});

test("a new 👎 posts one question naming the message and points the row at it", async () => {
  const f = reactFakes({ vote: "down", before: null });
  const out = await react({ messageId: MSG, vote: "down" }, f.deps);
  assert.equal(out.asked, true);
  assert.deepEqual(f.log, ["save:down", "post", "setAsk:row1:true"]);
  const card = f.posted[0]?.card as { t: string; data: { markdown: string; feedbackAsk: { messageId: string } } };
  assert.equal(card.t, "text");
  assert.equal(card.data.markdown, REACTION_TERMS.ask("Which chat should I open for the return?"));
  assert.equal(card.data.feedbackAsk.messageId, MSG);
});

test("a second 👎 on the same message asks nothing new; up after down asks nothing", async () => {
  const again = reactFakes({ vote: "down", before: "down" });
  assert.equal((await react({ messageId: MSG, vote: "down" }, again.deps)).asked, false);
  assert.deepEqual(again.log, ["save:down"]);
  const up = reactFakes({ vote: "up", before: "down" });
  assert.equal((await react({ messageId: MSG, vote: "up" }, up.deps)).asked, false);
});

test("react refuses a bad payload before touching the DB (never an approve or any other verb)", async () => {
  const f = reactFakes({ vote: "up", before: null });
  for (const bad of [{ messageId: MSG, vote: "approve" }, { messageId: "nope", vote: "up" }, { messageId: MSG, vote: "up", approve: true }]) {
    await assert.rejects(react(bad, f.deps));
  }
  assert.deepEqual(f.log, []);
});

test("askCard falls back to a plain question when the message has no words to quote", () => {
  const c = askCard(MSG, "   ") as { data: { markdown: string } };
  assert.equal(c.data.markdown, REACTION_TERMS.askThis);
});

function noteFakes(open: { id: string } | null, saveOk = true) {
  const log: string[] = [];
  const deps: NoteDeps = {
    open: async () => open,
    save: async (id, note) => {
      log.push(`save:${id}:${note}`);
      return saveOk;
    },
    appendUser: async (t) => void log.push(`user:${t}`),
    reply: async (t) => void log.push(`reply:${t}`),
    setAsk: async (id) => void log.push(`setAsk:${id}`),
  };
  return { deps, log };
}

test("the answer after a 👎 question is saved as the note and answered with one line", async () => {
  const f = noteFakes({ id: "row1" });
  const out = await takeFeedbackNote("  Be shorter please ", f.deps);
  assert.equal(out, REACTION_TERMS.saved);
  assert.deepEqual(f.log, ["save:row1:Be shorter please", "user:Be shorter please", `reply:${REACTION_TERMS.saved}`]);
});

test("no open question: the words go on as usual (null, nothing written)", async () => {
  const f = noteFakes(null);
  assert.equal(await takeFeedbackNote("submit it", f.deps), null);
  assert.deepEqual(f.log, []);
});

test("a note with personal data is not kept; the question stays open", async () => {
  const f = noteFakes({ id: "row1" });
  const out = await takeFeedbackNote("my PAN is ABCDE1234F", f.deps);
  assert.equal(out, REACTION_TERMS.notKept);
  assert.ok(!f.log.some((l) => l.includes("ABCDE1234F")), "the words are not stored anywhere");
  assert.deepEqual(f.log, [`user:${REACTION_TERMS.notKeptMark}`, `reply:${REACTION_TERMS.notKept}`, "setAsk:row1"]);
});

test("a note already saved (race) is not taken again: the words go on as usual", async () => {
  const f = noteFakes({ id: "row1" }, false);
  assert.equal(await takeFeedbackNote("shorter", f.deps), null);
  assert.deepEqual(f.log, ["save:row1:shorter"]);
});
