/**
 * D-fetchflow1: the in-process bus that carries a user's real fetch events to that user's own panel stream. A fetch's
 * events are kept for KEEP_MS so a panel that opens late (or reconnects) gets the whole flow again; a failed connector
 * read keeps what it needs to run again (its tool, its input of value NAMES, its chat and work session) for the retry
 * chip. Nothing here is written to the database and nothing goes to the AI.
 *
 * shortcut: one web process only (the server action that fetches and the panel's stream must land on the same process)
 * — upgrade: relay over Postgres LISTEN/NOTIFY like lib/browser/relay.ts (SHORTCUTS row, D-fetchflow1).
 */
import { randomBytes } from "node:crypto";
import { zFetchEvent, type FetchEvent } from "@orchesh/shared";

export const KEEP_MS = 15 * 60_000;
const MAX_EVENTS = 400;

export interface RetryRecord { tool: string; input: unknown; chatId: string; sessionId: string; runId?: string }
interface Rec { userId: string; chatId: string | null; events: FetchEvent[]; touched: number; ended: boolean; retry?: RetryRecord }
type Listener = (e: FetchEvent) => void;

interface Bus { recs: Map<string, Rec>; listeners: Map<string, Set<Listener>> }

/** A bus (tests make their own; the app uses the one per server process). */
export function makeFetchBus(now: () => number = Date.now) {
  const b: Bus = { recs: new Map(), listeners: new Map() };
  const prune = () => {
    const t = now();
    for (const [id, r] of b.recs) if (t - r.touched > KEEP_MS) b.recs.delete(id);
  };
  return {
    /** Records one event of the user's fetch and passes it to the user's open panels. A bad event is dropped. */
    emit(userId: string, e: FetchEvent): void {
      const ok = zFetchEvent.safeParse(e);
      if (!ok.success) return;
      prune();
      let r = b.recs.get(e.id);
      if (e.type === "start") {
        if (r && r.userId !== userId) return;
        r ??= { userId, chatId: e.chatId, events: [], touched: now(), ended: false };
        b.recs.set(e.id, r);
        if (e.retryOf && b.recs.get(e.retryOf)?.userId === userId) b.recs.delete(e.retryOf);
      }
      if (!r || r.userId !== userId || r.events.length >= MAX_EVENTS) return;
      r.events.push(ok.data);
      r.touched = now();
      if (e.type === "done" || e.type === "error") r.ended = true;
      for (const l of b.listeners.get(userId) ?? []) {
        try { l(ok.data); } catch { /* a broken listener never stops the fetch */ }
      }
    },
    /** Keeps the retry data of a fetch (a connector read). */
    keepRetry(userId: string, id: string, retry: RetryRecord): void {
      const r = b.recs.get(id);
      if (r && r.userId === userId) r.retry = retry;
    },
    /** The retry data of the user's own failed fetch, or null (unknown, another user's, not failed, too old). */
    retryOf(userId: string, id: string): RetryRecord | null {
      prune();
      const r = b.recs.get(id);
      if (!r || r.userId !== userId || !r.retry) return null;
      return r.events.at(-1)?.type === "error" ? r.retry : null;
    },
    /** The user's recent events (oldest fetch first), for a panel that opens late. */
    recent(userId: string): FetchEvent[] {
      prune();
      return [...b.recs.values()].filter((r) => r.userId === userId).flatMap((r) => r.events);
    },
    /** True while a fetch of the user has not ended. */
    running(userId: string): boolean {
      return [...b.recs.values()].some((r) => r.userId === userId && !r.ended);
    },
    subscribe(userId: string, l: Listener): () => void {
      const set = b.listeners.get(userId) ?? new Set<Listener>();
      set.add(l);
      b.listeners.set(userId, set);
      return () => {
        set.delete(l);
        if (!set.size) b.listeners.delete(userId);
      };
    },
  };
}
export type FetchBus = ReturnType<typeof makeFetchBus>;

const g = globalThis as unknown as { finorchFetchBus?: FetchBus };
/** The bus of this server process (Next.js may load this module more than once). */
export const fetchBus = (): FetchBus => (g.finorchFetchBus ??= makeFetchBus());

/** A new fetch id: "f_" + 16 random url-safe characters. */
export const newFetchId = (): string => `f_${randomBytes(12).toString("base64url")}`;

/** The emitter one fetch hands to code (run-tool, the upload route): bound to the user. */
export const emitterFor = (userId: string, bus: FetchBus = fetchBus()) => (e: FetchEvent) => bus.emit(userId, e);

/** The sink run-tool gets for one user (connections/run-tool.ts `FetchFlowSink`). `retryOf`: the failed fetch it replaces. */
export const fetchSinkFor = (userId: string, o: { retryOf?: string; bus?: FetchBus } = {}) => {
  const bus = o.bus ?? fetchBus();
  return {
    emit: (e: FetchEvent) => bus.emit(userId, e),
    keepRetry: (id: string, r: RetryRecord) => bus.keepRetry(userId, id, r),
    ...(o.retryOf ? { retryOf: o.retryOf } : {}),
  };
};
