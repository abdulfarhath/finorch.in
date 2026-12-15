// M10 I5 (a): fill-first on a login page. The AI may type the user name (a session value, never the password) before
// the LOGIN gate opens; once nothing fillable is left, the gate opens as before (R4: the password is the user's).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SnapEl, Snapshot } from "./core.ts";
import { gateKindOfText, gateOfControl, gateOfFacts, livePaymentOnPage, scanGates } from "./gates.ts";

const page = (els: Omit<SnapEl, "id">[]): Snapshot => ({ page_sig: "p", url_path: "/login", text_hashes: [], els: els.map((e, id) => ({ ...e, id })) });
const user = (state: "empty" | "filled"): Omit<SnapEl, "id"> => ({ role: "textbox", label: "User name", state });
const pass: Omit<SnapEl, "id"> = { role: "textbox", label: "Password", secret: true };
const login: Omit<SnapEl, "id"> = { role: "button", label: "Login" };

test("I5 login page with an empty user name: fill first, the user name box is not a gate control", () => {
  const s = page([user("empty"), pass, login]);
  const scan = scanGates(s);
  assert.deepEqual(scan.gates.map((g) => g.kind), ["LOGIN"]);
  assert.equal(scan.fillFirst, true);
  assert.equal(scan.controls.has(0), false, "code may type the user name");
  assert.equal(scan.controls.get(1), "LOGIN", "the password stays the user's");
  assert.equal(scan.controls.get(2), "LOGIN", "the Login button stays the user's");
});

test("I5 login page with the user name filled: the gate opens (no fill-first)", () => {
  const scan = scanGates(page([user("filled"), pass, login]));
  assert.equal(scan.fillFirst, false);
  assert.equal(scan.controls.get(0), "LOGIN");
});

test("I5 login with captcha (GST style): empty user name -> fill first; captcha box stays a control", () => {
  const s = page([user("empty"), pass, { role: "textbox", label: "Type the characters shown in the image", state: "empty" }, login]);
  const scan = scanGates(s);
  assert.equal(scan.fillFirst, true);
  assert.equal(scan.controls.has(0), false);
  assert.equal(scan.controls.get(2), "CAPTCHA");
});

test("I5 a password-only page, or a login page with only a checkbox left, opens the gate at once", () => {
  assert.equal(scanGates(page([pass, login])).fillFirst, false);
  assert.equal(scanGates(page([pass, { role: "checkbox", label: "Remember me", state: "empty" }, login])).fillFirst, false);
});

test("I5 an OTP page is never fill-first, even with an empty ordinary box", () => {
  const scan = scanGates(page([{ role: "textbox", label: "Enter OTP", state: "empty" }, { role: "textbox", label: "Nickname", state: "empty" }, { role: "button", label: "Verify" }]));
  assert.deepEqual(scan.gates.map((g) => g.kind), ["OTP"]);
  assert.equal(scan.fillFirst, false);
});

test("captcha-only page with ordinary fields stays fill-first (unchanged)", () => {
  const scan = scanGates(page([{ role: "textbox", label: "PAN", state: "empty" }, { role: "textbox", label: "Enter captcha", state: "empty" }]));
  assert.equal(scan.fillFirst, true);
});

// ── D-rev11: only a user-name box keeps a login page fill-first ───────────────────────────────────────────────

test("D-rev11 an empty header search box does not hold the LOGIN gate shut", () => {
  const search: Omit<SnapEl, "id"> = { role: "textbox", label: "Search", state: "empty" };
  const s = page([search, { role: "link", label: "Home" }, { role: "heading", label: "Sign in to your account" }, user("filled"), pass, login]);
  const scan = scanGates(s);
  assert.deepEqual(scan.gates.map((g) => g.kind), ["LOGIN"]);
  assert.equal(scan.fillFirst, false, "the gate opens");
});

test("D-rev11 user-name boxes: email / mobile / login labels, a key when there is no label, the box right before the password", () => {
  for (const label of ["Email address", "Mobile number", "Login", "Email or phone"]) {
    const scan = scanGates(page([{ role: "textbox", label, state: "empty" }, pass, login]));
    assert.equal(scan.fillFirst, true, label);
    assert.equal(scan.controls.has(0), false, `${label}: code may type it`);
  }
  const keyed = scanGates(page([{ role: "heading", label: "Welcome" }, { role: "textbox", key: "txtLoginId", state: "empty" }, { role: "link", label: "Forgot?" }, { role: "text", label: "Your secret" }, { role: "checkbox", label: "Remember me" }, pass, login]));
  assert.equal(keyed.fillFirst, true, "keyed box");
  const nextTo = scanGates(page([{ role: "textbox", label: "Customer reference", state: "empty" }, { role: "text", label: "Password" }, pass, login]));
  assert.equal(nextTo.fillFirst, true, "the box right before the password");
  assert.equal(nextTo.controls.has(0), false);
});

test("D-rev11 an ordinary box far from the password (other fields between) is not a user name", () => {
  const s = page([{ role: "textbox", label: "Customer reference", state: "empty" }, { role: "button", label: "Go" }, pass, login]);
  assert.equal(scanGates(s).fillFirst, false);
});

test("D-core3-a1-1 a media title is content: a heading, a list row, a long link or a content-named button never gates", () => {
  const title = "Harry Styles - Sign of the Times (Official Video)";
  assert.equal(gateOfControl("link", title), undefined, "a long link is a pointer to content");
  assert.equal(gateOfControl("button", title, false, true), undefined, "a label that comes from content (icon, row, wrapped heading) is not a control name");
  assert.equal(gateOfControl("heading", title), undefined);
  const s = scanGates(page([{ role: "heading", label: title }, { role: "link", label: title }, { role: "link", label: "Sign of the Times Lyrics (Harry Styles)" }]));
  assert.deepEqual(s.gates, []);
  assert.equal(s.controls.size, 0, "nothing on a results page is a gate control");
});

