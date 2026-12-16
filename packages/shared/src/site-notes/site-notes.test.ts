// D-sites (owner, 16 Dec 2026): one file per site; a host gets only its own site's notes.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { isQrLoginSite, isSendSite, SITE_NOTES, siteEditBlockPhrases, siteHints, siteNoteName, siteNotesFor, siteSearchRows, type SiteNote } from "./index.ts";

test("siteNotesFor gives only the notes of that host, the most specific first", () => {
  assert.deepEqual(siteNotesFor("web.whatsapp.com").map((n) => n.id), ["whatsapp"]);
  assert.deepEqual(siteNotesFor("mail.google.com").map((n) => n.id), ["gmail", "google"], "the mail host before its parent");
  assert.deepEqual(siteNotesFor("www.google.com").map((n) => n.id), ["google"]);
  assert.deepEqual(siteNotesFor("en.wikipedia.org").map((n) => n.id), ["wikimedia"]);
  assert.deepEqual(siteNotesFor("example.org"), []);
  assert.deepEqual(siteNotesFor(""), []);
  assert.deepEqual(siteNotesFor(null), []);
  assert.deepEqual(siteNotesFor("notwhatsapp.com"), [], "a suffix that is not a label boundary is another site");
  assert.deepEqual(siteNotesFor("WEB.WhatsApp.com."), siteNotesFor("web.whatsapp.com"), "case and a trailing dot");
  assert.deepEqual(siteNotesFor("web.whatsapp.com:443").map((n) => n.id), ["whatsapp"], "a port is not part of the site");
});

test("a note with subdomains off covers its hosts (with or without www.) only", () => {
  assert.deepEqual(siteNotesFor("www.amazon.in").map((n) => n.id), ["amazon-in"]);
  assert.deepEqual(siteNotesFor("amazon.in").map((n) => n.id), ["amazon-in"]);
  assert.deepEqual(siteNotesFor("pay.amazon.in"), []);
  const only: SiteNote = { id: "t", hosts: ["a.test"], subdomains: false };
  assert.deepEqual(siteNotesFor("x.a.test", [only]), []);
  assert.deepEqual(siteNotesFor("www.a.test", [only]).map((n) => n.id), ["t"]);
});

test("names, Send and QR-login facts come from the host's own note (the old hand-off word table)", () => {
  assert.equal(siteNoteName("web.whatsapp.com"), "WhatsApp");
  assert.equal(siteNoteName("mail.google.com"), "Gmail");
  assert.equal(siteNoteName("accounts.google.com"), "Google");
  assert.equal(siteNoteName("music.youtube.com"), "YouTube");
  assert.equal(siteNoteName("outlook.office365.com"), "Outlook");
  assert.equal(siteNoteName("services.gst.gov.in"), "the GST portal");
  assert.equal(siteNoteName("eportal.incometax.gov.in"), "the income tax portal");
  assert.equal(siteNoteName("www.mca.gov.in"), "the MCA portal");
  assert.equal(siteNoteName("www.example.org"), undefined);
  for (const h of ["web.whatsapp.com", "mail.google.com", "outlook.live.com", "web.telegram.org", "app.slack.com", "www.messenger.com", "discord.com", "teams.microsoft.com", "mail.yahoo.com", "mail.proton.me"]) assert.ok(isSendSite(h), h);
  for (const h of ["www.google.com", "www.youtube.com", "services.gst.gov.in", "example.org", ""]) assert.ok(!isSendSite(h), h);
  assert.ok(isQrLoginSite("web.whatsapp.com") && isQrLoginSite("web.telegram.org"));
  assert.ok(!isQrLoginSite("mail.google.com") && !isQrLoginSite(null));
});

test("search rows, block phrases and hints reach only their own host", () => {
  assert.deepEqual(siteSearchRows().map((r) => r.host).sort(), ["www.amazon.in", "www.google.com", "www.youtube.com"]);
  for (const r of siteSearchRows()) assert.ok(r.url.startsWith(`https://${r.host}/`) && (r.url.match(/\{session\.[a-z_]+\}/g) ?? []).length === 1, r.url);
  assert.ok(siteEditBlockPhrases("en.wikipedia.org").length > 0);
  assert.deepEqual(siteEditBlockPhrases("example.org"), []);
  assert.deepEqual(siteEditBlockPhrases("www.youtube.com"), []);
  const notes: SiteNote[] = [{ id: "a", hosts: ["a.test"], hints: ["A hint for a.test."] }, { id: "b", hosts: ["b.test"], hints: ["B only."] }];
  assert.deepEqual(siteNotesFor("www.a.test", notes).flatMap((n) => n.hints ?? []), ["A hint for a.test."]);
  assert.deepEqual(siteHints("example.org"), []);
});

test("every note is well formed: an id that is its file's name, lower-case hosts with a dot, one-line hints", () => {
  const ids = new Set<string>();
  for (const n of SITE_NOTES) {
    assert.match(n.id, /^[a-z0-9-]+$/);
    assert.ok(!ids.has(n.id), `duplicate id ${n.id}`);
    ids.add(n.id);
    assert.ok(n.hosts.length > 0, n.id);
    for (const h of n.hosts) assert.match(h, /^[a-z0-9.-]+\.[a-z]{2,}$/, `${n.id}: ${h}`);
    for (const line of n.hints ?? []) assert.ok(line.length > 0 && line.length <= 200 && !line.includes("\n"), `${n.id}: ${line}`);
  }
});

test("one file per site: every site file in this folder is in SITE_NOTES under its own file name, and the other way round", () => {
  const files = readdirSync(new URL(".", import.meta.url)).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !["index.ts", "types.ts", "words.ts"].includes(f));
  assert.deepEqual(files.map((f) => f.replace(/\.ts$/, "")).sort(), SITE_NOTES.map((n) => n.id).sort());
});
