/**
 * Client side of GET /api/chat/stream (SPEC-2 §3.4 a): one JSON event per line (NDJSON). Ids, names, step
 * names and counts only; never a session value (R2, R3).
 */
import type { RunStatus } from "@orchesh/shared";

export type RunStreamEvent =
  | { type: "dispatch"; runId: string; agent: string | null; subagentId: string | "new" }
  | { type: "status"; runId: string; status: RunStatus; line: string }
  | { type: "end"; runId: string }
  | { type: "error"; message: string };

/** Reads an NDJSON body event by event. A line split across chunks is joined; a bad line is skipped. */
export async function readNdjson(body: ReadableStream<Uint8Array>, onEvent: (e: RunStreamEvent) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const emit = (raw: string) => {
    const line = raw.trim();
    if (!line) return;
    try {
      const e: unknown = JSON.parse(line);
      if (e && typeof e === "object" && typeof (e as { type?: unknown }).type === "string") onEvent(e as RunStreamEvent);
    } catch {
      // A bad line is skipped; the stream goes on.
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl = buffer.indexOf("\n");
    while (nl >= 0) {
      emit(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf("\n");
    }
  }
  emit(buffer + decoder.decode());
}

/** Opens the run's stream; resolves when the stream ends or `signal` aborts. Errors become one `error` event. */
export async function streamRun(runId: string, onEvent: (e: RunStreamEvent) => void, signal?: AbortSignal): Promise<void> {
  try {
    const res = await fetch(`/api/chat/stream?runId=${encodeURIComponent(runId)}`, { cache: "no-store", redirect: "error", signal });
    if (!res.ok || !res.body) return onEvent({ type: "error", message: `stream ${res.status}` });
    await readNdjson(res.body, onEvent);
  } catch (e) {
    if (!signal?.aborted) onEvent({ type: "error", message: e instanceof Error ? e.message : "stream failed" });
  }
}
