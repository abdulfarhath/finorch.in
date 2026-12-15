// Panel spec 3 + 4 (owner, 15 Dec 2026): the approval card and the draft card (pure parts: words, buttons, bindings, states).
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTemplate } from "../../components/templates/parse";
import { approvalCard, actWords, draftCard, draftNames, GATE_CARD_TERMS, isDraftGate, stateLine } from "./gate-cards";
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
    assert.deepEqual(buttonsOf(c), [], `${kind}: no button at all`);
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
