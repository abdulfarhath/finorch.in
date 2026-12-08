/**
 * #6 loop over a list: the list card's choices, pure (the renderer draws them; tests read them). Labels from LIST_TERMS.
 * The card asks for the next row by itself (list_next) once per (list, rows ended) while the list runs and no row is live:
 * the next row's run then starts like [run it] (the page tells the extension). The server checks it all again (nextRow).
 */
import type { TemplateAction } from "@/components/templates/actions";

export type ListCardFacts = {
  status: "ready" | "running" | "paused" | "stopped" | "done";
  wantsNext: boolean; ended: number; resumable: boolean;
  counts: { queued: number; running: number; done: number; failed: number; needs_you: number };
};

export type ListButton = { label: "start" | "startStrict" | "cancel" | "pause" | "resume" | "stop"; primary: boolean; action: TemplateAction };

/** The buttons for this state (one main button, TASTE). */
export function listButtons(listId: string, f: ListCardFacts): ListButton[] {
  const c = (control: "pause" | "resume" | "stop" | "cancel"): TemplateAction => ({ type: "list_control", listId, control });
  switch (f.status) {
    case "ready": return [
      { label: "start", primary: true, action: { type: "list_start", listId } },
      { label: "startStrict", primary: false, action: { type: "list_start", listId, stopOnFail: true } },
      { label: "cancel", primary: false, action: c("cancel") },
    ];
    case "running": return [{ label: "pause", primary: false, action: c("pause") }, { label: "stop", primary: false, action: c("stop") }];
    case "paused": return [{ label: "resume", primary: true, action: c("resume") }, { label: "stop", primary: false, action: c("stop") }];
    case "stopped": return f.resumable ? [{ label: "resume", primary: true, action: c("resume") }] : []; // review L4: a cancelled list never resumes
    default: return [];
  }
}

/** The key of the one next-row ask for these facts, or null (no ask now). */
export const nextAskKey = (listId: string, f: ListCardFacts): string | null => (f.wantsNext ? `${listId}:${f.ended}` : null);

/** The download link of the result CSV (the owner's own; the route checks RLS). Shown once a row has ended. */
export const resultHref = (listId: string, f: ListCardFacts): string | null => (f.ended > 0 ? `/api/lists/${listId}/result` : null);
