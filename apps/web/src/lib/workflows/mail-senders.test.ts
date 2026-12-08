import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import type { Tx } from "@orchesh/db";
import { json, stubFetch } from "../connections/fake-fetch";
import { memStore } from "../connections/testkit";
import { connectedMailSender, gmailSender, mailMime, outlookSender, smtpSender } from "./mail-senders";

process.env.KEY_PROVIDER = "local";
process.env.LOCAL_MASTER_KEY = randomBytes(32).toString("base64");
const tx = {} as Tx;
const mail = { to: ["a@x.in", "b@y.in"], subject: "GSTR-2B Août", text: "Hello\nsecond line", attachments: [{ fileName: "a\r\nb/c.pdf", mime: "application/pdf", bytes: new Uint8Array([1, 2, 3]) }] };

async function store(...providers: string[]) {
  const s = memStore();
  for (const p of providers) await s.saveTokens(p, { access_token: `tok-${p}` }, { scopes: [], accountLabel: null });
  return s;
}

test("mailMime: one line headers, a multipart with the file, no CR/LF in the file name", () => {
  const m = mailMime(mail, "BOUND");
  assert.match(m, /^To: a@x\.in, b@y\.in\r\nSubject: =\?UTF-8\?B\?/);
  assert.match(m, /Content-Type: multipart\/mixed; boundary="BOUND"/);
  assert.match(m, /filename="a b_c\.pdf"/);
  assert.match(m, /--BOUND--\r\n$/);
  assert.ok(!/filename="[^"]*[\r\n]/.test(m));
});

test("gmail: raw message goes to gmail.googleapis.com with the connector's token", async () => {
  const s = await store("gmail");
  const f = stubFetch((c) => (c.url.host === "gmail.googleapis.com" && c.url.pathname.endsWith("/messages/send") ? json({ id: "m1" }) : undefined));
  const r = await gmailSender({ store: () => s, fetch: f.fetch }).send(tx, "u", mail);
  assert.deepEqual(r, { ok: true });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]!.headers.get("authorization"), "Bearer tok-gmail");
  const raw = Buffer.from((JSON.parse(f.calls[0]!.body) as { raw: string }).raw, "base64url").toString("utf8");
  assert.match(raw, /To: a@x\.in, b@y\.in/);
});

test("outlook: Graph sendMail with a fileAttachment; a 401 gets one more try, then the link is expired", async () => {
  const s = await store("outlook");
  const f = stubFetch((c) => (c.url.host === "graph.microsoft.com" && c.url.pathname === "/v1.0/me/sendMail" ? new Response(null, { status: 202 }) : undefined));
  assert.deepEqual(await outlookSender({ store: () => s, fetch: f.fetch }).send(tx, "u", mail), { ok: true });
  const body = JSON.parse(f.calls[0]!.body) as { message: { toRecipients: unknown[]; attachments: { name: string; contentBytes: string }[] } };
  assert.equal(body.message.toRecipients.length, 2);
  assert.equal(body.message.attachments[0]!.contentBytes, Buffer.from([1, 2, 3]).toString("base64"));
  const dead = stubFetch(() => new Response("{}", { status: 401 }));
  const r = await outlookSender({ store: () => s, fetch: dead.fetch }).send(tx, "u", mail);
  assert.equal(r.ok, false);
  assert.equal(s.rows.get("outlook")!.status, "expired");
});

test("outlook refuses a file over Graph's inline limit before any call", async () => {
  const s = await store("outlook");
  const f = stubFetch();
  const big = { ...mail, attachments: [{ fileName: "big.bin", mime: "application/octet-stream", bytes: new Uint8Array(3 * 1024 * 1024 + 1) }] };
  const r = await outlookSender({ store: () => s, fetch: f.fetch }).send(tx, "u", big);
  assert.equal(r.ok, false);
  assert.equal(f.calls.length, 0);
});

test("connectedMailSender picks the connected one; none connected is a plain no", async () => {
  const none = connectedMailSender({ store: () => memStore() });
  assert.equal(await none.name(tx, "u"), null);
  assert.deepEqual(await none.send(tx, "u", mail), { ok: false, note: "No mail is connected." });
  const s = await store("outlook");
  assert.equal(await connectedMailSender({ store: () => s }).name(tx, "u"), "Outlook");
  const both = await store("outlook", "gmail");
  assert.equal(await connectedMailSender({ store: () => both }).name(tx, "u"), "Gmail");
  const expired = await store("gmail");
  expired.rows.get("gmail")!.status = "expired";
  assert.equal(await connectedMailSender({ store: () => expired }).name(tx, "u"), null);
});

test("smtp: the default transport refuses; an injected one gets the finished message", async () => {
  const cfg = { host: "smtp.x.in", port: 587, user: "me", from: "me@x.in" };
  const refuse = smtpSender({ config: async () => ({ cfg, secret: "pw" }) });
  assert.equal((await refuse.send(tx, "u", mail)).ok, false);
  const seen: string[] = [];
  const ok = smtpSender({ config: async () => ({ cfg, secret: "pw" }), transport: { async deliver(_c, _s, o) { seen.push(o.raw); } } });
  assert.deepEqual(await ok.send(tx, "u", mail), { ok: true });
  assert.match(seen[0]!, /^From: me@x\.in\r\nTo: /);
  assert.equal(await smtpSender({ config: async () => null }).name(tx, "u"), null);
});
