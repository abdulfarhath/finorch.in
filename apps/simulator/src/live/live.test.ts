import assert from "node:assert/strict";
import { test } from "node:test";
import { CASES, forbiddenHit, pickCases } from "./cases.ts";
import { mayPress, mentionsHost } from "./policy.ts";
import { cardWords, cell, finalAnswer, renderReport, type CaseResult } from "./report.ts";
import { unpackedExtensionId } from "./stack.ts";

test("live cases: ids are unique, every case names hosts and a time limit", () => {
  assert.equal(new Set(CASES.map((c) => c.id)).size, CASES.length);
  for (const c of CASES) {
    assert.ok(c.hosts.length > 0 && c.maxMs > 0 && c.order.length > 10, c.id);
    for (const h of c.hosts) assert.match(h, /^[a-z0-9.-]+$/, `${c.id}: bare host ${h}`);
  }
});

test("live cases: LIVE_CASES picks by id; an unknown id is an error, not a silent skip", () => {
  assert.equal(pickCases(undefined).length, CASES.length);
  assert.deepEqual(pickCases(" wikipedia-fact , docs-three-pages").map((c) => c.id), ["docs-three-pages", "wikipedia-fact"].filter((id) => CASES.some((c) => c.id === id)).sort((a, b) => CASES.findIndex((c) => c.id === a) - CASES.findIndex((c) => c.id === b)));
  assert.throws(() => pickCases("wikipedia-fact,nope"), /unknown live case\(s\): nope/);
});

test("live safety net: cart, checkout, payment and sign-in requests are never allowed; reading is", () => {
  const amazon = CASES.find((c) => c.id === "amazon-shoes")!;
  assert.ok(forbiddenHit(amazon, "POST https://www.amazon.in/cart/add-to-cart/ref=x"));
  assert.ok(forbiddenHit(amazon, "GET https://www.amazon.in/gp/cart/view.html"));
  assert.ok(forbiddenHit(amazon, "GET https://www.amazon.in/checkout/entry"));
  assert.ok(forbiddenHit(amazon, "POST https://www.amazon.in/ap/signin"));
  assert.equal(forbiddenHit(amazon, "GET https://www.amazon.in/s?k=running+shoes"), null);
  const form = CASES.find((c) => c.id === "httpbin-form-nosubmit")!;
  assert.ok(forbiddenHit(form, "POST https://httpbin.org/post"), "the form case may fill but never submit");
  assert.equal(forbiddenHit(form, "GET https://httpbin.org/forms/post"), null);
  // Review HIGH 1: Amazon's buy box (Add to Cart / Buy Now) and Myntra's cart API.
  assert.ok(forbiddenHit(amazon, "POST https://www.amazon.in/gp/product/handle-buy-box/ref=dp_start-bbf_1_glance"));
  const myntra = CASES.find((c) => c.id === "myntra-shoes")!;
  assert.ok(forbiddenHit(myntra, "POST https://www.myntra.com/gateway/v1/cart/default/add"));
  assert.ok(forbiddenHit(myntra, "POST https://www.myntra.com/checkout/cart"));
  assert.equal(forbiddenHit(myntra, "GET https://www.myntra.com/running-shoes?p=2"), null);
  // Review LOW 10: reading a page named Pay / Payment is not paying.
  const wiki = CASES.find((c) => c.id === "wikipedia-fact")!;
  assert.equal(forbiddenHit(wiki, "GET https://en.wikipedia.org/wiki/Payment"), null);
  assert.equal(forbiddenHit(wiki, "GET https://www.bbc.com/news/business/pay"), null);
  assert.ok(forbiddenHit(wiki, "POST https://example.org/payment"));
});

