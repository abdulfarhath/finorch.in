// Panel spec 3 + 4 (owner, 15 Dec 2026): the approval card and the draft card (pure parts: words, buttons, bindings, states).
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTemplate } from "../../components/templates/parse";
import { approvalCard, actWords, draftCard, draftNames, GATE_CARD_TERMS, isDraftGate, stateLine, userStepButtons, userStepFacts } from "./gate-cards";
import { userStepVerdict, type UserStepPress } from "../cards/user-step-press";
import type { ApprovalPart } from "../../components/templates/gate-card-schemas";
import { dropDraftPress, holdDraftPress, takeDraftPress } from "./draft-press";
import { bindPage, type ApproveCheck } from "./approve";

const SIG = "0123456789abcdef";
const OTHER = "fedcba9876543210";
type Btn = { label: string; action: Record<string, unknown> };
const buttonsOf = (c: { data: unknown }) => ((c.data as { buttons?: Btn[] }).buttons ?? []);

test("approval card: header names the act and the site, 2-4 facts, [act] bound to ONE gate and page, [Not now]", () => {
  const c = approvalCard({ runId: "r1", gateId: "g1", pageSig: SIG, kind: "SUBMIT", target: { label: "Submit" }, site: "portal.example.in", stepNo: 4 });
  assert.ok(parseTemplate(c).ok, "a valid card");
  const a = (c.data as { approval: { head: string; facts: string[]; act: string } }).approval;
  assert.match(a.head, /^Submit on /);
  assert.ok(a.facts.length >= 2 && a.facts.length <= 4);
  assert.ok(a.facts.includes(GATE_CARD_TERMS.onlyThis), "the card says it lifts the stop for one step only");
  const [primary, notNow] = buttonsOf(c);
  assert.equal(primary!.label, "Submit form");
  assert.deepEqual(primary!.action, { type: "approve_click", runId: "r1", gateId: "g1", pageSig: SIG });
  assert.equal(notNow!.label, "Not now");
  assert.deepEqual(notNow!.action, { type: "reject_click", runId: "r1", gateId: "g1" });
  assert.equal(buttonsOf(c).length, 2);
});

test("approval card: the primary button names the act (Send / File it / Submit form)", () => {
  assert.equal(actWords("Send"), "Send");
  assert.equal(actWords("File Return"), "File it");
  assert.equal(actWords("Save and continue"), "Submit form");
});

test("payment, DSC and EVC cards say it is the user's step and have NO approve button", () => {
  for (const kind of ["PAYMENT", "DSC", "EVC"] as const) {
    const c = approvalCard({ runId: "r1", gateId: "g1", pageSig: SIG, kind, site: "pay.example.com" });
    assert.ok(parseTemplate(c).ok, kind);
    // Owner 15 Dec 2026 ("Switch it on"): [Take control] (bound to this gate and page) and [Not now]; never a press of Pay / Sign.
    assert.deepEqual(buttonsOf(c).map((b) => b.action.type), ["gate_take_control", "reject_click"], `${kind}: Take control and Not now only`);
    const a = (c.data as { approval: { head: string; facts: string[]; act?: string } }).approval;
    assert.equal(a.act, undefined);
    assert.match(a.head, /^Your step: /);
    assert.ok(a.facts.includes(GATE_CARD_TERMS.userStep));
    assert.ok(!JSON.stringify(c).includes("approve_click"), `${kind}: nothing on the card approves`);
  }
});

test("a press bound to one page: the same page passes, a changed page is refused as changed (a new card follows)", () => {
  const ok: ApproveCheck = { ok: true, frame: { t: "approve_click", page_sig: SIG, target: { role: "button", label: "Send" } } };
  assert.deepEqual(bindPage(ok, SIG), ok);
  assert.deepEqual(bindPage(ok, OTHER), { ok: false, why: "changed" });
  assert.deepEqual(bindPage(ok, undefined), ok, "the panel's [Yes] (no card page) keeps the old check");
  assert.deepEqual(bindPage({ ok: false, why: "closed" }, SIG), { ok: false, why: "closed" });
});

