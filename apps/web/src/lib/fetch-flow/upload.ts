/**
 * D-fetchflow1: the events of one file the user uploads (POST /api/sessions/:id/files), for the "Your files" line of
 * the panel: start, the file (its cleaned name), each value FINORCH finds in it (its label, "GSTIN": never the value)
 * reading then done, and done or error. Only when the page sent a flow id (the page can retry an upload itself).
 */
import { fetchTitle, type FetchEvent } from "@orchesh/shared";

export const FLOW_ID_RE = /^f_[A-Za-z0-9_-]{6,62}$/;

export function uploadFlow(emit: (e: FetchEvent) => void, o: { id: string; retryOf?: string; chatId: string | null; fileName: string; now?: () => number }) {
  const now = o.now ?? Date.now;
  const send = (e: FetchEvent) => { try { emit(e); } catch { /* the panel never stops an upload */ } };
  return {
    start() {
      send({ type: "start", id: o.id, chatId: o.chatId, source: "upload", app: "Your files", at: now(), ...(o.retryOf ? { retryOf: o.retryOf } : {}) });
      send({ type: "item", id: o.id, unit: "file", title: fetchTitle(o.fileName) || "File 1" });
    },
    fields(labels: readonly { key: string; label: string }[], state: "reading" | "done") {
      for (const l of labels) send({ type: "field", id: o.id, key: l.key.slice(0, 80), label: l.label.slice(0, 60), state });
    },
    done() { send({ type: "done", id: o.id, at: now() }); },
    error(why: "file" | "failed") { send({ type: "error", id: o.id, why, retry: true, at: now() }); },
  };
}