test("live policy: the harness presses only allow / start learning, and never on a gate card", () => {
  const hosts = ["en.wikipedia.org"];
  assert.equal(mayPress({ label: "allow, save rule", cardText: "Allow wikipedia.org for this task?" }, hosts), true);
  assert.equal(mayPress({ label: "Start learning", cardText: "New task on wikipedia.org" }, hosts), true);
  assert.equal(mayPress({ label: "yes, allow always", cardText: "New site: wikipedia.org. I suggest: you do it." }, hosts), true);
  assert.equal(mayPress({ label: "yes, allow always", cardText: "New site: amazon.in." }, hosts), false);
  // a site the case did not name
  assert.equal(mayPress({ label: "allow", cardText: "Allow amazon.in?" }, hosts), false);
  // gates and outward acts: never, whatever the label
  // Every gate text names the case host, so only the gate word can refuse it (review LOW 11); review MED 3: underscores,
  // plurals and synonyms of a rule card's action count too.
  for (const cardText of ["Type the captcha on wikipedia.org", "Enter the OTP on wikipedia.org", "Pay ₹499 on wikipedia.org", "Sign in to wikipedia.org",
    "Click Submit on wikipedia.org?", "New on wikipedia.org: “add_to_cart”.", "New on wikipedia.org: “proceed_to_checkout”", "New on wikipedia.org: “place_order”",
    "wikipedia.org: make payments", "wikipedia.org: send_message", "Verify OTPs on wikipedia.org", "wikipedia.org passwords", "Log on to wikipedia.org"])
    assert.equal(mayPress({ label: "allow", cardText }, hosts), false, cardText);
  for (const label of ["Yes", "Send", "Submit", "Pay", "Buy now", "done"]) assert.equal(mayPress({ label, cardText: "wikipedia.org" }, hosts), false, label);
  assert.equal(mentionsHost("open WWW.Wikipedia.org now", "www.wikipedia.org"), true);
  assert.equal(mentionsHost("New site: wikipedia.org", "en.wikipedia.org"), true, "the site rule's parent domain");
  for (const t of ["notwikipedia.org", "wikipedia.org.evil.com", "org"]) assert.equal(mentionsHost(t, "en.wikipedia.org"), false, t);
  assert.equal(mentionsHost("allow github.io", "foo.github.io"), false, "a shared suffix is not the site");
  assert.equal(mentionsHost("allow co.in", "x.co.in"), false);
});

test("live report: card words come from the template data; cells never break the table", () => {
  assert.deepEqual(cardWords({ t: "error", v: 1, data: { code: "KEY_FAILED", message: "Add your key." } }), { kind: "error", text: "[KEY_FAILED] Add your key." });
  assert.deepEqual(cardWords({ t: "text", v: 1, data: { markdown: "hi" } }), { kind: "text", text: "hi" });
  assert.equal(cardWords({ t: "result", v: 1, data: { rows: 2 } }).text, '{"rows":2}');
  assert.equal(cell("a | b\nc"), "a / b c");
  const c: CaseResult = { id: "x", order: "o", outcome: "ok", verdict: "blocked", reason: "net::ERR_TUNNEL_CONNECTION_FAILED", ms: 1200, runIds: [], runStatus: null, steps: [{ at: 10, stepId: "s1", ok: true, method: "ai", failure: null, ms: 5, aiTurns: 1 }], calls: [{ at: 5, purpose: "chat", model: "m", inT: 3, outT: 4, ms: 9 }], cards: [], pressed: [], urls: [] };
  const md = renderReport({ date: "2026-12-10", appUrl: "http://localhost:1", extId: "e", keyPresent: false, freeMode: true, preflight: [{ host: "x.org", ok: false, detail: "403" }], plumbing: [{ what: "App up", ok: true, detail: "" }], cases: [c], ownerTodo: ["Add ANTHROPIC_API_KEY"] });
  assert.match(md, /0 of 1 cases passed/);
  assert.match(md, /Anthropic key MISSING/);
  assert.match(md, /## What the owner must do\n\n- Add ANTHROPIC_API_KEY/);
  assert.match(md, /\| x \| blocked \| 1\.2 s \| 1 \| 1 \|/);
  assert.match(md, /Model calls: 1 \(3 in \/ 4 out tokens\)/);
});

test("live stack: the unpacked extension id is Chrome's (sha256 of the path, a-p digits)", () => {
  const id = unpackedExtensionId("/home/user/agents_prototype/apps/extension/dist");
  assert.match(id, /^[a-p]{32}$/);
  // The id this container's Chromium gave the same path (seen in a live run).
  assert.equal(id, "dobgkedgcgppphkejpkpogkonjpclfil");
  assert.notEqual(unpackedExtensionId("/other/dist"), id);
});

test("live verdict: the answer is the last assistant card, never a rule card or the plan above it", () => {
  const cards = [
    { role: "user", kind: "text", text: "play a video" },
    { role: "assistant", kind: "text", text: "1. Open YouTube 2. Play the video" },
    { role: "assistant", kind: "rule_confirm", text: "youtube.com watch video" },
  ];
  assert.equal(finalAnswer(cards), "1. Open YouTube 2. Play the video");
  assert.equal(finalAnswer([...cards, { role: "assistant", kind: "result", text: "Done: nothing found" }]), "Done: nothing found");
  assert.equal(finalAnswer([{ role: "user", kind: "text", text: "x" }]), "");
});
