/**
 * Unit tests of the refusals that come BEFORE the ask / send (they need no database). The ask-once and send paths run
 * against a real database in bench/scenarios/workflow-send.bench.ts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Tx } from "@orchesh/db";
import type { WorkflowBlock } from "@orchesh/shared";
import { addressesIn, makeEmailExecutor } from "./email";
import { ownerAskCard } from "./owner-ask";
import type { MailSender, OutgoingMail, WorkflowCtx, WorkflowScope } from "./types";

type EmailBlock = Extract<WorkflowBlock, { kind: "email" }>;
process.env.BETTER_AUTH_SECRET = "unit-test-secret-aaaaaaaaaaaaaaaaaaaa";
const tx = {} as Tx;
const ctx: WorkflowCtx = { userId: "u", workflowId: "w", workflowRunId: "r", sessionId: "s", chatId: null, free: true };

const values: Record<string, string> = {
  "session.client_email": "chinnu.kumar@example.com", "session.client_name": "Chinnu Kumar", "session.period": "November 2026", "session.bad_email": "not-an-email",
  "session.newline_email": "a@x.in\r\nBcc: z@evil.com", "session.password_gst": "hunter22!",
};
const scope: WorkflowScope = {
  async get(n) { return values[n] ?? null; },
  async put() {},
  async file(n) { return n === "file.gstr2b" ? { fileName: "gstr2b.xlsx", mime: "application/vnd.ms-excel", bytes: new Uint8Array([1]) } : null; },
};

function setup() {
  const sent: OutgoingMail[] = [];
  const sender: MailSender = { async name() { return "Gmail"; }, async send(_t, _u, m) { sent.push(m); return { ok: true }; } };
  return { sent, ex: makeEmailExecutor({ sender }) };
}
const block = (o: Partial<EmailBlock> = {}): EmailBlock => ({
  id: "b1", label: "Email the client", onFail: "stop", inputs: {}, kind: "email", to: ["session.client_email"],
  subject: "GSTR-2B for {session.period}", body: "Hello {session.client_name}, the file is attached.", attachments: ["file.gstr2b"], ...o,
});
const note = async (b: EmailBlock) => {
  const { sent, ex } = setup();
  const r = await ex.run(tx, ctx, b, scope);
  assert.equal(r.kind, "ended");
  assert.equal(sent.length, 0, "nothing was sent");
  return r.kind === "ended" ? { outcome: r.outcome, note: r.note ?? "" } : null;
};

test("addressesIn: a list is fine, a header injection or a non-address is not", () => {
  assert.deepEqual(addressesIn("A@X.in, b@y.in;a@x.in"), ["a@x.in", "b@y.in"]);
  assert.equal(addressesIn("a@x.in\r\nBcc: z@evil.com"), null);
  assert.equal(addressesIn("not-an-email"), null);
  assert.equal(addressesIn("  "), null);
});

test("a missing value fails by its NAME, never a value", async () => {
  const r = await note(block({ to: ["session.nobody"] }));
  assert.equal(r?.outcome, "failed");
  assert.match(r!.note, /session\.nobody/);
  const t = await note(block({ body: "Hi {session.missing_thing}" }));
  assert.match(t!.note, /session\.missing_thing/);
});

test("a bad address and a line break are refused by name", async () => {
  assert.match((await note(block({ to: ["session.bad_email"] })))!.note, /session\.bad_email.*not an email/);
  assert.match((await note(block({ to: ["session.newline_email"] })))!.note, /session\.newline_email.*line break/);
});

test("a template that already holds a real value is refused (R2)", async () => {
  for (const body of ["Dear Chinnu, see the file", "Dear Kumar, see the file", "Write to chinnu.kumar@example.com", "Dear {session.client_name} (Chinnu)"]) {
    const r = await note(block({ body }));
    assert.match(r!.note, /real value/, body);
  }
  assert.match((await note(block({ subject: "Report {session.period} November 2026" })))!.note, /real value/);
});

test("a template of names only passes the value check; a secret is never used", async () => {
  const { ex } = setup();
  // reaches the gate (which needs a database) only after every check passed: here it throws on the fake tx
  await assert.rejects(ex.run(tx, ctx, block(), scope), TypeError);
  assert.match((await note(block({ body: "pw {session.password_gst}" })))!.note, /secret/);
});

test("a missing file and no connected mail are plain failures", async () => {
  assert.match((await note(block({ attachments: ["file.nothing"] })))!.note, /file\.nothing/);
  const ex = makeEmailExecutor({ sender: { async name() { return null; }, async send() { return { ok: true }; } } });
  const r = await ex.run(tx, ctx, block(), scope);
  assert.deepEqual(r, { kind: "ended", outcome: "failed", note: "No mail is connected. Connect Gmail or Outlook first." });
});

test("the owner's ask card shows the address on line 2; line 1 and the buttons carry none", () => {
  const card = ownerAskCard("0190a000-0000-7000-8000-000000000001", { label: "Email the client", kind: "email", shows: ["chinnu@example.com"], fresh: true });
  const [first, , second] = (card.data as { markdown: string }).markdown.split("\n");
  assert.ok(!first!.includes("@"));
  assert.match(second!, /chinnu@example\.com/);
  assert.ok(!JSON.stringify((card.data as { buttons: unknown }).buttons).includes("chinnu"));
});