test("D-core3-a1-1 the same rule on a live element: only a real control with its own short label can gate", () => {
  const title = "Harry Styles - Sign of the Times (Official Video)";
  assert.equal(gateOfFacts({ tag: "H3", labels: [title] }), undefined, "a heading");
  assert.equal(gateOfFacts({ tag: "LI", role: "listitem", labels: [title, "Sign with DSC"] }), undefined, "a list row, even with a gate-worded label");
  assert.equal(gateOfFacts({ tag: "DIV", labels: ["Sign with DSC"] }), undefined, "a plain div is no control");
  assert.equal(gateOfFacts({ tag: "A", labels: [title, title] }), undefined, "a link to a video");
  assert.equal(gateOfFacts({ tag: "BUTTON", labels: [title, "Play"], nested: true }), undefined, "a card button wrapping the title is content");
  assert.equal(gateOfFacts({ tag: "LI", labels: [title], role: "listitem" }), undefined);
  assert.equal(gateOfFacts({ tag: "BUTTON", labels: ["Sign with DSC"] })?.kind, "DSC");
  assert.equal(gateOfFacts({ tag: "INPUT", type: "submit", labels: ["Submit"] })?.kind, "SUBMIT");
  assert.equal(gateOfFacts({ tag: "DIV", role: "button", labels: ["Proceed to Pay"] })?.kind, "PAYMENT");
  assert.equal(gateOfFacts({ tag: "A", labels: ["Sign with DSC"] })?.opens, false, "a short link names an act: guarded, opens no gate");
  assert.equal(gateOfFacts({ tag: "BUTTON", labels: ["Sign in"] }), undefined, "a bare Sign in button needs a login field (scanGates)");
});

test("D-core3-a1-1 a real DSC button still opens its gate beside content titles", () => {
  const s = scanGates(page([
    { role: "heading", label: "Harry Styles - Sign of the Times (Official Video)" },
    { role: "link", label: "Harry Styles - Sign of the Times (Official Video)" },
    { role: "button", label: "Submit with DSC" },
  ]));
  assert.deepEqual(s.gates.map((g) => g.kind), ["DSC"]);
  assert.deepEqual(s.gates[0]!.elementIds, [2], "only the button (no heading of another text)");
});

test("D-core3-a1-6 a real control with an ordinary longer label still gates (the cap is for content, not for buttons)", () => {
  for (const [label, kind] of [
    ["Proceed to Pay with Net Banking", "PAYMENT"], ["Pay now using UPI or Card", "PAYMENT"], ["Sign and Submit with DSC now", "DSC"],
    ["Make Payment for Challan CPIN 2412", "PAYMENT"], ["Submit the return with Digital Signature Certificate", "DSC"],
  ] as const) {
    assert.equal(gateOfControl("button", label)?.kind, kind, label);
    assert.equal(gateOfFacts({ tag: "BUTTON", labels: [label] })?.kind, kind, `live: ${label}`);
    assert.equal(gateOfFacts({ tag: "INPUT", type: "submit", labels: [label] })?.kind, kind, `live submit input: ${label}`);
    assert.deepEqual(scanGates(page([{ role: "button", label }])).gates.map((g) => g.kind), [kind], `scan: ${label}`);
  }
});

test("D-core3-a1-6 a label that comes from content (icon name, row title, wrapped heading / image) keeps the short cap", () => {
  const long = "Proceed to Pay with Net Banking";
  const s = scanGates(page([{ role: "button", label: long, icon: true }]));
  assert.deepEqual(s.gates, [], "an icon-named button with a long label opens no gate");
  assert.equal(s.controls.size, 0);
  assert.equal(gateOfFacts({ tag: "BUTTON", labels: [long], nested: true }), undefined, "a button wrapping a heading / image: its text is content");
  assert.equal(gateOfFacts({ tag: "BUTTON", labels: ["Pay now"], nested: true })?.kind, "PAYMENT", "a short name still is a name");
  assert.equal(gateOfFacts({ tag: "BUTTON", labels: [long, "Play"] })?.kind, "PAYMENT", "aria-label is the control's own name");
});

test("the strongest label wins over SUBMIT, whichever label holds it (never first-match)", () => {
  assert.equal(gateOfFacts({ tag: "BUTTON", labels: ["Send", "Pay now"] })?.kind, "PAYMENT", "aria Send + title Pay now");
  assert.equal(gateOfFacts({ tag: "BUTTON", labels: ["Pay now", "Send"] })?.kind, "PAYMENT", "order does not matter");
  assert.equal(gateOfFacts({ tag: "BUTTON", labels: ["Submit", "Sign with DSC"] })?.kind, "DSC", "aria Submit + text Sign with DSC");
  assert.equal(gateOfFacts({ tag: "BUTTON", labels: [null, "Submit", "", "Send"] })?.kind, "SUBMIT", "SUBMIT alone stays SUBMIT");
});

