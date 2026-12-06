/**
 * Server side of GET /api/chat/stream?runId= (SPEC-2 §3.4 a): the run's live line and its dispatch event as NDJSON.
 * Deps are passed in (route.ts wires the session and loadRunView under RLS), so this file has no Next import.
 * Events carry ids, names, step names and counts only; never a session value (R2, R3).
 */
import { z } from "zod";
import { liveLineText, NEEDS_REPAIR_LINE } from "@orchesh/shared";
import { waitingWhat } from "../components/templates/waiting";
import type { RunView } from "./run-view";
import type { RunStreamEvent } from "./run-stream";

export type StreamView = {
  run: Pick<RunView["run"], "id" | "status" | "live">;
  subagent: Pick<NonNullable<RunView["subagent"]>, "agent" | "subagentId"> | null;
  steps: Pick<RunView["steps"][number], "intent" | "state">[];
  stepsDone: number;
  stepsExpected: number | null;
  /** M9 H5: the open gate, the run's host and its your-turn rows (a value ask): the waiting line's words. */
  gate?: Pick<NonNullable<RunView["gate"]>, "kind"> | null;
  site?: string | null;
  yourTurn?: { runId: string; ask: boolean }[];
};

type ChatStreamDeps = {
  /** The signed-in user's id, or null (no session). */
  userId: () => Promise<string | null>;
  /** The run view under RLS for this user; throws when the run is not theirs. */
  view: (userId: string, runId: string) => Promise<StreamView>;
  pollMs?: number;
  maxMs?: number;
};

const NO_STORE = { "cache-control": "no-store" };

/**
 * Brief 2.6: "Step 2 of about 6: <step name>". M9 H5: a run that waits for the user says what for ("waiting for you:
 * press Send on WhatsApp", "… a value", "… a step"), never a step count it is not working on.
 */
export function liveLine(v: StreamView): string {
  if (v.run.status === "waiting_human" || v.run.status === "ready_to_submit") {
    const ask = v.yourTurn?.some((y) => y.runId === v.run.id && y.ask) ?? false;
    return `waiting for you: ${waitingWhat({ ask, gate: v.gate?.kind, site: v.site, review: v.run.status === "ready_to_submit" })}`;
  }
  // CORE2-5 RN-5: a replay that could not do a step after its self-heal names the step, never only "paused".
  if (v.run.status === "needs_repair") return NEEDS_REPAIR_LINE(v.stepsDone + 1);
  const step = v.steps.find((s) => s.state === "working" || s.state === "your_turn" || s.state === "next");
  return liveLineText({ done: v.stepsDone, expected: v.stepsExpected, step: step?.intent });
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done) => {
    const t = setTimeout(done, ms);
    signal.addEventListener("abort", () => { clearTimeout(t); done(); }, { once: true });
  });

export function chatStreamHandler(deps: ChatStreamDeps) {
  // shortcut: the stream reads the run view every 2 s on the server — upgrade: wake on runStatusChanged and step writes (LISTEN/NOTIFY).
  const pollMs = deps.pollMs ?? 2000;
  const maxMs = deps.maxMs ?? 10 * 60_000;
  return async function GET(req: Request): Promise<Response> {
    const userId = await deps.userId();
    if (!userId) return Response.json({ error: "Sign in first." }, { status: 401, headers: NO_STORE });
    const runId = z.uuid().safeParse(new URL(req.url).searchParams.get("runId"));
    if (!runId.success) return Response.json({ error: "Run not found." }, { status: 404, headers: NO_STORE });
    const id = runId.data;
    const enc = new TextEncoder();
    const stop = new AbortController();
    req.signal.addEventListener("abort", () => stop.abort(), { once: true });

    const body = new ReadableStream<Uint8Array>({
      async start(c) {
        const send = (e: RunStreamEvent) => { if (!stop.signal.aborted) c.enqueue(enc.encode(`${JSON.stringify(e)}\n`)); };
        const until = Date.now() + maxMs;
        let last = "";
        try {
          let v = await deps.view(userId, id);
          send({ type: "dispatch", runId: id, agent: v.subagent?.agent ?? null, subagentId: v.subagent?.subagentId ?? "new" });
          for (;;) {
            const line = liveLine(v);
            const key = `${v.run.status}|${line}`;
            if (key !== last) { last = key; send({ type: "status", runId: id, status: v.run.status, line }); }
            if (!v.run.live || Date.now() >= until) break;
            await sleep(pollMs, stop.signal);
            if (stop.signal.aborted) break;
            v = await deps.view(userId, id);
          }
          send({ type: "end", runId: id });
        } catch {
          // Not found or not this user's run (RLS) look the same; the message never carries a value.
          send({ type: "error", message: "Run not found." });
        }
        if (!stop.signal.aborted) c.close();
      },
      cancel() { stop.abort(); },
    });
    return new Response(body, { headers: { ...NO_STORE, "content-type": "application/x-ndjson; charset=utf-8" } });
  };
}