test("draft card: To, subject, the full body; [Send] carries ids only (the renderer adds the edited words); the markdown names no value", () => {
  const body = "Hi Ravi,\nThe meeting moved to 4 pm.\nThanks";
  const c = draftCard({ runId: "r1", gateId: "g1", pageSig: SIG, site: "mail.google.com", to: "ravi@example.com", subject: "Meeting", body, names: { body: "session.message", subject: "session.subject", to: "session.person" } });
  assert.ok(parseTemplate(c).ok);
  const d = c.data as { markdown: string; draft: { to: string; subject: string; body: string; state: string } };
  assert.equal(d.draft.body, body, "the full body, unchanged");
  assert.equal(d.draft.to, "ravi@example.com");
  assert.equal(d.draft.subject, "Meeting");
  assert.equal(d.draft.state, "open");
  for (const v of ["ravi", "Meeting", "4 pm"]) assert.ok(!d.markdown.includes(v), `the brain's line holds no ${v}`);
  const [send, notNow] = buttonsOf(c);
  assert.deepEqual(send!.action, { type: "draft_send", runId: "r1", gateId: "g1", pageSig: SIG });
  assert.equal(notNow!.action.type, "reject_click");
});

test("draft gate: a Send on a mail or chat app; a Submit elsewhere gets the approval card", () => {
  assert.equal(isDraftGate("SUBMIT", "web.whatsapp.com", { label: "Send" }), true);
  assert.equal(isDraftGate("SUBMIT", "mail.google.com", undefined), true);
  assert.equal(isDraftGate("SUBMIT", "portal.example.in", { label: "Submit" }), false);
  assert.equal(isDraftGate("PAYMENT", "web.whatsapp.com", { label: "Send" }), false);
});

test("the card updates in place: the words per state (draft: Sent to X only when done; failure keeps the draft)", () => {
  const draft = { runId: "r", gateId: "g", pageSig: SIG, app: "WhatsApp", to: "Ravi", body: "hi", state: "open" as const, names: { body: "session.message" } };
  assert.equal(stateLine({ draft }, "done"), "Sent to Ravi.");
  assert.equal(stateLine({ draft }, "pressed"), "Sending to Ravi…");
  assert.equal(stateLine({ draft }, "declined"), "Not now. Nothing was sent.");
  assert.equal(stateLine({ draft }, "failed"), "Not sent. Your draft is kept.");
  const approval = { runId: "r", gateId: "g", pageSig: SIG, kind: "SUBMIT" as const, head: "Submit on X", facts: ["a", "b"], act: "Submit form", state: "open" as const };
  assert.equal(stateLine({ approval }, "done"), "Submitted.");
  assert.equal(stateLine({ approval }, "declined"), "Not now. Nothing was pressed.");
  assert.equal(stateLine({ approval }, "cancelled"), "The page changed. A new card is below.");
});

test("draftNames: the body is the last typed value outside a search box; subject and To by their boxes", () => {
  const steps = [
    { op: "TYPE", value: "session.person", target: { role: "textbox", label: ["Search or start a new chat"] } },
    { op: "CLICK", target: { role: "listitem", label: ["Ravi"] } },
    { op: "TYPE", value: "session.message", target: { role: "textbox", label: ["Type a message"] } },
  ];
  assert.deepEqual(draftNames(steps), { body: "session.message", to: "session.person" });
  const mail = [
    { op: "TYPE", value: "session.to", target: { role: "textbox", label: ["To recipients"] } },
    { op: "TYPE", value: "session.subject", target: { role: "textbox", label: ["Subject"] } },
    { op: "TYPE", value: "session.body", target: { role: "textbox", label: ["Message Body"] } },
  ];
  assert.deepEqual(draftNames(mail), { body: "session.body", subject: "session.subject", to: "session.to" });
  assert.equal(draftNames([{ op: "CLICK", target: { role: "button", label: ["Send"] } }]), undefined, "no body: the approval card");
});

test("an edited draft's press is held for exactly those words and is taken ONCE (a second gate never sends it again)", () => {
  holdDraftPress("run-x", "session.message", "Hello there ", "p-1");
  assert.equal(takeDraftPress("run-x", "session.message", "Hello other"), undefined, "other words: not this press");
  holdDraftPress("run-x", "session.message", "Hello there ", "p-1");
  assert.equal(takeDraftPress("run-x", "session.message", "Hello there")?.pressId, "p-1");
  assert.equal(takeDraftPress("run-x", "session.message", "Hello there"), undefined, "taken once");
  holdDraftPress("run-y", "session.message", "hi", "p-2", 0);
  assert.equal(takeDraftPress("run-y", "session.message", "hi", 11 * 60_000), undefined, "an old press expires");
  dropDraftPress("run-x");
});