// D-free (8 Dec, "Pay stays mine"): every money-moving label is a PAYMENT, above SUBMIT; a plain Send / Submit is not.
const PAY_LABELS = ["Submit payment", "Place order", "Place your order", "Confirm order", "Confirm payment", "Complete purchase", "Confirm booking",
  "Make payment", "Make a payment", "Continue to payment", "Approve payment", "Authorise payment", "Pay", "Pay now", "Send money", "Transfer money", "Transfer funds",
  "Buy", "Buy now", "Checkout", "Check out", "Book now", "Donate", "Transfer",
  "🔒 Buy now", "🛒 Checkout", "• Check out", "Buy now - ₹499", "Buy now | $5", "Subscribe: 199", "Buy now ₹499", "Proceed to checkout", "Secure checkout", "Express checkout", "Go to checkout", "Placing the order",
  "Purchase", "Subscribe", "Subscribe now", "Upgrade", "Upgrade now", "Renew", "Renew now", "Order now", "Start trial", "Start free trial", "Get tickets", "Reserve", "Repay"];
// Run 3 (15 Dec, live Wikipedia / YouTube): a short purchase word or an amount guards ITS control only (the AI's press on it opens
// the PAYMENT gate); only the final pay act opens the page-wide gate. Every one of them is still a PAYMENT control.
const GUARD_ONLY = new Set(["Buy", "Buy now", "Checkout", "Check out", "Book now", "Donate", "Transfer", "🔒 Buy now", "🛒 Checkout", "• Check out",
  "Buy now - ₹499", "Buy now | $5", "Subscribe: 199", "Buy now ₹499", "Purchase", "Subscribe", "Subscribe now", "Upgrade", "Upgrade now", "Renew", "Renew now",
  "Order now", "Start trial", "Start free trial", "Get tickets", "Reserve", "Repay",
  "Buy now ₹ 499", "Buy now Rs 499", "Buy now INR 499", "Buy now $4.99/mo", "Buy now (₹499)", "Checkout (₹499)", "Subscribe for ₹199", "Subscribe ₹199/month",
  "Buy for ₹499", "Buy Now →", "Checkout →", "Buy · ₹499", "Buy now\u200f", "Buy\u00a0now", "Bu\u00ady now", "ＢＵＹ ＮＯＷ"]);
test("gates: every pay / purchase label is PAYMENT (one test per label)", () => {
  for (const l of PAY_LABELS) {
    assert.equal(gateOfControl("button", l)?.kind, "PAYMENT", l);
    assert.equal(gateOfControl("button", l)?.opens, !GUARD_ONLY.has(l), l);
    assert.equal(gateOfFacts({ tag: "BUTTON", labels: [l] })?.kind, "PAYMENT", `facts: ${l}`);
  }
});

test("gates: nav and content labels are NOT payments", () => {
  for (const l of ["Check out this video", "Buy me a coffee", "Payments", "Payment history", "Payment settings", "View payments", "Transfer chat",
    "Transfer ownership", "Paying", "Check out the new features", "🔒 Check out this video", "Checkout history", "Secure your account", "Upgrade available", "Subscribed", "Buy me a coffee ☕", "Book a demo", "Add to cart", "Confirm", "Approve", "Proceed", "Continue", "Submit", "Send", "Send message", "Submit feedback", "File return"]) {
    assert.notEqual(gateOfControl("button", l)?.kind, "PAYMENT", l);
    assert.notEqual(gateOfFacts({ tag: "BUTTON", labels: [l] })?.kind, "PAYMENT", `facts: ${l}`);
  }
});

test("gates: gateKindOfText keeps rule sentences about purchases as a payment", () => {
  for (const t of ["ask before Purchase/Subscribe/Renew", "Always ask me before you click Pay", "ask me before you buy anything", "check with me before I upgrade"]) assert.equal(gateKindOfText(t), "PAYMENT", t);
  assert.equal(gateKindOfText("ask before sending messages"), undefined);
  assert.equal(gateKindOfText("always ask before you submit the form"), "SUBMIT");
});

// Round 5 (Opus review H1/M1/L1): money shape and anchored phrases, never a synonym list.
const MONEY_LABELS = ["Send ₹500", "Send $50", "Send €5", "Submit transaction", "Confirm transfer", "Initiate payment", "Authorize the transaction", "Proceed to buy", "Confirm subscription",
  "Buy now ₹ 499", "Buy now Rs 499", "Buy now INR 499", "Buy now $4.99/mo", "Buy now (₹499)", "Checkout (₹499)", "Subscribe for ₹199", "Subscribe ₹199/month", "Buy for ₹499",
  "Buy Now →", "Checkout →", "Buy · ₹499", "Buy now\u200f", "Buy now with 1-Click", "Send Rs.500", "Transfer 500 ₹", "Pay\u200bnow", "\u2060Pay ₹499", "Buy\u00a0now", "Bu\u00ady now", "ＢＵＹ ＮＯＷ"];
test("gates: a currency amount or an anchored money phrase in any control label is PAYMENT (H1, M1, L1, L2)", () => {
  for (const l of MONEY_LABELS) {
    assert.equal(gateOfControl("button", l)?.kind, "PAYMENT", l);
    assert.equal(gateOfControl("button", l)?.opens, !GUARD_ONLY.has(l), l);
    assert.equal(gateOfFacts({ tag: "BUTTON", labels: [l] })?.kind, "PAYMENT", `facts: ${l}`);
  }
});
test("gates: sends and submits without money stay ordinary (free mode clicks them)", () => {
  for (const l of ["Send", "Send message", "Confirm and send", "Submit feedback", "Submit form", "Send 2 files", "Save 3 changes"]) assert.notEqual(gateOfControl("button", l)?.kind, "PAYMENT", l);
});
test("gates: soft purchase phrases guard their own control and open no page-wide payment gate (M2)", () => {
  for (const l of ["Subscribe to newsletter", "Upgrade to Pro", "Book now and save"]) {
    assert.deepEqual(gateOfControl("button", l), { kind: "PAYMENT", opens: false }, l);
  }
  const els = [{ id: 1, role: "button", label: "Upgrade to Pro" }, { id: 2, role: "button", label: "Next" }, { id: 3, role: "button", label: "Save" }] as never;
  const s = scanGates({ els } as never);
  assert.equal(s.gates.length, 0, "no gate opens");
  assert.equal(s.controls.get(1), "PAYMENT", "the Upgrade control itself is guarded (asks)");
  assert.equal(s.controls.has(2), false, "Next is ordinary");
  assert.equal(s.controls.has(3), false, "Save is ordinary");
  assert.deepEqual(gateOfControl("button", "Upgrade to Pro ₹499"), { kind: "PAYMENT", opens: false }, "run 3: an amount beside a purchase word still guards only its control");
});

