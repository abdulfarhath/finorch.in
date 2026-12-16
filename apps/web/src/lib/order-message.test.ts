// 9 Dec (owner live test, order "text hi to chinnu on whatsapp"): the AI's answers are checked by code; no word list
// picks which value takes which piece of the order. (messageFromOrder and its word sets are gone.)
import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptAnswers, keepProposals, namesAttachedFile, orderHidKind } from "./order-values";
import { typedValues } from "./brain/context";

const ITEMS = [
  { name: "session.contact", label: "Contact name to message" },
  { name: "session.message", label: "Message to send" },
];
const ORDER = "text hi to chinnu on whatsapp";
const pairs = (r: { name: string; quote: string }[]) => r.map((g) => [g.name, g.quote]);

test("the value label's word message never decides the slot; the AI's answers do", () => {
  const got = acceptAnswers(ORDER, ITEMS, [
    { name: "session.contact", quote: "chinnu", role: "person" },
    { name: "session.message", quote: "hi", role: "message" },
  ]);
  assert.deepEqual(pairs(got), [["session.contact", "chinnu"], ["session.message", "hi"]]);
});

test("a person value never takes the message's place, whatever role the AI gave it", () => {
  for (const role of ["person", "other"] as const) {
    const got = acceptAnswers(ORDER, ITEMS, [
      { name: "session.contact", quote: "hi", role },
      { name: "session.message", quote: "hi", role: "message" },
    ]);
    assert.deepEqual(pairs(got), [["session.message", "hi"]], `contact dropped (role ${role})`);
  }
  // The AI says only the wrong thing: the contact is "hi" and nothing says message: still the one place is not given twice.
  assert.deepEqual(pairs(acceptAnswers(ORDER, ITEMS, [{ name: "session.contact", quote: "hi", role: "person" }])), [["session.contact", "hi"]]);
});

test("one piece of the order never fills two values, but the same word at two places can", () => {
  const dup = acceptAnswers(ORDER, ITEMS, [{ name: "session.contact", quote: "chinnu", role: "person" }, { name: "session.message", quote: "chinnu", role: "other" }]);
  assert.equal(dup.length, 1);
  const two = acceptAnswers("text hi to hi on whatsapp", ITEMS, [
    { name: "session.contact", quote: "hi", role: "person" }, { name: "session.message", quote: "hi", role: "message" },
  ]);
  assert.deepEqual(pairs(two), [["session.contact", "hi"], ["session.message", "hi"]]);
  const mail = acceptAnswers("email ravi subject hi body hi", [{ name: "session.subject", label: "Subject" }, { name: "session.body", label: "Body" }], [
    { name: "session.subject", quote: "hi", role: "other" }, { name: "session.body", quote: "hi", role: "message" },
  ]);
  assert.equal(mail.length, 2);
});

test("a person answer that is also the pattern's guess is kept: 'send ravi message hi on whatsapp'", () => {
  const got = acceptAnswers("send ravi message hi on whatsapp", ITEMS, [
    { name: "session.contact", quote: "ravi", role: "person" }, { name: "session.message", quote: "hi", role: "message" },
  ]);
  assert.deepEqual(pairs(got), [["session.contact", "ravi"], ["session.message", "hi"]]);
});

test("a quote that is not in the order is dropped", () => {
  assert.deepEqual(acceptAnswers(ORDER, ITEMS, [{ name: "session.contact", quote: "ravi", role: "person" }]), []);
});

test("regression: the same word at two places fills both values (the old equal-text dedupe dropped the second)", () => {
  const order = "text hi to hi on whatsapp";
  const got = acceptAnswers(order, ITEMS, [{ name: "session.contact", quote: "hi", role: "person" }, { name: "session.message", quote: "hi", role: "message" }]);
  assert.deepEqual(pairs(got), [["session.contact", "hi"], ["session.message", "hi"]], "two places, two values");
  const mail = acceptAnswers("email ravi subject hi body hi", [{ name: "session.subject", label: "Subject" }, { name: "session.body", label: "Body" }], [
    { name: "session.subject", quote: "hi", role: "other" }, { name: "session.body", quote: "hi", role: "message" },
  ]);
  assert.equal(mail.length, 2, "subject and body both fill");
});

