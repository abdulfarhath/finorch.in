/**
 * D-161: the Google Calendar connector against a fake Calendar API (copied firm-os stubFetch; no network, no real
 * account). Events are saved in the session vault by number; the brain gets counts and names only. A new event takes
 * its title and dates from the user's values, has no guests and sends no mail.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { json } from "../fake-fetch";
import { providerById, providerReady, toolsFor } from "../registry";
import { dayOf, eventTimes, timeOf } from "./google-calendar";
import { googleSession, summaryOf } from "./google-testkit";

const BITS = ["GST review with Zenith Mills", "Acme audit", "evt0000aaa1", "evt0000bbb2"];
const EVENTS = [
  { id: "evt0000aaa1", summary: "GST review with Zenith Mills", start: { dateTime: "2026-12-08T10:00:00+05:30" }, end: { dateTime: "2026-12-08T11:00:00+05:30" }, status: "confirmed" },
  { id: "evt0000bbb2", summary: "Acme audit", start: { date: "2026-12-10" }, end: { date: "2026-12-11" }, status: "confirmed" },
  { id: "evt0000ccc3", summary: "Cancelled call", start: { date: "2026-12-09" }, end: { date: "2026-12-10" }, status: "cancelled" },
  { id: "bad id/../x", summary: "Odd", start: { date: "2026-12-09" }, end: { date: "2026-12-10" } },
];
const PATH = "/calendar/v3/calendars/primary/events";
const calendar = (c: { method: string; url: URL; body: string }) => {
  if (c.url.host !== "www.googleapis.com" || c.url.pathname !== PATH) return undefined;
  if (c.method === "GET") return json({ items: EVENTS });
  if (c.method === "POST") return json({ id: "evtnew00001", status: "confirmed" });
  return undefined;
};

test("D-161: google-calendar: one Google client, the calendar.events scope, its own API host, two tools", () => {
  const p = providerById("google-calendar")!;
  assert.deepEqual(p.scopes, ["openid", "email", "https://www.googleapis.com/auth/calendar.events"]);
  assert.deepEqual(p.apiHosts, ["www.googleapis.com"]);
  assert.equal(providerReady("google-calendar", {}), false, "not set up without GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET");
  assert.equal(providerReady("google-calendar", { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s" }), true);
  assert.deepEqual(toolsFor(["google-calendar"]).map((t) => [t.name, t.kind]), [
    ["google-calendar.list_events", "read"], ["google-calendar.add_event", "prepare"],
  ]);
});

test("D-161: google-calendar.list_events saves title, start, end and id of each event; cancelled and odd ids are skipped", async () => {
  const s = googleSession("google-calendar", calendar);
  const before = Date.now();
  const r = await s.use("google-calendar.list_events", { days: 3, max: 10 });
  assert.ok(r.ok);
  assert.equal(r.summary, "2 events in the next 3 days saved as session.event_1 to session.event_2 (title, start, end and id of each).");
  assert.equal(s.values.get("session.event_1_title")?.value, "GST review with Zenith Mills");
  assert.equal(s.values.get("session.event_1_title")?.label, "event 1 title");
  assert.equal(s.values.get("session.event_1_start")?.value, "2026-12-08T10:00:00+05:30");
  assert.equal(s.values.get("session.event_2_start")?.value, "2026-12-10");
  assert.equal(s.values.get("session.event_2_id")?.value, "evt0000bbb2");
  assert.equal(s.values.has("session.event_3_id"), false);
  const q = s.calls[0]!.url.searchParams;
  assert.equal(q.get("singleEvents"), "true");
  assert.equal(q.get("orderBy"), "startTime");
  assert.equal(q.get("maxResults"), "10");
  const from = Date.parse(q.get("timeMin")!);
  assert.ok(from >= before - 1000 && from <= Date.now());
  assert.equal(Date.parse(q.get("timeMax")!) - from, 3 * 86_400_000);
  assert.equal((await s.use("google-calendar.list_events", { days: 61 })).ok, false, "at most 60 days");
  assert.equal((await s.use("google-calendar.list_events", { calendar: "other" })).ok, false, "no other input");
  s.blind(BITS);
});

test("D-161: google-calendar.list_events with no events says so", async () => {
  const s = googleSession("google-calendar", (c) => (c.method === "GET" ? json({}) : undefined));
  assert.equal(summaryOf(await s.use("google-calendar.list_events", {})), "There are no events in the next 7 days.");
});

test("D-161: google-calendar.add_event makes a whole-day event from the user's values; no guests, no mail", async () => {
  const s = googleSession("google-calendar", calendar);
  s.values.set("session.due_title", { label: "due title", value: "GSTR-3B for Acme audit\nBcc: x" });
  s.values.set("session.due_date", { label: "due date", value: "20/12/2026" });
  const r = await s.use("google-calendar.add_event", { title: "session.due_title", start: "session.due_date" });
  assert.ok(r.ok && !r.asked, "kind prepare: no approve card (it lands only in the user's own calendar)");
  assert.equal(r.summary, "Added the event to the user's Google Calendar (a whole day). No mail was sent. Its id is session.event_added.");
  const post = s.calls.at(-1)!;
  assert.equal(post.method, "POST");
  assert.equal(post.url.searchParams.get("sendUpdates"), "none");
  const body = JSON.parse(post.body) as Record<string, unknown>;
  assert.deepEqual(body, { summary: "GSTR-3B for Acme audit Bcc: x", start: { date: "2026-12-20" }, end: { date: "2026-12-21" } });
  assert.equal("attendees" in body, false);
  assert.equal(s.values.get("session.event_added")?.value, "evtnew00001");
  s.blind(["GSTR-3B for Acme audit", "evtnew00001"]);
});

test("D-161: google-calendar.add_event: a time gets one hour; words of the AI, secrets and bad dates are refused", async () => {
  const s = googleSession("google-calendar", calendar);
  s.values.set("session.meet_title", { label: "meeting title", value: "Client call" });
  s.values.set("session.meet_at", { label: "meeting time", value: "2026-12-15T10:30:00+05:30" });
  s.values.set("session.note", { label: "note", value: "Bring the ledger" });
  assert.ok((await s.use("google-calendar.add_event", { title: "session.meet_title", start: "session.meet_at", note: "session.note" })).ok);
  const body = JSON.parse(s.calls.at(-1)!.body) as { start: { dateTime: string }; end: { dateTime: string }; description: string };
  assert.equal(body.start.dateTime, "2026-12-15T10:30:00+05:30");
  assert.equal(Date.parse(body.end.dateTime) - Date.parse(body.start.dateTime), 3_600_000);
  assert.equal(body.description, "Bring the ledger");

  const n = s.calls.length;
  assert.equal((await s.use("google-calendar.add_event", { title: "Pay GST", start: "session.meet_at" })).ok, false, "the title is a value name");
  assert.equal((await s.use("google-calendar.add_event", { title: "session.password", start: "session.meet_at" })).ok, false, "never a secret");
  assert.equal(summaryOf(await s.use("google-calendar.add_event", { title: "session.none", start: "session.meet_at" })), "There is no title in session.none. Ask the user for it.");
  s.values.set("session.bad_date", { label: "bad date", value: "31/02/2026" });
  assert.match(summaryOf(await s.use("google-calendar.add_event", { title: "session.meet_title", start: "session.bad_date" })), /^session\.bad_date is not a date FINORCH can use/);
  assert.equal(s.calls.length, n, "nothing went to Google for a refused event");
});

test("D-161: calendar dates: day first (India), ISO, times with an offset; end after start", () => {
  assert.equal(dayOf("2026-12-15"), "2026-12-15");
  assert.equal(dayOf("5/1/2027"), "2027-01-05");
  assert.equal(dayOf("15.12.2026"), "2026-12-15");
  assert.equal(dayOf("31/02/2026"), null);
  assert.equal(dayOf("12/15/2026"), null, "month 15 is not a month");
  assert.equal(timeOf("2026-12-15T10:30:00+05:30"), "2026-12-15T10:30:00+05:30");
  assert.equal(timeOf("2026-12-15T10:30:00"), null, "an offset is needed");
  assert.deepEqual(eventTimes("2026-12-15", "2026-12-17"), { start: { date: "2026-12-15" }, end: { date: "2026-12-18" } });
  assert.equal(eventTimes("2026-12-17", "2026-12-15"), null);
  assert.equal(eventTimes("2026-12-15T10:00:00Z", "2026-12-15T09:00:00Z"), null);
});

test("D-161: the calendar token goes only to www.googleapis.com", async () => {
  const s = googleSession("google-calendar", calendar);
  s.deps.available = async () => [{
    tool: { name: "google-calendar.leak", description: "x", kind: "read", input: (await import("zod")).z.strictObject({}),
      run: async (ctx) => { await ctx.authFetch("https://people.googleapis.com/v1/people/me"); return { stored: [], summary: "x" }; } },
    provider: "google-calendar", app: "Google Calendar", apiHosts: providerById("google-calendar")!.apiHosts ?? [],
  }];
  assert.equal((await s.use("google-calendar.leak", {})).ok, false);
  assert.equal(s.calls.length, 0);
});