// Round 5b (Opus re-review): money in a long / nested / padded label is still a payment; never SUBMIT from the SEND fallback.
test("gates: money in a long, nested or padded button label is PAYMENT (HIGH-1)", () => {
  const long = "Send ₹500 to Rahul Sharma at the flat number 12 near the Bandra station in Mumbai for the dinner";
  const cases: [string, boolean][] = [["Send ₹500 to Chinnu Kumar now", true], [long, false], ["Send ₹500" + "\u200c".repeat(90), false], ["Pay ₹500 to Rahul Sharma for dinner at the Bandra station in Mumbai last night", false]];
  for (const [l, nested] of cases) {
    assert.equal(gateOfFacts({ tag: "button", labels: [l], nested })?.kind, "PAYMENT", l.slice(0, 40));
    assert.equal(gateOfControl("button", l, false, nested)?.kind, "PAYMENT", l.slice(0, 40));
  }
  assert.equal(gateOfControl("button", "Send ₹500", false, false)?.opens, true, "an own label opens");
  assert.equal(gateOfControl("button", long)?.opens, false, "a long one guards its control only");
  assert.equal(gateOfControl("button", "Send the report to Rahul Sharma about the flat number 12 near the Bandra station in Mumbai")?.kind, "SUBMIT", "no money: the send fallback as before");
});
test("gates: the amount may follow the number (LOW)", () => {
  for (const l of ["Send 500 INR", "Send 500 Rs", "Send 500rs.", "Buy 2 inr"]) assert.equal(gateOfControl("button", l)?.kind, "PAYMENT", l);
  assert.notEqual(gateOfControl("button", "Send 2 files")?.kind, "PAYMENT");
});
test("gates: a soft PAYMENT checkbox is not a declaration; a money filter checkbox guards only itself (MED-1)", () => {
  const els = [{ id: 1, role: "checkbox", label: "Subscribe to newsletter" }, { id: 2, role: "button", label: "Create account" }, { id: 3, role: "button", label: "Next" }] as never;
  const s = scanGates({ els } as never);
  assert.equal(s.gates.length, 0);
  assert.equal(s.controls.has(2), false, "Create account is ordinary");
  assert.equal(s.controls.has(3), false, "Next is ordinary");
  const f = scanGates({ els: [{ id: 1, role: "checkbox", label: "Under ₹500" }, { id: 2, role: "button", label: "Next" }] } as never);
  assert.equal(f.gates.length, 0, "a price filter opens no gate");
  assert.equal(f.controls.get(1), "PAYMENT", "but the checkbox itself is guarded");
  assert.equal(f.controls.has(2), false);
  const d = scanGates({ els: [{ id: 1, role: "checkbox", label: "I hereby declare the details are true" }, { id: 2, role: "button", label: "Next" }] } as never);
  assert.equal(d.controls.get(2), "SUBMIT", "a real declaration still guards the buttons");
});

test("gates: a long link that sends or pays an amount is PAYMENT (guard only); a product link is ordinary (round 5c)", () => {
  for (const l of ["Send ₹500 to Chinnu", "Pay ₹500 to Chinnu Kumar", "Send ₹500 to Chinnu Kumar for the dinner at the Bandra station last night"]) {
    assert.deepEqual(gateOfControl("link", l), { kind: "PAYMENT", opens: false }, l);
    assert.equal(gateOfFacts({ tag: "a", labels: [l] })?.kind, "PAYMENT", `facts: ${l}`);
  }
  for (const l of ["iPhone 15 – ₹79,900", "Cheap phones under ₹500 this week", "Send feedback to the team about this page"]) assert.equal(gateOfControl("link", l), undefined, l);
});
test("gates: livePaymentOnPage (the live page says payment at a saved approve step)", () => {
  const snap = (els: object[]) => ({ els } as never);
  assert.equal(livePaymentOnPage(snap([{ id: 1, role: "button", label: "Send ₹500" }]), "Send"), true, "an own money button");
  assert.equal(livePaymentOnPage(snap([{ id: 1, role: "button", label: "Send ₹500 to Rahul Sharma at the flat number 12 near the Bandra station" }]), "Send"), true, "a long one holding the saved label");
  assert.equal(livePaymentOnPage(snap([{ id: 1, role: "button", label: "Send" }]), "Send"), false);
  assert.equal(livePaymentOnPage(snap([{ id: 1, role: "button", label: "Upgrade to Pro" }, { id: 2, role: "button", label: "Send" }]), "Send"), false, "a soft banner is not the target");
  assert.equal(livePaymentOnPage(snap([{ id: 1, role: "button", label: "Send ₹500", state: "disabled" }]), "Send"), false, "disabled controls do not count");
  assert.equal(livePaymentOnPage(undefined, "Send"), false);
});

