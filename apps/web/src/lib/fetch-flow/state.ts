/**
 * D-fetchflow1: the panel's state machine for real data fetches. Pure: events in (from the user's own fetch stream),
 * lines out. One line per source (Outlook, SharePoint, OneDrive, Gmail, Google Drive, your files, then other apps by
 * name); each line goes connect -> fetch -> read -> done, or error (red line, retry chip). When nothing runs any more
 * and LINGER_MS has passed, the flow folds into one line ("Read 3 mails, 2 files."); a failed line stays open so its
 * retry chip can be pressed. Nothing here invents a step: a line only moves on an event.
 */
import { FETCH_FLOW_TERMS as T, FETCH_SOURCES, type FetchEvent, type FetchSource, type FetchUnit, type FetchWhy } from "@orchesh/shared";

export type FlowPhase = "connect" | "fetch" | "read" | "done" | "error";

export interface FlowField { key: string; label: string; done: boolean }
export interface FlowItem { unit: FetchUnit; title: string }
export interface FlowFetch {
  id: string;
  chatId: string | null;
  source: FetchSource;
  app: string;
  phase: FlowPhase;
  items: FlowItem[];
  fields: FlowField[];
  startedAt: number;
  endedAt?: number;
  why?: FetchWhy;
  retry?: boolean;
}
export interface FlowState { fetches: Readonly<Record<string, FlowFetch>>; order: readonly string[] }

export const EMPTY_FLOW: FlowState = { fetches: {}, order: [] };
/** How long a finished flow stays open before it folds into one line. */
export const LINGER_MS = 2500;
/** Items and fields a line keeps (the rest is counted). */
const KEEP = 50;
/** Fetches the state keeps (oldest finished ones go first). */
const MAX_FETCHES = 40;

const live = (p: FlowPhase) => p === "connect" || p === "fetch" || p === "read";

export function flowReduce(state: FlowState, e: FetchEvent): FlowState {
  if (e.type === "start") {
    if (state.fetches[e.id]) return state; // a replayed start (stream reconnect) changes nothing
    const fetches = { ...state.fetches };
    let order = [...state.order];
    if (e.retryOf && fetches[e.retryOf]) {
      delete fetches[e.retryOf];
      order = order.filter((id) => id !== e.retryOf);
    }
    fetches[e.id] = { id: e.id, chatId: e.chatId, source: e.source, app: e.app, phase: "connect", items: [], fields: [], startedAt: e.at };
    order.push(e.id);
    while (order.length > MAX_FETCHES) {
      const old = order.find((id) => !live(fetches[id]!.phase)) ?? order[0]!;
      delete fetches[old];
      order = order.filter((id) => id !== old);
    }
    return { fetches, order };
  }
  const f = state.fetches[e.id];
  if (!f || f.phase === "done" || f.phase === "error") return state; // unknown, or already ended: a late event is dropped
  let next: FlowFetch = f;
  switch (e.type) {
    case "source":
      next = { ...f, source: e.source };
      break;
    case "item":
      next = { ...f, phase: f.phase === "connect" ? "fetch" : f.phase, items: f.items.length >= KEEP ? f.items : [...f.items, { unit: e.unit, title: e.title }] };
      break;
    case "field": {
      const at = f.fields.findIndex((x) => x.key === e.key);
      const field = { key: e.key, label: e.label, done: e.state === "done" };
      const fields = at >= 0 ? f.fields.map((x, i) => (i === at ? field : x)) : f.fields.length >= KEEP ? f.fields : [...f.fields, field];
      next = { ...f, phase: "read", fields };
      break;
    }
    case "done":
      next = { ...f, phase: "done", endedAt: e.at, fields: f.fields.map((x) => ({ ...x, done: true })) };
      break;
    case "error":
      next = { ...f, phase: "error", endedAt: e.at, why: e.why, retry: e.retry };
      break;
  }
  return { ...state, fetches: { ...state.fetches, [e.id]: next } };
}

export const flowFrom = (events: readonly FetchEvent[], s: FlowState = EMPTY_FLOW): FlowState => events.reduce(flowReduce, s);

export interface FlowLine {
  /** `other:<app>` for other apps, else the source. */
  key: string;
  source: FetchSource;
  name: string;
  phase: FlowPhase;
  /** Per unit, in the order first seen. */
  counts: { unit: FetchUnit; n: number }[];
  items: FlowItem[];
  fields: FlowField[];
  /** The newest failed fetch of the line (its retry chip), when the line failed. */
  failed?: { id: string; why: FetchWhy; retry: boolean; source: FetchSource };
}

const SOURCE_ORDER = new Map(FETCH_SOURCES.map((s, i) => [s, i]));

function countsOf(items: readonly FlowItem[]): { unit: FetchUnit; n: number }[] {
  const out: { unit: FetchUnit; n: number }[] = [];
  for (const it of items) {
    const c = out.find((x) => x.unit === it.unit);
    if (c) c.n++;
    else out.push({ unit: it.unit, n: 1 });
  }
  return out;
}

