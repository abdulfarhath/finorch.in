"use client";

/**
 * D-fetchflow1: the panel's side of the fetch stream. While the page waits for an answer (an order, a button, an
 * upload) or a fetch still runs, it reads GET /api/chat/fetches (NDJSON) and folds each REAL event into the flow
 * state; it never makes an event up. The stream is opened again while still needed; `now` ticks so a finished flow
 * folds after its linger time.
 */
import { useEffect, useReducer, useState } from "react";
import { zFetchEvent, type FetchEvent } from "@orchesh/shared";
import { readNdjson } from "@/lib/run-stream";
import { EMPTY_FLOW, LINGER_MS, flowMode, flowReduce, flowRunning, type FlowState } from "@/lib/fetch-flow/state";
import { FETCH_BEGIN } from "@/components/deck/upload-client";

/** How long the page listens after the last reason to (an upload began, the answer came back). */
const LISTEN_AFTER_MS = 6000;

export function useFetchFlow(busy: boolean): { state: FlowState; now: number } {
  const [state, dispatch] = useReducer((s: FlowState, e: FetchEvent) => flowReduce(s, e), EMPTY_FLOW);
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const running = flowRunning(state);

  // An upload anywhere on the page, or the page waiting for an answer, opens the stream for a while.
  useEffect(() => {
    const begin = () => setUntil(Date.now() + LISTEN_AFTER_MS);
    window.addEventListener(FETCH_BEGIN, begin);
    return () => window.removeEventListener(FETCH_BEGIN, begin);
  }, []);
  useEffect(() => {
    // Waiting for an answer, and a little after it came (the last events may still be on their way).
    setUntil(Date.now() + LISTEN_AFTER_MS);
  }, [busy]);

  const listen = busy || running || until > now;
  useEffect(() => {
    if (!listen) return;
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const open = async () => {
      try {
        const res = await fetch("/api/chat/fetches", { cache: "no-store", redirect: "error", signal: ac.signal });
        if (res.ok && res.body) {
          await readNdjson(res.body, (e: unknown) => {
            const p = zFetchEvent.safeParse(e);
            if (p.success) dispatch(p.data);
          });
        }
      } catch {
        // a dropped stream is opened again below while it is still needed
      }
      if (!ac.signal.aborted) timer = setTimeout(() => void open(), 1000);
    };
    void open();
    return () => { ac.abort(); clearTimeout(timer); };
  }, [listen]);

  // A clock for the fold (and for `until`): ticks only while it listens or a shown flow has still to fold.
  const ticking = listen || flowMode(state, now) === "flow";
  useEffect(() => {
    if (!ticking) return;
    const t = setInterval(() => setNow(Date.now()), Math.min(500, LINGER_MS / 2));
    return () => clearInterval(t);
  }, [ticking]);

  return { state, now };
}

/** prefers-reduced-motion, live. */
export function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduce(m.matches);
    const on = () => setReduce(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduce;
}