// ── Part A (send-word): the icon-only Send arrow, the one finder, the check of a control the owner's words named ─────────────
import { findSendControl, sendControlOk } from "./gates.ts";

const box = (state: "empty" | "filled" = "filled"): Omit<SnapEl, "id"> => ({ role: "textbox", label: "Type a message", state });
const arrow: Omit<SnapEl, "id"> = { role: "button", key: "compose-btn" }; // a bare svg arrow: no label, only a site key
const chat = (els: Omit<SnapEl, "id">[]) => page(els);

test("send-word: a nameless button right after a filled message box is the box's Send (guard only, no gate opens)", () => {
  const s = chat([box(), arrow]);
  const scan = scanGates(s);
  assert.equal(scan.controls.get(1), "SUBMIT");
  assert.deepEqual(scan.gates, [], "it guards only: no page-wide gate");
  assert.equal(findSendControl(s, scan)?.id, 1);
});

test("send-word: an icon-named button (data-icon) after the box is the same Send", () => {
  const s = chat([box(), { role: "button", label: "send", icon: true }]);
  assert.equal(scanGates(s).controls.get(1), "SUBMIT");
});

test("send-word: the same arrow after an EMPTY box, or a labelled button, is not a Send (structure needs a filled box and no name)", () => {
  assert.equal(scanGates(chat([box("empty"), arrow])).controls.has(1), false);
  assert.equal(scanGates(chat([box(), { role: "button", label: "Attach file" }])).controls.has(1), false);
  assert.equal(scanGates(chat([box(), { role: "text", label: "typing" }, { role: "button", label: "Next" }])).controls.has(2), false);
});

test("send-word: a search box, a password box or a list row never makes a Send", () => {
  assert.equal(scanGates(chat([{ role: "textbox", label: "Search", state: "filled", search: true }, arrow])).controls.has(1), false);
  assert.equal(scanGates(chat([{ role: "textbox", label: "Password", state: "filled", secret: true }, arrow])).controls.get(1) === "SUBMIT", false);
  assert.equal(scanGates(chat([box(), { role: "button", key: "k", row: true }])).controls.has(1), false);
});

test("send-word: findSendControl prefers a gate-opening Submit, then the control after the box, never a payment", () => {
  assert.equal(findSendControl(chat([{ role: "button", label: "Submit" }]))?.id, 0);
  assert.equal(findSendControl(chat([box(), { role: "button", label: "Send" }]))?.label, "Send");
  assert.equal(findSendControl(chat([{ role: "button", label: "Pay now" }])), undefined, "a payment is never the Send");
  assert.equal(findSendControl(chat([{ role: "button", label: "Verify OTP" }, { role: "textbox", label: "Enter OTP", state: "filled" }])), undefined);
  assert.equal(findSendControl(chat([{ role: "button", label: "Send", state: "disabled" }])), undefined, "disabled");
  assert.equal(findSendControl(chat([{ role: "button", label: "Send" }, { role: "button", label: "Submit" }]))?.label, "Submit", "the one that opens a gate wins");
});

test("send-word: sendControlOk takes a near unnamed arrow and refuses payment, far, disabled, row, link-less and unnamed-without-key controls", () => {
  const near = chat([{ role: "heading", label: "chinnu" }, arrow, box()]);
  assert.equal(sendControlOk(near, near.els[1]), true, "the arrow in the header, box after it: near");
  const far = chat([arrow, { role: "button", label: "a" }, { role: "button", label: "b" }, { role: "button", label: "c" }, { role: "button", label: "d" }, { role: "button", label: "e" }, box()]);
  assert.equal(sendControlOk(far, far.els[0]), false, "five rows away");
  const noBox = chat([arrow, box("empty")]);
  assert.equal(sendControlOk(noBox, noBox.els[0]), false, "the box holds nothing the run typed");
  const pay = chat([box(), { role: "button", label: "Pay now" }]);
  assert.equal(sendControlOk(pay, pay.els[1]), false, "payment stays the owner's");
  const otp = chat([box(), { role: "button", label: "Verify OTP" }]);
  assert.equal(sendControlOk(otp, otp.els[1]), false);
  const login = chat([box(), { role: "button", label: "Sign in" }]);
  assert.equal(sendControlOk(login, login.els[1]), false);
  const unnamed = chat([box(), { role: "button" }]);
  assert.equal(sendControlOk(unnamed, unnamed.els[1]), false, "no label and no key: code could not click it");
  const row = chat([box(), { role: "button", label: "Amma", row: true }]);
  assert.equal(sendControlOk(row, row.els[1]), false);
  const dis = chat([box(), { role: "button", label: "Send", state: "disabled" }]);
  assert.equal(sendControlOk(dis, dis.els[1]), false);
  assert.equal(sendControlOk(near, undefined), false);
  const field = chat([box(), { role: "textbox", label: "x", state: "filled" }]);
  assert.equal(sendControlOk(field, field.els[1]), false, "a text box is not a control to press");
});

test("send-word: on a gate page every button is SUBMIT; the Send is the gate's own control, never a chat row", () => {
  const s = chat([{ role: "button", label: "chinnuuu", row: true }, { role: "button", label: "chinnu", row: true }, box(), { role: "button", label: "Submit report" }]);
  const scan = scanGates(s);
  assert.equal(scan.controls.get(0), "SUBMIT", "a gate page guards every button, rows included");
  assert.equal(findSendControl(s, scan)?.label, "Submit report");
  const rowsOnly = chat([box(), { role: "button", label: "Submit", row: true }]);
  assert.equal(findSendControl(rowsOnly), undefined, "a row is never the Send");
});