/** The fetches of this chat (a fetch with no chat shows in every chat of the user; none asked = all). */
function ofChat(s: FlowState, chatId?: string | null): FlowFetch[] {
  return s.order.map((id) => s.fetches[id]!).filter((f) => !chatId || !f.chatId || f.chatId === chatId);
}

/** One line per source. The line's phase: failed if its newest fetch failed, else running if any runs, else done. */
export function flowLines(s: FlowState, chatId?: string | null): FlowLine[] {
  const groups = new Map<string, FlowFetch[]>();
  for (const f of ofChat(s, chatId)) {
    const key = f.source === "other" ? `other:${f.app}` : f.source;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const lines: FlowLine[] = [];
  for (const [key, fs] of groups) {
    const newest = fs.at(-1)!;
    const running = fs.filter((f) => live(f.phase));
    const phase: FlowPhase = newest.phase === "error" ? "error"
      : running.length ? (running.some((f) => f.phase === "read") ? "read" : running.some((f) => f.phase === "fetch") ? "fetch" : "connect")
      : "done";
    const items = fs.flatMap((f) => f.items);
    const fields = fs.flatMap((f) => f.fields);
    lines.push({
      key, source: newest.source, name: newest.source === "other" ? newest.app : T.sourceName[newest.source], phase,
      counts: countsOf(items), items, fields,
      ...(newest.phase === "error" ? { failed: { id: newest.id, why: newest.why ?? "failed", retry: !!newest.retry, source: newest.source } } : {}),
    });
  }
  return lines.sort((a, b) => (SOURCE_ORDER.get(a.source)! - SOURCE_ORDER.get(b.source)!) || a.name.localeCompare(b.name));
}

export type FlowMode = "none" | "flow" | "folded";

/**
 * What the panel shows: nothing (no real fetch seen), the flow (a fetch runs, one failed, or one ended less than
 * LINGER_MS ago), or the folded line.
 */
export function flowMode(s: FlowState, now: number, chatId?: string | null): FlowMode {
  const fs = ofChat(s, chatId);
  if (!fs.length) return "none";
  if (fs.some((f) => live(f.phase))) return "flow";
  const last = Math.max(...fs.map((f) => f.endedAt ?? f.startedAt));
  return now - last < LINGER_MS ? "flow" : "folded";
}

export const flowRunning = (s: FlowState, chatId?: string | null) => ofChat(s, chatId).some((f) => live(f.phase));

/** The words of the folded line: "Read 3 mails, 2 files." (+ "1 source did not work."). Fields count when no items. */
export function foldedText(s: FlowState, chatId?: string | null): string {
  const lines = flowLines(s, chatId);
  const total = new Map<FetchUnit, number>();
  for (const l of lines) {
    if (l.phase === "error") continue;
    if (l.counts.length) for (const c of l.counts) total.set(c.unit, (total.get(c.unit) ?? 0) + c.n);
    else if (l.fields.length) total.set("item", (total.get("item") ?? 0) + l.fields.length);
  }
  const parts = [...total].map(([unit, n]) => T.unit(n, unit));
  const failed = lines.filter((l) => l.phase === "error").length;
  return [T.folded(parts), ...(failed ? [T.failedCount(failed)] : [])].join(" ");
}

/** The words under a line's name: "3 mails" while fetching, "connecting", "did not work". */
export function lineNote(l: FlowLine): string {
  if (l.phase === "error") return T.failed;
  if (l.counts.length) return l.counts.map((c) => T.unit(c.n, c.unit)).join(", ");
  if (l.phase === "connect") return T.connecting;
  if (l.fields.length) return T.unit(l.fields.length, "item");
  return l.phase === "done" ? T.done : T.reading;
}

/**
 * The marks on a line: moving dots only while data moves (fetch, read) and motion is allowed; with reduced motion
 * the same state is a static mark and words. `style`: grey dashed (connect), the source colour (moving), green (done),
 * red (error).
 */
export function lineMarks(phase: FlowPhase, motion: boolean): { dots: number; style: "dashed" | "moving" | "done" | "error"; mark: "○" | "●" | "✓" | "✕" } {
  switch (phase) {
    case "connect": return { dots: 0, style: "dashed", mark: "○" };
    case "fetch":
    case "read": return { dots: motion ? 3 : 0, style: "moving", mark: "●" };
    case "done": return { dots: 0, style: "done", mark: "✓" };
    case "error": return { dots: 0, style: "error", mark: "✕" };
  }
}

/**
 * The result box at the end of the flow: "Ready for you" once no line runs and at least one is done (a failed line
 * does not hold it back); "none" when every line failed.
 */
export function resultState(lines: readonly FlowLine[]): "working" | "ready" | "none" {
  if (lines.some((l) => live(l.phase))) return "working";
  return lines.some((l) => l.phase === "done") ? "ready" : "none";
}