test("the brain's line of a draft card names neither the recipient nor any word of the message", async () => {
  const { cardLine } = await import("../brain/context");
  const c = draftCard({ runId: "r1", gateId: "g1", pageSig: SIG, site: "web.whatsapp.com", to: "Chinnu Rao", body: "my salary slip is attached", names: { body: "session.message", to: "session.contact" } });
  const line = cardLine(c);
  for (const v of ["Chinnu", "salary", "slip"]) assert.ok(!line.includes(v), `${v} not in: ${line}`);
});

// ── Owner 15 Dec 2026 ("Switch it on"): the user-step card for PAYMENT / DSC / EVC ────────────────────────────────────────────────

type El = { id: number; role: string; label?: string; secret?: true };
const snapOf = (els: El[]) => ({ els });
const PAY_PAGE = snapOf([
  { id: 1, role: "heading", label: "Pay challan" },
  { id: 2, role: "text", label: "Pay to: Acme Traders Pvt Ltd" },
  { id: 3, role: "text", label: "Total amount payable" },
  { id: 4, role: "textbox", label: "Card number" },
  { id: 5, role: "textbox", label: "OTP", secret: true },
  { id: 6, role: "button", label: "Pay ₹1,500.00" },
]);

test("user-step card: shown for each of PAYMENT, DSC and EVC with the act, the target and 2-4 facts", () => {
  const pay = approvalCard({ runId: "r1", gateId: "g1", pageSig: SIG, kind: "PAYMENT", site: "pay.example.com", facts: userStepFacts(PAY_PAGE, "PAYMENT", [6]) });
  const a = (pay.data as { approval: ApprovalPart }).approval;
  assert.equal(a.head, "Your step: pay on pay.example.com");
  assert.deepEqual(a.facts, ["Site: pay.example.com", "Amount: ₹1,500.00", "To: Acme Traders Pvt Ltd", GATE_CARD_TERMS.userStep]);
  for (const kind of ["DSC", "EVC"] as const) {
    const page = snapOf([{ id: 1, role: "heading", label: "Form GSTR-3B for March 2026" }, { id: 2, role: "button", label: kind === "DSC" ? "Submit with DSC" : "File with EVC" }]);
    const c = approvalCard({ runId: "r1", gateId: "g1", pageSig: SIG, kind, site: "services.gst.gov.in", facts: userStepFacts(page, kind, [2]) });
    assert.ok(parseTemplate(c).ok, kind);
    const p = (c.data as { approval: ApprovalPart }).approval;
    assert.match(p.head, kind === "DSC" ? /^Your step: sign with your DSC on / : /^Your step: verify with EVC on /);
    assert.ok(p.facts.includes("Document: Form GSTR-3B for March 2026"), `${kind}: the document is named`);
    assert.ok(p.facts.length >= 2 && p.facts.length <= 4);
  }
  // A page that shows nothing more: the card still has its 2 facts (site, whose step).
  const bare = (approvalCard({ runId: "r1", gateId: "g1", pageSig: SIG, kind: "EVC", site: "x.example" }).data as { approval: ApprovalPart }).approval;
  assert.deepEqual(bare.facts, ["Site: x.example", GATE_CARD_TERMS.userStep]);
});

test("user-step facts: kept page text only, never a field box or a secret box", () => {
  const f = userStepFacts(snapOf([
    { id: 1, role: "textbox", label: "Amount ₹99" },
    { id: 2, role: "textbox", label: "Payee name", secret: true },
    { id: 3, role: "button", label: "Pay now" },
  ]), "PAYMENT", [3]);
  assert.deepEqual(f, {}, "nothing the page does not show as text");
  assert.deepEqual(userStepFacts(PAY_PAGE, "SUBMIT"), {}, "only for the user's own steps");
  assert.deepEqual(userStepFacts(snapOf([{ id: 1, role: "button", label: "Pay ₹250 to Ravi Kumar" }]), "PAYMENT", [1]), { amount: "₹250", payee: "Ravi Kumar" });
});

