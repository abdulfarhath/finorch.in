/**
 * D-161 review: a second list or search reuses the numbers (`session.mail_1_*`, `session.contact_1_*`). A field the new
 * item does not have must not keep the old item's value: the AI would take Ravi's mail address for Sita, or send a
 * reply prepared for the mail that was number 1 before. Fake Google (copied firm-os stubFetch); no network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { json, type Call } from "../fake-fetch";
import { googleSession, summaryOf } from "./google-testkit";

const b64u = (s: string) => Buffer.from(s, "utf8").toString("base64url");

test("D-161 review: a second contacts search does not keep the old contact's mail address or phone", async () => {
  const RAVI = { names: [{ displayName: "Ravi Kumar" }], emailAddresses: [{ value: "ravi@zenith.example" }], phoneNumbers: [{ value: "+919800000001" }] };
  const SITA = { names: [{ displayName: "Sita Iyer" }] };
  const s = googleSession("google-contacts", (c: Call) => {
    if (c.url.pathname !== "/v1/people:searchContacts") return undefined;
    const q = c.url.searchParams.get("query");
    return json({ results: q === "Ravi" ? [{ person: RAVI }] : q === "Sita" ? [{ person: SITA }] : [] });
  });
  assert.ok((await s.use("google-contacts.search", { name: "Ravi" })).ok);
  assert.equal(s.values.get("session.contact_1_email")?.value, "ravi@zenith.example");
  assert.ok((await s.use("google-contacts.search", { name: "Sita" })).ok);
  assert.equal(s.values.get("session.contact_1_name")?.value, "Sita Iyer");
  assert.notEqual(s.values.get("session.contact_1_email")?.value, "ravi@zenith.example", "Sita has no mail address");
  assert.notEqual(s.values.get("session.contact_1_phone")?.value, "+919800000001", "Sita has no phone");
  s.blind(["Ravi Kumar", "ravi@zenith.example", "+919800000001", "Sita Iyer"]);
});

test("D-161 review: a second unread list clears mail 1's old subject, text and prepared reply", async () => {
  let round = 1;
  const MAIL = {
    one: { id: "m1aaaaaa", from: "Acme <accounts@acme.example>", subject: "Invoice overdue", date: "Mon, 1 Dec 2026 10:00:00 +0530" },
    two: { id: "m2bbbbbb", from: "Ravi <ravi@zenith.example>", subject: "", date: "Tue, 2 Dec 2026 11:00:00 +0530" },
  };
  const s = googleSession("gmail", (c: Call) => {
    if (c.url.host !== "gmail.googleapis.com") return undefined;
    const p = c.url.pathname;
    const m = round === 1 ? MAIL.one : MAIL.two;
    if (p === "/gmail/v1/users/me/messages") return json({ messages: [{ id: m.id }] });
    if (p === `/gmail/v1/users/me/messages/${m.id}`) {
      const headers = [{ name: "From", value: m.from }, { name: "Date", value: m.date }, ...(m.subject ? [{ name: "Subject", value: m.subject }] : [])];
      return json({ id: m.id, threadId: `t${m.id}`, payload: { mimeType: "text/plain", headers, body: { data: b64u("Pay now") } } });
    }
    if (p === "/gmail/v1/users/me/drafts" && c.method === "POST") return json({ id: "r-draft-0001" });
    return undefined;
  });
  await s.use("gmail.list_unread", {});
  await s.use("gmail.read", { mail: "mail_1" });
  s.values.set("session.reply_text", { label: "reply text", value: "Paid." });
  assert.ok((await s.use("gmail.prepare_reply", { mail: "mail_1", text: "session.reply_text" })).ok);
  assert.equal(s.values.get("session.mail_1_reply")?.value, "r-draft-0001");

  round = 2;
  assert.ok((await s.use("gmail.list_unread", {})).ok);
  assert.equal(s.values.get("session.mail_1_id")?.value, "m2bbbbbb");
  assert.notEqual(s.values.get("session.mail_1_subject")?.value, "Invoice overdue", "the new mail 1 has no subject");
  assert.notEqual(s.values.get("session.mail_1_text")?.value, "Pay now", "the old mail's text is not the new mail 1's");
  assert.notEqual(s.values.get("session.mail_1_reply_to")?.value, "accounts@acme.example");
  // The reply prepared for the old mail 1 cannot be sent as a reply to the new mail 1.
  const before = s.madeCalls.length;
  const r = await s.use("gmail.send_reply", { reply: "session.mail_1_reply" });
  if (r.ok && r.asked) {
    const done = await s.approve(before);
    assert.equal(summaryOf(done), "There is no prepared reply to mail 1.");
  }
  assert.equal(s.calls.filter((c) => c.url.pathname.endsWith("/drafts/send")).length, 0, "nothing was sent");
  s.blind(["Invoice overdue", "accounts@acme.example", "ravi@zenith.example", "Pay now", "Paid."]);
});

test("D-161 review: a second calendar list does not keep an old event's start or end", async () => {
  let round = 1;
  const s = googleSession("google-calendar", (c: Call) => {
    if (c.url.host !== "www.googleapis.com" || c.method !== "GET") return undefined;
    return json({ items: round === 1
      ? [{ id: "evt0000aaa1", summary: "Audit", start: { date: "2026-12-10" }, end: { date: "2026-12-11" } }]
      : [{ id: "evt0000bbb2", summary: "Call", start: {}, end: {} }] });
  });
  await s.use("google-calendar.list_events", {});
  round = 2;
  await s.use("google-calendar.list_events", {});
  assert.equal(s.values.get("session.event_1_id")?.value, "evt0000bbb2");
  assert.notEqual(s.values.get("session.event_1_start")?.value, "2026-12-10");
  assert.notEqual(s.values.get("session.event_1_end")?.value, "2026-12-11");
});