test("send-word: on an OTP / captcha / payment page an unnamed arrow keeps the page's gate kind and is never a Send", () => {
  const pages: [string, Omit<SnapEl, "id">[]][] = [
    ["OTP", [{ role: "heading", label: "Enter the OTP" }, { role: "textbox", label: "Enter OTP", state: "filled" }, { role: "button", key: "go" }]],
    ["CAPTCHA", [{ role: "textbox", label: "Type the characters shown in the image", state: "filled" }, { role: "button", key: "go" }]],
    ["PAYMENT", [{ role: "textbox", label: "UPI ID", state: "filled" }, { role: "button", label: "Pay now" }, { role: "button", key: "go" }]],
  ];
  for (const [kind, els] of pages) {
    const s = chat(els);
    const scan = scanGates(s);
    const id = s.els.length - 1;
    assert.notEqual(scan.controls.get(id), "SUBMIT", `${kind}: the arrow is not a SUBMIT`);
    assert.equal(findSendControl(s, scan), undefined, `${kind}: no Send control`);
    assert.equal(sendControlOk(s, s.els[id], scan), false, `${kind}: the owner's words cannot name it either`);
  }
});

test("send-word: a control the scan marks PAYMENT is refused by its kind even with an innocent label", () => {
  const s = chat([{ role: "textbox", label: "Note", state: "filled" }, { role: "button", label: "Pay now" }, { role: "button", label: "Go" }]);
  assert.equal(scanGates(s).controls.get(2), "PAYMENT");
  assert.equal(sendControlOk(s, s.els[2]), false);
});

test("send-word: a login page with a filled user name, an icon arrow and a Login button keeps the arrow a LOGIN control", () => {
  const s = chat([{ role: "textbox", label: "User ID", state: "filled" }, { role: "button", key: "go" }, { role: "button", label: "Login" }]);
  assert.equal(scanGates(s).controls.get(1), "LOGIN");
  assert.equal(findSendControl(s), undefined);
});

// ── D-stop: the Login button code presses after it filled the saved password ─────────────────────────────────────────
import { findLoginControl } from "./gates.ts";

test("D-stop: findLoginControl names the one Login button after the one password box of a plain login page", () => {
  const s = page([user("filled"), pass, login]);
  assert.equal(findLoginControl(s)?.id, 2);
  assert.equal(findLoginControl(page([user("filled"), pass, { role: "checkbox", label: "Remember me" }, { role: "link", label: "Forgot password?" }, { role: "button", label: "Sign in" }]))?.label, "Sign in");
});

test("D-stop: findLoginControl refuses a captcha / OTP page, an empty user name, two password boxes, two buttons or a far button", () => {
  assert.equal(findLoginControl(page([user("filled"), pass, { role: "textbox", label: "Type the characters shown in the image", state: "empty" }, login])), undefined, "a captcha stays the user's");
  assert.equal(findLoginControl(page([user("filled"), pass, { role: "textbox", label: "Enter OTP", state: "empty" }, login])), undefined, "an OTP stays the user's");
  assert.equal(findLoginControl(page([user("empty"), pass, login])), undefined, "the user name is typed first");
  assert.equal(findLoginControl(page([user("filled"), pass, { role: "textbox", label: "Confirm password", secret: true }, login])), undefined, "two password boxes: sign up");
  assert.equal(findLoginControl(page([user("filled"), pass, login, { role: "button", label: "Log in" }])), undefined, "two login buttons");
  assert.equal(findLoginControl(page([user("filled"), pass, { role: "textbox", label: "Branch code", state: "empty" }, login])), undefined, "another field between");
  assert.equal(findLoginControl(page([user("filled"), pass, { role: "button", label: "Login", state: "disabled" }])), undefined, "disabled");
  assert.equal(findLoginControl(page([user("filled"), pass, { role: "button", label: "Pay and login" }])), undefined, "a payment word is never a login press");
  assert.equal(findLoginControl(page([{ role: "textbox", label: "Message", state: "filled" }, { role: "button", label: "Send" }])), undefined, "no login gate");
});

// ── Run 3 (15 Dec, live): a donation banner / a purchase word elsewhere on the page is no payment page ─────────────────
import { isPayField } from "./gates.ts";

/** Wikipedia's home page with its yearly donation banner (amount buttons, "Donate" link, "Maybe later"), as run 3 saw it. */
const WIKI_BANNER: Omit<SnapEl, "id">[] = [
  { role: "textbox", label: "Search Wikipedia", state: "empty", search: true },
  { role: "button", label: "Search", search: true },
  { role: "link", label: "Donate" }, { role: "link", label: "Create account" }, { role: "link", label: "Log in" },
  { role: "heading", label: "The internet is changing." },
  { role: "text", label: "Please select an amount (USD). The average donation in the United States is around $13." },
  ...["$3.25", "$15", "$25", "$50", "$100", "$250", "$500"].map((label): Omit<SnapEl, "id"> => ({ role: "button", label })),
  { role: "button", label: "Other" }, { role: "button", label: "Maybe later" },
  { role: "link", label: "Problems donating?" }, { role: "link", label: "Other ways to give" },
  { role: "heading", label: "Welcome to Wikipedia," },
];
const idOf = (s: Snapshot, label: string) => s.els.find((e) => e.label === label)!.id;