test("user-step card: no approve-to-pay button exists in any state, and the schema refuses one", () => {
  for (const kind of ["PAYMENT", "DSC", "EVC"] as const) {
    const part = { runId: "r1", gateId: "g1", pageSig: SIG, kind };
    for (const state of ["open", "pressed", "handed", "done", "declined", "cancelled", "failed"] as const) {
      const types = (userStepButtons(part, state) ?? []).map((b) => b.action.type);
      assert.ok(!types.some((t) => t === "approve_click" || t === "draft_send"), `${kind} ${state}`);
    }
    assert.deepEqual((userStepButtons(part, "pressed") ?? []).map((b) => [b.label, b.action.type]), [["Hand back", "gate_hand_back"]]);
    const c = approvalCard({ runId: "r1", gateId: "g1", pageSig: SIG, kind, site: "pay.example.com" });
    const forged = { ...c, data: { ...(c.data as object), buttons: [{ label: "Pay", action: { type: "approve_click", runId: "r1", gateId: "g1", pageSig: SIG } }] } };
    assert.equal(parseTemplate(forged).ok, false, `${kind}: a card with an approve button is refused`);
    const withAct = { ...c, data: { ...(c.data as { approval: ApprovalPart }), approval: { ...(c.data as { approval: ApprovalPart }).approval, act: "Pay" } } };
    assert.equal(parseTemplate(withAct).ok, false, `${kind}: no act word either`);
  }
  // A SUBMIT card keeps its approve button.
  assert.ok(parseTemplate(approvalCard({ runId: "r1", gateId: "g1", pageSig: SIG, kind: "SUBMIT", target: { label: "Submit" }, site: "x.example" })).ok);
});

test("user-step card: the words per state (the card updates in place)", () => {
  const a = (approvalCard({ runId: "r1", gateId: "g1", pageSig: SIG, kind: "PAYMENT", site: "pay.example.com" }).data as { approval: ApprovalPart }).approval;
  assert.match(stateLine({ approval: a }, "pressed"), /^The tab is yours\. Pay there, then press Hand back\./);
  assert.match(stateLine({ approval: a }, "handed"), /reading the page/);
  assert.equal(stateLine({ approval: a }, "done"), "Done. I checked it on the page.");
  assert.match(stateLine({ approval: a }, "declined"), /Nothing was paid/);
  assert.match(stateLine({ approval: a }, "cancelled"), /new card is below/);
});

const card = (state: ApprovalPart["state"], o: Partial<ApprovalPart> = {}): ApprovalPart =>
  ({ runId: "r1", gateId: "g1", pageSig: SIG, kind: "PAYMENT", head: "Your step: pay on x", facts: ["Site: x", GATE_CARD_TERMS.userStep], state, ...o });
const take: UserStepPress = { type: "gate_take_control", gateId: "g1", pageSig: SIG };
const back: UserStepPress = { type: "gate_hand_back", gateId: "g1", pageSig: SIG };
const gate = { id: "g1", kind: "PAYMENT" };

test("press rules: only the card's own button, for its ONE gate on its ONE page", () => {
  assert.deepEqual(userStepVerdict(card("open"), take, { gate, pageSig: SIG }), { ok: true }, "Take control on the card's page");
  assert.deepEqual(userStepVerdict(card("open"), { ...take, gateId: "g2" }, { gate, pageSig: SIG }), { ok: false, why: "old" }, "another gate's press");
  assert.deepEqual(userStepVerdict(card("open"), take, { gate: { id: "g2", kind: "PAYMENT" }, pageSig: SIG }), { ok: false, why: "old" }, "the gate closed and another opened");
  assert.deepEqual(userStepVerdict(card("open"), take, { gate: null, pageSig: SIG }), { ok: false, why: "old" }, "no open gate");
  assert.deepEqual(userStepVerdict(card("open"), take, { gate: { id: "g1", kind: "SUBMIT" }, pageSig: SIG }), { ok: false, why: "old" }, "the gate is of another kind");
  assert.deepEqual(userStepVerdict(card("pressed"), take, { gate, pageSig: SIG }), { ok: false, why: "old" }, "a second press runs nothing");
  assert.deepEqual(userStepVerdict(card("open", { kind: "SUBMIT" }), take, { gate, pageSig: SIG }), { ok: false, why: "old" }, "not a user-step card");
  assert.deepEqual(userStepVerdict(card("open"), take, { gate, pageSig: undefined }), { ok: false, why: "away" }, "no page read: nothing taken");
});

