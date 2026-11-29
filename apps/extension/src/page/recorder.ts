// B5.8 Teach recorder in the page (docs/05 §2). Records what the user does during a demonstration as
// value-blind events: element ids in a fresh snapshot, bind names, never a typed value or its hash (R2, R3).
// Local bind match: the server sends `{ bind, hash }` pairs at record start (hash = bindHash(salt, profile value));
// a typed value is hashed here, compared, and dropped. Only the matching bind name leaves the page.
import { type Binds, type GateKind, type TraceEvent, zActOp, zBinds, zTraceRole } from "@orchesh/shared";
import { type Role, type Snapshot, textHash } from "@orchesh/snapshot";
import { z } from "zod";
import { zSalt } from "../messages.ts";
import { scanGates } from "./gates.ts";
import { refs, takeSnapshot, type SnapshotRequest } from "./snapshot.ts";

const OP = zActOp.enum;
const zHash = z.string().regex(/^[0-9a-f]{16}$/); // fnv64() output

// The trace schema's roles (shared) must equal the snapshot's: this line fails to compile when they drift.
void (zTraceRole.options satisfies readonly Role[]);

/**
 * Hash a value for the local bind match: fnv64(salt + value lower-cased, whitespace collapsed and trimmed).
 * The server hashes profile values the same way. The salt stops brute-forcing short values (PAN) from the hash.
 */
export const bindHash = (salt: string, v: string) => textHash(salt + v.toLowerCase().replace(/\s+/g, " ").trim());

export const zRecorderRequest = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("record_start"),
    salt: zSalt,
    binds: zBinds,
    staticSet: z.array(zHash).max(20000),
    /** As in the snapshot request (A-27): the static set applies only to the page with this signature. */
    page_sig: zHash.optional(),
    /** FX5.5 human step: record ONE action, send it, stop. */
    once: z.boolean().optional(),
  }),
  z.object({ type: z.literal("record_stop") }),
]);
export type RecorderReply = { ok: true } | { ok: true; events: TraceEvent[] } | { ok: false; error: "bad_request" };

/** Content script -> worker: events of this page, sent every FLUSH_AT events, 0.5 s after the last event and on pagehide. */
export type RecordEventsMessage = { type: "record_events"; events: TraceEvent[] };
const FLUSH_AT = 50;
const FLUSH_IDLE_MS = 500;

interface Rec {
  /** Kept only in this content script's memory, for this recording. */
  salt: string;
  byHash: Map<string, string[]>;
  snapReq: SnapshotRequest;
  events: TraceEvent[];
  /** `host + url_path` of the last NAVIGATE. */
  at: string;
  once: boolean;
}
let rec: Rec | undefined;

const CLICK_ROLES = new Set<Role>(["button", "link", "tab", "checkbox", "radio", "combobox"]);
const TEXT_TYPES = new Set(["text", "email", "tel", "number", "search", "url", "date", "month", "time", "datetime-local", ""]);

let flushTimer: ReturnType<typeof setTimeout> | undefined;

function push(e: TraceEvent): void {
  if (!rec) return;
  if (rec.once) {
    // FX5.5 human step: exactly ONE user action (or the gate it hit), sent at once; page moves are not steps.
    // shortcut: the first action seen is kept (a mis-click is the step; "record again" redoes it) — upgrade: keep the last action before "i did it, continue"
    if (e.type === "NAVIGATE") return;
    post([e]);
    teardown();
    return;
  }
  rec.events.push(e);
  clearTimeout(flushTimer);
  // Soon after the user stops, so the side panel's event count is current; at once at FLUSH_AT.
  if (rec.events.length >= FLUSH_AT) flush();
  else flushTimer = setTimeout(flush, FLUSH_IDLE_MS);
}

function post(events: TraceEvent[]): void {
  if (events.length === 0) return;
  const msg: RecordEventsMessage = { type: "record_events", events };
  // shortcut: fire-and-forget; events are lost if the worker is not listening — upgrade: ack + resend from the buffer
  chrome.runtime.sendMessage(msg).catch(() => undefined);
}

