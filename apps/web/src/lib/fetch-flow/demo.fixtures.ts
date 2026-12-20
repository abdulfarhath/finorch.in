/**
 * D-fetchflow1, test and dev only: a scripted fetch shaped exactly like the real events (zFetchEvent), for the dev
 * page /dev/fetch-flow (screenshots and the video in .github/workflows/ui-shots.yml). Demo words only (W7), no real data.
 * `at`: ms after the start.
 */
import type { FetchEvent } from "@orchesh/shared";

const CHAT = null;
const T0 = 1_000_000;

export const DEMO_TIMELINE: readonly { at: number; event: FetchEvent }[] = [
  { at: 0, event: { type: "start", id: "f_demo_outlook", chatId: CHAT, source: "outlook", app: "Outlook", at: T0 } },
  { at: 300, event: { type: "start", id: "f_demo_spoint", chatId: CHAT, source: "onedrive", app: "OneDrive", at: T0 + 300 } },
  { at: 500, event: { type: "start", id: "f_demo_gmail", chatId: CHAT, source: "gmail", app: "Gmail", at: T0 + 500 } },
  { at: 1400, event: { type: "item", id: "f_demo_outlook", unit: "mail", title: "GST filing documents for November" } },
  { at: 1700, event: { type: "source", id: "f_demo_spoint", source: "sharepoint" } },
  { at: 1700, event: { type: "item", id: "f_demo_spoint", unit: "file", title: "Acme Pvt Ltd - Sales register Nov.xlsx" } },
  { at: 2200, event: { type: "item", id: "f_demo_outlook", unit: "mail", title: "Purchase invoices batch 2" } },
  { at: 2900, event: { type: "item", id: "f_demo_outlook", unit: "mail", title: "Re: E-way bills" } },
  { at: 3100, event: { type: "item", id: "f_demo_spoint", unit: "file", title: "GSTR-1 working.xlsx" } },
  { at: 3600, event: { type: "field", id: "f_demo_outlook", key: "session.gstin", label: "GSTIN", state: "reading" } },
  { at: 4200, event: { type: "error", id: "f_demo_gmail", why: "connect", retry: true, at: T0 + 4200 } },
  { at: 4500, event: { type: "field", id: "f_demo_outlook", key: "session.gstin", label: "GSTIN", state: "done" } },
  { at: 4700, event: { type: "field", id: "f_demo_outlook", key: "session.invoice_total", label: "Invoice total", state: "reading" } },
  { at: 5300, event: { type: "field", id: "f_demo_spoint", key: "file.sales_register", label: "Sales register Nov", state: "reading" } },
  { at: 5800, event: { type: "field", id: "f_demo_outlook", key: "session.invoice_total", label: "Invoice total", state: "done" } },
  { at: 6000, event: { type: "field", id: "f_demo_outlook", key: "session.due_date", label: "Due date", state: "reading" } },
  { at: 6800, event: { type: "field", id: "f_demo_spoint", key: "file.sales_register", label: "Sales register Nov", state: "done" } },
  { at: 7200, event: { type: "field", id: "f_demo_outlook", key: "session.due_date", label: "Due date", state: "done" } },
  { at: 7400, event: { type: "done", id: "f_demo_spoint", at: T0 + 7400 } },
  { at: 7800, event: { type: "done", id: "f_demo_outlook", at: T0 + 7800 } },
  // the user presses Try again on Gmail: the retry replaces the failed line
  { at: 9000, event: { type: "start", id: "f_demo_gmail2", chatId: CHAT, source: "gmail", app: "Gmail", at: T0 + 9000, retryOf: "f_demo_gmail" } },
  { at: 9800, event: { type: "item", id: "f_demo_gmail2", unit: "mail", title: "Bank statement November" } },
  { at: 10300, event: { type: "field", id: "f_demo_gmail2", key: "session.bank_balance", label: "Closing balance", state: "reading" } },
  { at: 10900, event: { type: "field", id: "f_demo_gmail2", key: "session.bank_balance", label: "Closing balance", state: "done" } },
  { at: 11200, event: { type: "done", id: "f_demo_gmail2", at: T0 + 11200 } },
];
export const DEMO_T0 = T0;

/** The named still states of the screenshots: how far into the timeline, and the clock then. */
export const DEMO_STATES = {
  connect: 600,
  fetch: 3200,
  read: 4000,
  error: 6100,
  done: 8000,
  folded: 14500,
} as const;
export type DemoState = keyof typeof DEMO_STATES;

export const demoEventsUntil = (ms: number): FetchEvent[] => DEMO_TIMELINE.filter((s) => s.at <= ms).map((s) => s.event);