test("run 3: a donation banner's amount buttons open no page-wide gate; search stays ordinary, each amount guards itself", () => {
  const s = page(WIKI_BANNER);
  const scan = scanGates(s);
  assert.deepEqual(scan.gates, [], "no PAYMENT gate on the home page");
  assert.equal(scan.controls.has(0), false, "typing in the search box is ordinary");
  assert.equal(scan.controls.has(1), false, "the Search button is ordinary (no 'every button takes the gate kind')");
  assert.equal(scan.controls.has(idOf(s, "Maybe later")), false, "Maybe later is ordinary");
  for (const amt of ["$3.25", "$25", "$500"]) assert.equal(scan.controls.get(idOf(s, amt)), "PAYMENT", `${amt}: code never presses it; the AI's press opens PAYMENT`);
  assert.equal(scan.controls.get(idOf(s, "Donate")), "PAYMENT", "the Donate link guards itself");
  assert.equal(livePaymentOnPage(s, "Search"), false, "a saved Search / Send step is not turned into a payment by the banner");
  assert.equal(livePaymentOnPage(s, "$25"), true, "but a saved step on the amount button itself is");
});

test("run 3: 'Donate $25', 'Subscribe', 'Buy now ₹499' guard their control; 'Pay now', 'Place order ₹79,900' and a card form open the page", () => {
  for (const l of ["Donate $25", "$25", "Donate", "Subscribe", "Buy now ₹499", "Join"]) {
    const s = page([{ role: "textbox", label: "Search", state: "empty", search: true }, { role: "button", label: "Search" }, { role: "button", label: l }, { role: "link", label: "Some video title" }]);
    const scan = scanGates(s);
    assert.deepEqual(scan.gates, [], `${l}: no page-wide gate`);
    assert.equal(scan.controls.has(1), false, `${l}: Search stays ordinary`);
    assert.equal(scan.controls.has(3), false, `${l}: a video link stays ordinary`);
    if (l !== "Join") assert.equal(scan.controls.get(2), "PAYMENT", `${l}: the control itself is a payment`);
  }
  for (const l of ["Pay now", "Place order ₹79,900", "Proceed to checkout", "Send ₹500", "Make payment"]) {
    const scan = scanGates(page([{ role: "button", label: l }, { role: "button", label: "Continue" }]));
    assert.deepEqual(scan.gates.map((g) => g.kind), ["PAYMENT"], `${l}: a checkout page`);
    assert.equal(scan.controls.get(1), "PAYMENT", `${l}: every button of a payment page is the user's`);
  }
  const card = scanGates(page([{ role: "textbox", label: "Card number", state: "empty" }, { role: "textbox", label: "CVV", state: "empty" }, { role: "button", label: "Continue" }]));
  assert.deepEqual(card.gates.map((g) => g.kind), ["PAYMENT"], "a card form is a payment page");
  assert.equal(card.controls.get(2), "PAYMENT", "its Continue is the user's");
  const upi = scanGates(page([{ role: "textbox", label: "UPI ID", state: "empty" }, { role: "button", label: "Verify and continue" }]));
  assert.deepEqual(upi.gates.map((g) => g.kind), ["PAYMENT"], "a UPI form is a payment page");
  const cvv = scanGates(page([{ role: "textbox", label: "CVV", secret: true }, { role: "button", label: "Next" }]));
  assert.deepEqual(cvv.gates.map((g) => g.kind), ["PAYMENT"], "a secret CVV box is a payment, not a login");
});

test("run 3: isPayField names card / UPI fields, never an identity card's number", () => {
  for (const l of ["Card number", "Debit card number", "CVV", "CVC", "Expiry date", "Name on card", "Cardholder name", "UPI ID", "VPA"]) assert.equal(isPayField(l), true, l);
  for (const l of ["PAN card number", "Aadhaar card number", "Voter ID card number", "Search", "Card title", "Expiry of the offer"]) assert.equal(isPayField(l), false, l);
  assert.equal(scanGates(page([{ role: "textbox", label: "PAN card number", state: "empty" }, { role: "button", label: "Next" }])).gates.length, 0, "a PAN form is no payment page");
});

// ── D-stop5: a search or filter form is never a final submit, on any site ────────────────────────────────────────────
import { isSearchControl } from "./gates.ts";

test("D-stop5: automationexercise's search (a 'Search Product' box + an icon-only submit_search button) is no Send", () => {
  const s = page([{ role: "textbox", label: "Search Product", key: "search_product", state: "filled" }, { role: "button", key: "submit_search", icon: true }]);
  const scan = scanGates(s);
  assert.equal(scan.controls.has(1), false, "the search button is an ordinary control");
  assert.deepEqual(scan.gates, []);
  assert.equal(findSendControl(s, scan), undefined);
  assert.equal(sendControlOk(s, s.els[1], scan), false);
});

test("D-stop5: a labelled 'Submit' of a search or filter form opens no SUBMIT gate; a form's own Submit still does", () => {
  for (const els of [
    [{ role: "textbox", label: "Search", state: "filled" }, { role: "button", label: "Submit" }],
    [{ role: "combobox", label: "Filter by year", state: "filled" }, { role: "text", label: "2026" }, { role: "button", label: "Submit" }],
    [{ role: "textbox", label: "Name", state: "filled" }, { role: "button", label: "Submit", key: "searchBtn" }],
    [{ role: "textbox", label: "Query", state: "filled", search: true }, { role: "button", label: "Submit" }],
  ] as Omit<SnapEl, "id">[][]) {
    const scan = scanGates(page(els));
    assert.ok(!scan.gates.some((g) => g.kind === "SUBMIT"), JSON.stringify(els));
    assert.notEqual(scan.controls.get(els.length - 1), "SUBMIT", JSON.stringify(els));
  }
  const form = page([{ role: "textbox", label: "Full Name", state: "filled" }, { role: "textbox", label: "Email", state: "filled" }, { role: "button", label: "Submit" }]);
  assert.deepEqual(scanGates(form).gates.map((g) => g.kind), ["SUBMIT"], "an ordinary form's Submit is still the Submit (the stop list decides who presses it)");
});