function flush(): void {
  clearTimeout(flushTimer);
  if (!rec) return;
  post(rec.events);
  rec.events = [];
}

interface Captured {
  snapshot: Snapshot;
  /** Snapshot id of the event's element, or undefined when it is not a snapshot element. */
  id: number | undefined;
}

/** Fresh value-blind snapshot + id of the first element on the event path; also records page changes. */
function capture(path: readonly EventTarget[]): Captured | undefined {
  if (!rec) return undefined;
  const r = takeSnapshot(rec.snapReq);
  if (!r.ok) return undefined; // shortcut: event dropped when the snapshot fails — upgrade: record a `human` gap marker
  const snapshot: Snapshot = { ...r.snapshot, text_hashes: [] };
  const ids = new Map<Element, number>();
  refs.forEach((el, i) => el && ids.set(el, i));
  let id: number | undefined;
  for (const t of path) if (t instanceof Element && (id = ids.get(t)) !== undefined) break;
  const at = location.host + snapshot.url_path;
  if (at !== rec.at) {
    rec.at = at;
    push({ type: "NAVIGATE", host: location.host.toLowerCase(), page_sig: snapshot.page_sig, snapshot });
  }
  return { snapshot, id };
}

/** A route change with no user event on this page (history hook, back / forward): record the NAVIGATE now. */
export function noteRoute(): void {
  capture([]);
}

/** TR2 + R1: an event on a gate control or a secret field becomes one GATE event; nothing else of it is kept. */
function gateOf(c: Captured & { id: number }): GateKind | undefined {
  return scanGates(c.snapshot).controls.get(c.id);
}

function recordGate(c: Captured, kind: GateKind): void {
  const last = rec?.events.at(-1);
  if (last?.type === "GATE" && last.kind === kind && last.page_sig === c.snapshot.page_sig) return;
  push({ type: "GATE", kind, page_sig: c.snapshot.page_sig, snapshot: c.snapshot });
}

/** Capture and gate check. Returns the capture only when the event may be recorded as itself. */
function prepare(path: readonly EventTarget[]): (Captured & { id: number }) | undefined {
  const c = capture(path);
  if (c?.id === undefined) return undefined;
  const ok = { snapshot: c.snapshot, id: c.id };
  const kind = gateOf(ok);
  if (kind) return void recordGate(c, kind);
  return ok;
}

/** Bind match on raw page values. Values only live in this call's locals and are never kept. */
function matchBinds(values: readonly string[]): { bind: string } | { bind: null; unmatched: true } {
  const found = new Set<string>();
  for (const v of values) {
    if (!rec || !v.trim()) continue;
    for (const b of rec.byHash.get(bindHash(rec.salt, v)) ?? []) found.add(b);
  }
  // Two binds with the same value (e.g. client.name = director.name) are ambiguous: the user names it.
  const [one] = found;
  return found.size === 1 && one !== undefined ? { bind: one } : { bind: null, unmatched: true };
}

