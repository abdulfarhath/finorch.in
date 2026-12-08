/**
 * FIND: the pure parts of the skill finder (no database, no model): templates, scores, the decision, the description check.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDescribed } from "./describe-check";
import { MARGIN, decide, scoreDescribed, scorePhrasing, scorePhrasings } from "./score";
import { buildTemplate, matchesExactly, templateIsClean } from "./template";

const V = [{ name: "session.contact", quote: "chinnu" }, { name: "session.message", quote: "hi" }];

test("a template names every value and holds none", () => {
  assert.equal(buildTemplate("msg chinnu hi", V), "msg {contact} {message}");
  assert.equal(buildTemplate("Message Chinnu saying hi on WhatsApp!", V), "message {contact} saying {message} on whatsapp");
});

test("a template that still holds a value is refused (never stored)", () => {
  // The run held the value "chinnu" but the order's quote was not found: the literal word is the value.
  assert.equal(buildTemplate("msg chinnu hi", [{ name: "session.message", quote: "hi" }], ["chinnu"]), null);
  // A slot NAME that holds the value is refused too (R2: "session.chinnu").
  assert.equal(buildTemplate("msg chinnu hi", [{ name: "session.chinnu", quote: "chinnu" }, { name: "session.message", quote: "hi" }]), null);
  // An id-like or long-number word is a value whatever the run held.
  assert.equal(buildTemplate("send 9876543210 hi", [{ name: "session.message", quote: "hi" }]), null);
  assert.equal(buildTemplate("pay ABCDE1234F now", []), null);
  assert.equal(templateIsClean("msg {contact} hello", ["hello"]), false);
  assert.equal(templateIsClean("msg {contact} {message}", ["hello"]), true);
});

test("a template of slots only, or too long, is refused", () => {
  assert.equal(buildTemplate("chinnu hi", V), null);
  assert.equal(buildTemplate(Array.from({ length: 30 }, (_, i) => `w${i}`).join(" "), []), null);
});

test("exact fit: literal words in place, every slot one word or more", () => {
  assert.ok(matchesExactly("msg {contact} {message}", "msg ravi hello there"));
  assert.ok(!matchesExactly("msg {contact} {message}", "message ravi hello"));
  assert.ok(!matchesExactly("{contact} {message}", "ravi hello"), "no literal word, never exact");
});

test("score: exact = 1; the same words with other values stay high; another task stays low", () => {
  const p = { subagentId: "a", template: "message {contact} saying {message} on whatsapp", fit: "same" as const };
  assert.equal(scorePhrasing("message ravi saying how are you on whatsapp", p).score, 1);
  assert.ok(scorePhrasing("please message ravi saying hello on whatsapp", p).score >= 0.85);
  assert.ok(scorePhrasing("search iphone on amazon", p).score < 0.5);
});

test("an 'extends' phrasing never answers by itself (the model reads it)", () => {
  const got = scorePhrasings("msg chinnu hi 10 times", [{ subagentId: "a", template: "msg {contact} {message} 10 times", fit: "extends" }]);
  assert.deepEqual(got, []);
});

test("decision: a clear best hits, a close second asks, a weak best is no answer", () => {
  const s = (id: string, score: number, exact = false) => ({ subagentId: id, score, exact, layer: "phrasing" as const });
  assert.equal(decide([s("a", 0.95), s("b", 0.6)], 0.85).kind, "hit");
  assert.equal(decide([s("a", 0.95), s("b", 0.95 - MARGIN / 2)], 0.85).kind, "ask");
  assert.equal(decide([s("a", 0.7)], 0.85).kind, "none");
  assert.equal(decide([s("a", 1, true), s("b", 0.95)], 0.85).kind, "hit", "an exact template fit answers at once");
  assert.equal(decide([], 0.85).kind, "none");
});

test("description score reads the examples, Hinglish included", () => {
  const d = { subagentId: "a", description: "Sends a WhatsApp message to a contact.", examples: ["whatsapp pe message bhejo", "send a whatsapp message to someone"] };
  assert.ok(scoreDescribed("whatsapp pe message bhejo ravi ko", d) >= 0.8);
  assert.ok(scoreDescribed("pay the gst challan", d) < 0.5);
});

test("describe check: shape, caps, no value, no link", () => {
  const ok = { description: "Sends a message on WhatsApp.", examples: ["send a message", "msg someone", "whatsapp bhejo", "text a contact", "ping a friend"] };
  assert.ok(checkDescribed(ok, ["chinnu"]));
  assert.equal(checkDescribed({ ...ok, description: "Messages chinnu on WhatsApp." }, ["chinnu"]), null, "a value of the run");
  assert.equal(checkDescribed({ ...ok, examples: [...ok.examples, "msg Chinnu Kumar"] }, ["chinnu kumar"]), null);
  assert.equal(checkDescribed({ ...ok, description: "x".repeat(300) }, []), null, "too long");
  assert.equal(checkDescribed({ ...ok, examples: ["a", "b"] }, []), null, "too few examples");
  assert.equal(checkDescribed({ ...ok, examples: [...ok.examples, "see https://x.test"] }, []), null, "a link");
  assert.equal(checkDescribed({ description: 5, examples: [] }, []), null, "shape");
});
