/**
 * D-161: the Google Contacts connector (People API) against a fake People API (copied firm-os stubFetch; no network,
 * no real account). People are saved in the session vault by number; the brain gets counts and names only. Read only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { json, type Call } from "../fake-fetch";
import { providerById, toolsFor } from "../registry";
import { googleSession, summaryOf } from "./google-testkit";

const BITS = ["Ravi Kumar", "ravi@zenith.example", "+919800000001", "Asha Rao", "asha@acme.example"];
const RAVI = {
  resourceName: "people/c1",
  names: [{ displayName: "Ravi Kumar", metadata: { primary: true } }],
  emailAddresses: [{ value: "old@zenith.example" }, { value: "ravi@zenith.example", metadata: { primary: true } }],
  phoneNumbers: [{ value: "098000 00001", canonicalForm: "+919800000001", metadata: { primary: true } }],
};
const ASHA = { resourceName: "people/c2", names: [{ displayName: "Asha Rao" }], emailAddresses: [{ value: "asha@acme.example" }] };
const EMPTY = { resourceName: "people/c3" };

const people = (c: Call) => {
  if (c.url.host !== "people.googleapis.com" || c.method !== "GET") return undefined;
  if (c.url.pathname === "/v1/people:searchContacts") {
    const q = c.url.searchParams.get("query");
    if (q === "") return json({});
    return json({ results: q === "Ravi" ? [{ person: RAVI }, { person: EMPTY }] : [] });
  }
  if (c.url.pathname === "/v1/people/me/connections") return json({ connections: [ASHA, EMPTY, RAVI], totalPeople: 3 });
  return undefined;
};

test("D-161: google-contacts: one Google client, the read-only contacts scope, the People API host, two read tools", () => {
  const p = providerById("google-contacts")!;
  assert.deepEqual(p.scopes, ["openid", "email", "https://www.googleapis.com/auth/contacts.readonly"]);
  assert.deepEqual(p.apiHosts, ["people.googleapis.com"]);
  assert.deepEqual(toolsFor(["google-contacts"]).map((t) => [t.name, t.kind]), [["google-contacts.search", "read"], ["google-contacts.list", "read"]]);
});

test("D-161: google-contacts.search warms the cache first, then saves name, primary mail and phone of each match", async () => {
  const s = googleSession("google-contacts", people);
  const r = await s.use("google-contacts.search", { name: "Ravi", max: 5 });
  assert.ok(r.ok);
  assert.equal(r.summary, "1 contact found, saved as session.contact_1 (name, mail address and phone of each, when the contact has it).");
  assert.equal(s.calls.length, 2);
  assert.equal(s.calls[0]!.url.searchParams.get("query"), "", "the warmup request (People API docs)");
  const q = s.calls[1]!.url.searchParams;
  assert.equal(q.get("query"), "Ravi");
  assert.equal(q.get("pageSize"), "5");
  assert.equal(q.get("readMask"), "names,emailAddresses,phoneNumbers");
  assert.equal(s.values.get("session.contact_1_name")?.value, "Ravi Kumar");
  assert.equal(s.values.get("session.contact_1_email")?.value, "ravi@zenith.example", "the primary address");
  assert.equal(s.values.get("session.contact_1_phone")?.value, "+919800000001");
  assert.equal(s.values.get("session.contact_1_email")?.label, "contact 1 mail address");
  assert.equal(s.values.has("session.contact_2_name"), false, "a person with no name, mail or phone is skipped");
  assert.equal((await s.use("google-contacts.search", { name: "Ravi", max: 31 })).ok, false, "pageSize is at most 30");
  s.blind(BITS);
});

test("D-161: google-contacts.search reads a value name for the search text; the brain never sees it", async () => {
  const s = googleSession("google-contacts", people);
  s.values.set("session.client_name", { label: "client name", value: "Ravi" });
  assert.ok((await s.use("google-contacts.search", { name: "session.client_name" })).ok);
  assert.equal(s.calls.at(-1)!.url.searchParams.get("query"), "Ravi");
  assert.equal(summaryOf(await s.use("google-contacts.search", { name: "session.nobody" })), "There is no value session.nobody.");
  assert.equal(summaryOf(await s.use("google-contacts.search", { name: "Zed" })), "No contact matches.");
  const n = s.calls.length;
  assert.equal(summaryOf(await s.use("google-contacts.search", { name: "session.password" })), "There is no value session.password.", "a secret name is never read");
  assert.equal(s.calls.length, n, "nor sent to Google as words");
  s.blind(BITS);
});

test("D-161: google-contacts.list saves the contacts A to Z, skipping empty ones", async () => {
  const s = googleSession("google-contacts", people);
  const r = await s.use("google-contacts.list", { max: 10 });
  assert.ok(r.ok);
  assert.equal(r.summary, "2 contacts saved as session.contact_1 to session.contact_2 (name, mail address and phone of each, when the contact has it).");
  const q = s.calls[0]!.url.searchParams;
  assert.equal(q.get("personFields"), "names,emailAddresses,phoneNumbers");
  assert.equal(q.get("sortOrder"), "FIRST_NAME_ASCENDING");
  assert.equal(s.values.get("session.contact_1_name")?.value, "Asha Rao");
  assert.equal(s.values.has("session.contact_1_phone"), false, "only the fields the contact has");
  assert.equal(s.values.get("session.contact_2_email")?.value, "ravi@zenith.example");
  assert.equal((await s.use("google-contacts.list", { max: 101 })).ok, false);
  s.blind(BITS);
});

test("D-161: a People API error fails the tool with a plain line (no answer text, no token)", async () => {
  const s = googleSession("google-contacts", () => json({ error: { message: "Ravi Kumar quota" } }, 429));
  const r = await s.use("google-contacts.list", {});
  assert.equal(r.ok, false);
  s.blind(BITS);
});
