/**
 * D-161: the Google Calendar connector. Own fetch calls to the official Calendar API v3
 * (www.googleapis.com/calendar/v3, the user's "primary" calendar); no third-party code.
 * Scopes: openid email calendar.events (read the events and add one; Google lists it as a "sensitive" scope).
 *
 * Value-blind (R2/R3): the brain names events by number (`session.event_3_title`); code keeps the real title, start,
 * end and id in the session vault and returns counts and names only. A new event takes its title and date from values
 * the user gave (`session.due_date`), never words of the AI. A new event has no guests and Google sends no mail
 * (sendUpdates=none): it lands only in the user's own calendar, so it is kind "prepare", not "send".
 */
import { type ConnectorTool } from "@orchesh/shared";
import { z } from "zod";
import { registerProvider, registerTools } from "../registry";
import { GOOGLE_ID_RE, googleProvider, isValueName, okJson, plural, putOrClear } from "./google";

// shortcut: the "primary" calendar only — upgrade: a calendar input from a calendarList tool (SHORTCUTS 295)
export const CALENDAR_API = "https://www.googleapis.com/calendar/v3/calendars/primary";
export const CALENDAR_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/calendar.events"] as const;

registerProvider(googleProvider({ id: "google-calendar", name: "Google Calendar", scopes: CALENDAR_SCOPES, apiHosts: ["www.googleapis.com"] }));

const zValueName = z.string().refine(isValueName, "a value name: session.<name>");
const DAY_MS = 86_400_000;
const oneLine = (s: string) => s.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim();

type When = { date?: string; dateTime?: string };
type Event = { id?: string; summary?: string; start?: When; end?: When; status?: string };

/** "2026-12-15", "15/12/2026", "15-12-2026" or "15.12.2026" (Indian order: day first) -> "2026-12-15"; else null. */
export function dayOf(s: string): string | null {
  const t = s.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : dmy ? [dmy[3], dmy[2], dmy[1]] : [];
  if (!y || !m || !d) return null;
  const day = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const back = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(back.getTime()) && back.toISOString().slice(0, 10) === day ? day : null;
}

/** An RFC 3339 time with an offset ("2026-12-15T10:30:00+05:30"), as Google asks; else null. */
export function timeOf(s: string): string | null {
  const t = s.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(t)) return null;
  return Number.isNaN(new Date(t).getTime()) || !dayOf(t.slice(0, 10)) ? null : t;
}

/** The start and end Google needs: a whole day (end = the next day, Google's end is exclusive) or a time (+1 hour). */
export function eventTimes(start: string, end?: string | null): { start: When; end: When } | null {
  const day = dayOf(start);
  if (day) {
    const last = end ? dayOf(end) : day;
    if (!last || last < day) return null;
    return { start: { date: day }, end: { date: new Date(Date.parse(`${last}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10) } };
  }
  const at = timeOf(start);
  if (!at) return null;
  const until = end ? timeOf(end) : new Date(Date.parse(at) + 3_600_000).toISOString();
  if (!until || Date.parse(until) <= Date.parse(at)) return null;
  return { start: { dateTime: at }, end: { dateTime: until } };
}

const whenText = (w: When | undefined) => oneLine(w?.dateTime ?? w?.date ?? "");

const listEvents: ConnectorTool<{ days?: number; max?: number }> = {
  name: "google-calendar.list_events",
  description: "List the events in the user's Google Calendar from now for the next days (days 1-60, default 7; max 1-50, default 20). Saves title, start, end and id of each as session.event_<n>_title, _start, _end, _id.",
  kind: "read",
  input: z.strictObject({ days: z.number().int().min(1).max(60).optional(), max: z.number().int().min(1).max(50).optional() }),
  async run(ctx, input) {
    const days = input.days ?? 7;
    const max = input.max ?? 20;
    const now = Date.now();
    const q = new URLSearchParams({
      timeMin: new Date(now).toISOString(), timeMax: new Date(now + days * DAY_MS).toISOString(),
      singleEvents: "true", orderBy: "startTime", maxResults: String(max),
      fields: "items(id,summary,start,end,status)",
    });
    const r = await okJson<{ items?: Event[] }>(await ctx.authFetch(`${CALENDAR_API}/events?${q}`), "calendar list");
    const events = (r.items ?? []).filter((e) => e.id && GOOGLE_ID_RE.test(e.id) && e.status !== "cancelled").slice(0, max);
    if (!events.length) return { stored: [], summary: `There are no events in the next ${plural(days, "day")}.` };
    let n = 0;
    for (const e of events) {
      n++;
      await ctx.putValue(`event_${n}_id`, `event ${n} id`, e.id!);
      await ctx.putValue(`event_${n}_title`, `event ${n} title`, oneLine(e.summary ?? "") || "(no title)");
      await putOrClear(ctx, `event_${n}_start`, `event ${n} start`, whenText(e.start));
      await putOrClear(ctx, `event_${n}_end`, `event ${n} end`, whenText(e.end));
    }
    const names = n === 1 ? "session.event_1" : `session.event_1 to session.event_${n}`;
    return { stored: [], summary: `${plural(n, "event")} in the next ${plural(days, "day")} saved as ${names} (title, start, end and id of each).` };
  },
};

const addEvent: ConnectorTool<{ title: string; start: string; end?: string; note?: string }> = {
  name: "google-calendar.add_event",
  description: "Add an event to the user's own Google Calendar (no guests, no mail is sent). title, start, end (optional), note (optional): value names the user gave (session.x). start/end: a date (2026-12-15 or 15/12/2026, a whole day) or a time with offset (2026-12-15T10:30:00+05:30, default 1 hour). Saves its id as session.event_added.",
  kind: "prepare",
  input: z.strictObject({ title: zValueName, start: zValueName, end: zValueName.optional(), note: zValueName.optional() }),
  async run(ctx, input) {
    const title = oneLine((await ctx.getValue?.(input.title)) ?? "").slice(0, 300);
    if (!title) return { stored: [], summary: `There is no title in ${input.title}. Ask the user for it.` };
    const start = await ctx.getValue?.(input.start);
    if (!start?.trim()) return { stored: [], summary: `There is no date in ${input.start}. Ask the user for it.` };
    const end = input.end ? await ctx.getValue?.(input.end) : null;
    if (input.end && !end?.trim()) return { stored: [], summary: `There is no date in ${input.end}. Ask the user for it.` };
    const times = eventTimes(start, end);
    if (!times) {
      return { stored: [], summary: `${input.start}${input.end ? ` or ${input.end}` : ""} is not a date FINORCH can use (a day as year-month-day or day/month/year, or a time with its offset from UTC; the end after the start). Ask the user for it.` };
    }
    const note = input.note ? ((await ctx.getValue?.(input.note)) ?? "").slice(0, 8000) : "";
    const made = await okJson<{ id?: string }>(await ctx.authFetch(`${CALENDAR_API}/events?sendUpdates=none`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ summary: title, ...(note ? { description: note } : {}), ...times }),
    }), "calendar add");
    if (!made.id || !GOOGLE_ID_RE.test(made.id)) throw new Error("calendar add: no id");
    await ctx.putValue("event_added", "the added event", made.id);
    return { stored: [], summary: `Added the event to the user's Google Calendar (${times.start.date ? "a whole day" : "a time"}). No mail was sent. Its id is session.event_added.` };
  },
};

export const CALENDAR_TOOLS = [listEvents, addEvent] as unknown as ConnectorTool[];
registerTools("google-calendar", CALENDAR_TOOLS);