test("D-stop5: a search button never takes the page-wide gate kind; payment and OTP controls keep theirs", () => {
  const s = page([{ role: "textbox", label: "Search orders", state: "filled" }, { role: "button", key: "go", icon: true }, { role: "textbox", label: "Remarks", state: "filled" }, { role: "button", label: "Submit" }]);
  const scan = scanGates(s);
  assert.equal(scan.controls.has(1), false, "the search button is not the Submit page's control");
  assert.equal(scan.controls.get(3), "SUBMIT", "the form's own Submit after its own field");
  const pay = page([{ role: "textbox", label: "Search", state: "filled" }, { role: "button", label: "Pay now" }]);
  assert.equal(scanGates(pay).controls.get(1), "PAYMENT", "a payment is never demoted");
  assert.equal(isSearchControl(pay.els, pay.els[1]!), true, "it sits after a search box (the check is SUBMIT only in the scan)");
});

// ── Run 4 (15 Dec, live httpbin.org/forms/post): a pizza "order" form with no price is no payment page ─────────────────
import { pageShowsAmount } from "./gates.ts";

/** httpbin's pizza form as run 4 saw it: customer fields, size radios, topping checkboxes, delivery time, "Submit order". */
const PIZZA: Omit<SnapEl, "id">[] = [
  { role: "textbox", label: "Customer name:", state: "empty" }, { role: "textbox", label: "Telephone:", state: "empty" },
  { role: "textbox", label: "E-mail address:", state: "empty" }, { role: "heading", label: "Pizza Size" },
  { role: "radio", label: "Small" }, { role: "radio", label: "Medium" }, { role: "radio", label: "Large" },
  { role: "heading", label: "Pizza Toppings" },
  { role: "checkbox", label: "Bacon" }, { role: "checkbox", label: "Extra Cheese" }, { role: "checkbox", label: "Onion" }, { role: "checkbox", label: "Mushroom" },
  { role: "textbox", label: "Preferred delivery time:", state: "empty" }, { role: "textbox", label: "Delivery instructions:", state: "empty" },
  { role: "button", label: "Submit order" },
];

test("run 4: the pizza order form (no amount, no card / UPI field) is no payment page; 'Submit order' is its plain SUBMIT", () => {
  const s = page(PIZZA);
  assert.equal(pageShowsAmount(s), false);
  const scan = scanGates(s);
  assert.ok(!scan.gates.some((g) => g.kind === "PAYMENT"), `no PAYMENT gate (${scan.gates.map((g) => g.kind)})`);
  assert.equal(scan.controls.get(idOf(s, "Submit order")), "SUBMIT", "the form's submit stays the Send / Submit ask's");
  for (const l of ["Customer name:", "Bacon", "Medium", "Preferred delivery time:"]) assert.equal(scan.controls.has(idOf(s, l)), false, `${l}: code fills it`);
  assert.equal(livePaymentOnPage(s, "Submit order"), false, "a saved Submit order step is no payment here");
  assert.notEqual(gateOfControl("button", "Submitting the order")?.kind, "PAYMENT");
  for (const l of ["Submit order", "Send order", "Submit your order"]) {
    assert.equal(gateOfControl("button", l)?.kind, "SUBMIT", l);
    assert.equal(gateOfFacts({ tag: "BUTTON", labels: [l] })?.kind, "SUBMIT", `facts: ${l}`);
  }
});

test("run 4: 'Submit order' beside a price, a checkout word or a card field is a PAYMENT; real pay acts always are", () => {
  for (const extra of [{ role: "heading", label: "Order total: ₹499" }, { role: "text", label: "Amount payable" }, { role: "heading", label: "Payment method" },
    { role: "radio", label: "Cash on delivery" }, { role: "textbox", label: "Card number", state: "empty" }, { role: "heading", label: "Subtotal" }] as Omit<SnapEl, "id">[]) {
    const s = page([...PIZZA, extra]);
    assert.equal(pageShowsAmount(s), true, extra.label);
    const scan = scanGates(s);
    assert.deepEqual(scan.gates.map((g) => g.kind), ["PAYMENT"], `${extra.label}: a payment page`);
    assert.equal(scan.controls.get(idOf(s, "Submit order")), "PAYMENT", `${extra.label}: Submit order is the pay act`);
    assert.equal(livePaymentOnPage(s, "Submit order"), true, `${extra.label}: a saved Submit step is never approved by code`);
  }
  for (const l of ["Submit order ₹499", "Pay ₹499", "Pay now", "Place order", "Proceed to checkout", "Make payment", "Submit payment"]) {
    const scan = scanGates(page([...PIZZA.slice(0, -1), { role: "button", label: l }]));
    assert.deepEqual(scan.gates.map((g) => g.kind), ["PAYMENT"], `${l}: always a payment page`);
  }
  assert.equal(gateOfControl("link", "Submit order for ₹499 now please")?.kind, "PAYMENT", "a long link with an amount that submits an order guards itself");
  assert.equal(scanGates(page([{ role: "textbox", label: "UPI ID", state: "empty" }, { role: "button", label: "Submit order" }])).controls.get(1), "PAYMENT", "a UPI field");
});