// Owner 15 Dec ("send hi to <person> on whatsapp" typed "hi" into the contact search): the values proposed up front
// follow the same rule. keepProposals returns the indexes kept.
test("a proposed contact on the message's one place is dropped; the message keeps it", () => {
  const order = "send hi to chinnu on whatsapp";
  assert.deepEqual([...keepProposals(order, [{ quote: "hi", role: "person" }, { quote: "hi", role: "message" }])], [1]);
  assert.deepEqual([...keepProposals(order, [{ quote: "hi", role: "other" }, { quote: "hi", role: "message" }])], [1]);
  assert.deepEqual([...keepProposals(order, [{ quote: "chinnu", role: "person" }, { quote: "hi", role: "message" }])].sort(), [0, 1]);
});

test("proposals: the same word at two places fills both; one role may share a place; a lone person stays", () => {
  assert.equal(keepProposals("send hi to hi on whatsapp", [{ quote: "hi", role: "person" }, { quote: "hi", role: "message" }]).size, 2);
  assert.equal(keepProposals("play despacito on youtube", [{ quote: "despacito", role: "other" }, { quote: "despacito", role: "other" }]).size, 2);
  // Code cannot tell that "hi" is no person when nothing else claims it (the AI's role decides; the correction path fixes it).
  assert.deepEqual([...keepProposals("message chinnu saying hi", [{ quote: "hi", role: "person" }])], [0]);
  // "hi" inside "chinnu" is not a place of its own: the whole word wins.
  assert.deepEqual([...keepProposals("text chinnu hi", [{ quote: "hi", role: "person" }, { quote: "hi", role: "message" }])], [1]);
});

test("R2: a value name that is its own value is never filled; a kind word that is part of the value is", async () => {
  const { nameIsValue } = await import("./order-values");
  assert.equal(nameIsValue("session.chinnu", "chinnu"), true, "from a plan item 'Search chinnu'");
  assert.equal(nameIsValue("session.chinnu_kumar", "Chinnu Kumar"), true);
  assert.equal(nameIsValue("session.song", "husn song"), false, "the kind, not the value");
  assert.equal(nameIsValue("session.contact", "chinnu"), false);
});

// Live run 5 (demoqa-text-l3, msg-send-l3): the order named an email the chat does not keep (not claimed as the user's own:
// D-rev10), so the run had none of its own and typed the user's PROFILE email (canary1@example.invalid) in its place;
// demoqa refused it and the run stalled. A kind the order hid is asked for, never filled from the profile.
test("an email the order named but the chat hid is never replaced by the profile's own email", () => {
  const goal = typedValues("demoqa textbox Test User test.user@example.com submit").render([]).forBrain;
  assert.equal(goal, "demoqa textbox Test User [hidden email] submit", "the run's goal holds the kind, never the value");
  assert.equal(orderHidKind(goal, "session.email"), true);
  assert.equal(orderHidKind(goal, "session.contact_email"), true, "the kind is the validator, whatever the name");
  assert.equal(orderHidKind(goal, "session.full_name"), false);
  assert.equal(orderHidKind(goal, "session.mobile"), false, "another kind keeps the profile fallback");
  const phone = typedValues("call 9876543210 on demoqa").render([]).forBrain;
  assert.equal(orderHidKind(phone, "session.phone"), true, "phone and mobile are one kind");
  // An email the user claims as their own is kept as a value (not hidden): the profile rule does not apply.
  const mine = typedValues("use my email a.user@example.com on demoqa");
  assert.equal(orderHidKind(mine.render(mine.found.map((f) => f.name)).forBrain, "session.email"), false);
  assert.equal(orderHidKind("demoqa textbox Test User submit", "session.email"), false, "no email in the order: the profile's may be used");
});

// D-order7: "email test.user@example.com" in the order is kept for its run as [session.email]; that name is the run's own value,
// and ANOTHER name of the email kind is still asked, never filled from the profile.
test("D-order7: an email the order kept for its run: its own name is the run's value; another email name never takes the profile's", () => {
  const t = typedValues("on demoqa text box fill name Test User, email test.user@example.com, and submit");
  const goal = t.render(t.found.map((f) => f.name)).forBrain;
  assert.match(goal, /email \[session\.email\]/);
  assert.equal(orderHidKind(goal, "session.email"), false, "the tag's own name: the run's value");
  assert.equal(orderHidKind(goal, "session.contact_email"), true, "another email name: asked, never the profile's");
  assert.equal(orderHidKind(goal, "session.mobile"), false, "another kind keeps the profile fallback");
});