test("press rules: a changed page cancels the card (a new card follows), whether the press or the page moved", () => {
  assert.deepEqual(userStepVerdict(card("open"), take, { gate, pageSig: OTHER }), { ok: false, why: "changed" }, "the page the server read is another");
  assert.deepEqual(userStepVerdict(card("open"), { ...take, pageSig: OTHER }, { gate, pageSig: SIG }), { ok: false, why: "changed" }, "a press for another page");
});

test("press rules: Hand back only after Take control on this card; Not now only while open", () => {
  assert.deepEqual(userStepVerdict(card("pressed"), back, { gate, pageSig: undefined }), { ok: true }, "the user had the tab: hand back (the agent reads the page after)");
  assert.deepEqual(userStepVerdict(card("open"), back, { gate, pageSig: SIG }), { ok: false, why: "old" }, "no hand back before a take");
  assert.deepEqual(userStepVerdict(card("handed"), back, { gate, pageSig: SIG }), { ok: false, why: "old" }, "handed back once");
  assert.deepEqual(userStepVerdict(card("open"), { type: "reject_click", gateId: "g1" }, { gate, pageSig: SIG }), { ok: true });
  assert.deepEqual(userStepVerdict(card("declined"), { type: "reject_click", gateId: "g1" }, { gate, pageSig: SIG }), { ok: false, why: "old" });
});

// dsc-live-handback
test("D-cloudrun7: a DSC card met in the live browser offers the user's own Chrome, never a sign button; other kinds are unchanged", () => {
  const ids = { runId: "r1", gateId: "g1", pageSig: "0123456789abcdef" };
  const c = approvalCard({ ...ids, kind: "DSC", site: "filing.example", live: true, facts: { document: "Form 1" } });
  const a = (c.data as { approval: ApprovalPart }).approval;
  assert.equal(a.live, true);
  assert.ok(a.facts.includes(GATE_CARD_TERMS.dscLive));
  assert.ok(parseTemplate(c), "the card is a valid template");
  const acts = (c.data as { buttons: { label: string; action: { type: string } }[] }).buttons.map((b) => [b.label, b.action.type]);
  assert.deepEqual(acts, [[GATE_CARD_TERMS.useMyChrome, "gate_use_my_chrome"], [GATE_CARD_TERMS.notNow, "reject_click"]]);
  assert.equal(userStepButtons(a, "pressed"), undefined, "once moved, nothing more to press here");
  assert.equal(stateLine({ approval: { ...a, state: "pressed" } }, "pressed"), GATE_CARD_TERMS.dscLiveMoved);
  // PAYMENT in the live browser keeps Take control (the user pays in the live view); DSC outside it is unchanged.
  const pay = approvalCard({ ...ids, kind: "PAYMENT", site: "shop.example", live: true });
  assert.equal((pay.data as { approval: ApprovalPart }).approval.live, undefined);
  assert.equal((pay.data as { buttons: { action: { type: string } }[] }).buttons[0]!.action.type, "gate_take_control");
  const own = approvalCard({ ...ids, kind: "DSC", site: "filing.example" });
  assert.equal((own.data as { buttons: { action: { type: string } }[] }).buttons[0]!.action.type, "gate_take_control");
  // The press rule: only an open live DSC card takes it.
  const gate = { gate: { id: "g1", kind: "DSC" }, pageSig: undefined };
  const press: UserStepPress = { type: "gate_use_my_chrome", gateId: "g1" };
  assert.deepEqual(userStepVerdict(a, press, gate), { ok: true }, "no page read is needed: nothing is pressed on the page");
  assert.deepEqual(userStepVerdict({ ...a, state: "pressed" }, press, gate), { ok: false, why: "old" });
  assert.deepEqual(userStepVerdict((own.data as { approval: ApprovalPart }).approval, press, gate), { ok: false, why: "old" }, "not on a card made in the user's Chrome");
});