function onClick(e: MouseEvent): void {
  if (!rec || !e.isTrusted) return;
  const el = e.composedPath()[0];
  // Native fields record on change; a click into them is only focus.
  if (el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return;
  if (el instanceof HTMLInputElement && (TEXT_TYPES.has(el.type) || el.type === "file")) return;
  const c = prepare(e.composedPath());
  if (!c) return;
  const role = c.snapshot.els[c.id]?.role;
  if (role && CLICK_ROLES.has(role)) push({ type: OP.CLICK, target: c.id, page_sig: c.snapshot.page_sig, snapshot: c.snapshot });
}

function onChange(e: Event): void {
  if (!rec || !e.isTrusted) return;
  const el = e.composedPath()[0];
  const isText = (el instanceof HTMLInputElement && TEXT_TYPES.has(el.type)) || el instanceof HTMLTextAreaElement;
  const isUpload = el instanceof HTMLInputElement && el.type === "file";
  if (!isText && !isUpload && !(el instanceof HTMLSelectElement)) return; // checkbox/radio: recorded as CLICK
  const c = prepare(e.composedPath());
  if (!c) return;
  const ev = { target: c.id, page_sig: c.snapshot.page_sig, snapshot: c.snapshot };
  if (isUpload) {
    // File name is never read: it may hold a client name.
    if ((el.files?.length ?? 0) > 0) push({ type: OP.UPLOAD, file_selected: true, ...ev });
  } else if (el instanceof HTMLSelectElement) {
    const opt = el.selectedOptions[0];
    if (!opt) return;
    // The snapshot keeps the shown option only when it is in the static set and passes the value guard (V4).
    const option = c.snapshot.els[c.id]?.selected;
    push(option !== undefined ? { type: OP.SELECT, option, ...ev } : { type: OP.SELECT, ...matchBinds([opt.text, opt.value]), ...ev });
  } else if (isText && el.value.trim()) {
    push({ type: OP.TYPE, ...matchBinds([el.value]), ...ev });
  }
}

/** contenteditable editors fire no `change`; their edit ends on blur. */
function onFocusOut(e: FocusEvent): void {
  if (!rec || !e.isTrusted) return;
  const el = e.composedPath()[0];
  if (!(el instanceof HTMLElement) || !el.isContentEditable || el.parentElement?.isContentEditable) return;
  const c = prepare(e.composedPath()); // gate check before the text is read
  if (!c || c.snapshot.els[c.id]?.role !== "textbox" || !(el.textContent ?? "").trim()) return;
  push({ type: OP.TYPE, ...matchBinds([el.textContent ?? ""]), target: c.id, page_sig: c.snapshot.page_sig, snapshot: c.snapshot });
}

// A full page load ends this content script: the worker re-injects it and sends record_start again.
const onPageHide = () => flush();

/** Starts recording on this page (replaces any recording in progress). Records the page as NAVIGATE. */
export function startRecording(salt: string, binds: Binds, staticSet: readonly string[], page_sig?: string, once = false): void {
  if (rec) post(stopRecording()); // a second record_start (SPA load event): keep what was recorded so far
  const byHash = new Map<string, string[]>();
  for (const b of binds) byHash.set(b.hash, [...(byHash.get(b.hash) ?? []), b.bind]);
  rec = { salt, byHash, snapReq: { type: "snapshot", staticSet: [...staticSet], page_sig }, events: [], at: "", once };
  document.addEventListener("click", onClick, true);
  document.addEventListener("change", onChange, true);
  document.addEventListener("focusout", onFocusOut, true);
  addEventListener("pagehide", onPageHide);
  capture([]);
}

function teardown(): TraceEvent[] {
  document.removeEventListener("click", onClick, true);
  document.removeEventListener("change", onChange, true);
  document.removeEventListener("focusout", onFocusOut, true);
  removeEventListener("pagehide", onPageHide);
  clearTimeout(flushTimer);
  const events = rec?.events ?? [];
  rec = undefined;
  return events;
}

/** Stops recording and returns the events not yet flushed to the worker, in order. */
export function stopRecording(): TraceEvent[] {
  if (!rec) return [];
  if (!rec.once) capture([]); // last page (e.g. the result page) if the route changed after the last event
  return teardown();
}

/** Runtime message handler for `record_start` / `record_stop` from the service worker. Other messages are ignored. */
export function onRecorderMessage(
  msg: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (r: RecorderReply) => void,
): boolean {
  if (sender.id !== chrome.runtime.id || sender.tab) return false; // only our own service worker
  const type = (msg as { type?: unknown } | null)?.type;
  if (type !== "record_start" && type !== "record_stop") return false;
  const req = zRecorderRequest.safeParse(msg);
  if (!req.success) sendResponse({ ok: false, error: "bad_request" });
  else if (req.data.type === "record_start") {
    startRecording(req.data.salt, req.data.binds, req.data.staticSet, req.data.page_sig, req.data.once ?? false);
    sendResponse({ ok: true });
  } else sendResponse({ ok: true, events: stopRecording() });
  return false;
}