// Live run 8 (demoqa-text-l3): the run's goal is the router's words; they lost "[hidden email]" and the profile's email was
// typed. With the tags put back (route-pick withOrderTags) the run reads the order's email (or its hidden kind) again.
test("D-order8: the router's goal keeps the order's tags, so the profile's email never stands in for the order's", async () => {
  const { withOrderTags } = await import("./route-pick");
  const words = 'On DemoQA Text Box, fill Full Name "Test User" and the given email, then click Submit';
  assert.equal(orderHidKind(words, "session.email"), false, "the live failure: the words alone hid nothing");
  const t = typedValues("demoqa textbox Test User test.user@example.com submit");
  const kept = withOrderTags(words, t.render(t.found.map((f) => f.name)).forBrain);
  assert.match(kept, /\[session\.email\]/);
  assert.equal(orderHidKind(kept, "session.email"), false, "the tag's own name: the run's value");
  assert.equal(orderHidKind(kept, "session.recipient_email"), true, "another email name: never the profile's");
  const hid = withOrderTags(words, typedValues("demoqa textbox Test User a@x.in or b@y.in submit").render([]).forBrain);
  assert.equal(orderHidKind(hid, "session.email"), true, "two emails hidden: asked, never the profile's");
});

// D-order8 bench (live:r8): "give [session.email]" in the masked order read as the site "session.email" (".email" is a TLD)
// and got its own new-site rule card. A value tag is a name, never a host.
test("D-order8: a value tag in the masked order is never a site", async () => {
  const { extractHosts } = await import("./site-check");
  assert.deepEqual(extractHosts("message chinnu saying hi on whatsapp and give [session.email]"), []);
  assert.deepEqual(extractHosts("demoqa.com textbox Test User [session.email] and [session.mobile] [file.gst_cert] submit"), ["demoqa.com"]);
  assert.deepEqual(extractHosts("open https://demoqa.com/text-box for [session.email]"), ["demoqa.com"]);
  assert.deepEqual(extractHosts("session.example.com is the site"), ["session.example.com"], "a bare host that starts with 'session' is still a host");
});

// Live run 8 (ae-contact-l1): "attach the file I attached (finorch-test-upload.png)" saved the file's name as a text value, and R2
// then hid the attached file from the AI (its name held a value of the user): the run asked for the file it had.
test("live run 8: a quote that is an attached file's name (with or without its extension) is never an order value", () => {
  const files = ["finorch-test-upload.png"];
  assert.equal(namesAttachedFile("finorch-test-upload.png", files), true);
  assert.equal(namesAttachedFile("  Finorch-Test-Upload.PNG ", files), true, "case and spaces ignored");
  assert.equal(namesAttachedFile("finorch-test-upload", files), true, "without its extension");
  assert.equal(namesAttachedFile("Test", files), false, "a word of the name is a value of its own");
  assert.equal(namesAttachedFile("report.pdf", files), false, "another file's name is not the attached one");
  assert.equal(namesAttachedFile("finorch-test-upload.png", []), false, "no file attached");
});

// Live run 13 (msg-send-l1): the goal ended in a cut mark ("Send the message '…") and the small model quoted "…" as the
// message; it was typed and the run said done. A quote with no letter or digit is never a value.
test("live run 13: a quote with no letter or digit (a cut mark) is never a value", () => {
  const order = "Open the text box. Send the message '…";
  assert.deepEqual(acceptAnswers(order, ITEMS, [{ name: "session.message", quote: "…", role: "message" }]), []);
  assert.deepEqual(acceptAnswers("say '...' to chinnu", ITEMS, [{ name: "session.message", quote: "...", role: "message" }]), []);
  assert.deepEqual(pairs(acceptAnswers("send 5 to chinnu", ITEMS, [{ name: "session.message", quote: "5", role: "message" }])), [["session.message", "5"]], "a digit is a value");
});
