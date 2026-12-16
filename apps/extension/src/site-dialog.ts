// D-dialog1 (owner 16 Dec 2026, his words: "Finorca presses OK"). A site that opens its own native box (window.alert,
// window.confirm, beforeunload) right after FINORCH's own act in the run tab gets OK pressed by FINORCH, through the
// chrome.debugger session the worker already holds for trusted input (cdp-input.ts: Page.javascriptDialogOpening ->
// Page.handleJavaScriptDialog accept=true). Live test: a test shop's contact form called confirm("Press OK to proceed!")
// after Submit; nobody answered it, the form was never sent.
// Never: on a tab that is not the run tab, outside the short window after FINORCH's own act, or while a gate / human
// step / pause / take over is held (R1), unless the press is the worker's own approved click (D-cc2: the user's Yes
// covers the box that the press opens). A `prompt` asks for typed text: FINORCH never answers it; the user does (a
// hand-off step). The box's message never leaves the worker (it may hold the user's values): only its kind and length.
// Pure (no chrome.*): the worker passes the answer function and the clock in; the tests use fakes.
import type { SiteDialog, SiteDialogKind } from "@orchesh/shared";

/** How long after FINORCH's own act (click, press, Enter, submit) a box still counts as the act's own. */
export const DIALOG_WINDOW_MS = 10_000;

export type DialogVerdict = "accept" | "user" | "leave";

const KINDS: ReadonlySet<string> = new Set<SiteDialogKind>(["alert", "confirm", "prompt", "beforeunload"]);

/**
 * The one decision. `sinceActMs` = time since FINORCH's own last act on this tab (undefined: none). `held` = a gate,
 * human step, pause or take over is held. `approving` = the worker's own approved click (D-cc2) is running.
 * accept = press OK; user = leave it open for the user and tell the server (a hand-off); leave = do nothing at all.
 */
export function dialogDecision(c: { kind: string; runTab: boolean; held: boolean; approving: boolean; sinceActMs: number | undefined; windowMs?: number }): DialogVerdict {
  if (!c.runTab) return "leave"; // another tab: never ours
  if (!KINDS.has(c.kind)) return "leave";
  const w = c.windowMs ?? DIALOG_WINDOW_MS;
  if (c.sinceActMs === undefined || c.sinceActMs < 0 || c.sinceActMs > w) return "leave"; // not after our own act
  if (c.held && !c.approving) return "leave"; // R1: the user's turn; their box is theirs
  return c.kind === "prompt" ? "user" : "accept";
}

/** What the server is told about one box: its kind, who answers it and the message LENGTH (never the text). */
export function dialogNote(kind: SiteDialogKind, message: unknown, by: SiteDialog["by"]): SiteDialog {
  const len = typeof message === "string" ? Math.min(message.length, 100_000) : 0;
  return { kind, by, len };
}

/** At most this many boxes are reported per act (a page that loops on alert() is cut). */
export const MAX_DIALOGS = 4;

export interface DialogCtx {
  runTab: boolean;
  held: boolean;
  approving: boolean;
}

/**
 * The worker's dialog state. `acted(tab)` marks FINORCH's own act; `opening(tab, params, ctx)` decides and answers;
 * `take(tab)` hands the act's notes to its `result` (and forgets them); `prompted(tab)` resolves when a prompt was
 * left for the user on that tab (the act in flight cannot finish while it is open: the page is frozen).
 */
export function createDialogGuard(d: { answer(tabId: number): Promise<void>; now(): number }) {
  const actAt = new Map<number, number>();
  const notes = new Map<number, SiteDialog[]>();
  const waiters = new Map<number, Set<() => void>>();
  const push = (tabId: number, n: SiteDialog) => {
    const list = notes.get(tabId) ?? [];
    if (list.length < MAX_DIALOGS) list.push(n);
    notes.set(tabId, list);
  };
  return {
    /** FINORCH's own act on `tabId` starts now (a box within DIALOG_WINDOW_MS is the act's own). Notes not taken yet stay: a late box is told with the next result. */
    acted(tabId: number): void {
      actAt.set(tabId, d.now());
    },
    /** ms left of the newest open window on any tab (0: none): cdp-input keeps the debugger attached that long. */
    holdMs(): number {
      const t = d.now();
      let left = 0;
      for (const at of actAt.values()) left = Math.max(left, at + DIALOG_WINDOW_MS - t);
      return left;
    },
    async opening(tabId: number, params: { type?: unknown; message?: unknown }, ctx: DialogCtx): Promise<DialogVerdict> {
      const kind = String(params.type ?? "");
      const at = actAt.get(tabId);
      const v = dialogDecision({ kind, ...ctx, sinceActMs: at === undefined ? undefined : d.now() - at });
      if (v === "leave") return v;
      if (v === "user") {
        push(tabId, dialogNote(kind as SiteDialogKind, params.message, "user"));
        for (const w of waiters.get(tabId) ?? []) w();
        waiters.delete(tabId);
        return v;
      }
      try {
        await d.answer(tabId);
      } catch {
        return "leave"; // the box was already answered (by the user, another client) or the tab went: nothing was pressed by us
      }
      push(tabId, dialogNote(kind as SiteDialogKind, params.message, "finorca"));
      return v;
    },
    take(tabId: number): SiteDialog[] | undefined {
      const list = notes.get(tabId);
      notes.delete(tabId);
      return list?.length ? list : undefined;
    },
    /** Resolves when a prompt is left for the user on `tabId`. `cancel()` drops the wait (the act finished first). */
    prompted(tabId: number): { done: Promise<"prompt">; cancel(): void } {
      let fire: () => void = () => undefined;
      const done = new Promise<"prompt">((r) => { fire = () => r("prompt"); });
      const set = waiters.get(tabId) ?? new Set<() => void>();
      set.add(fire);
      waiters.set(tabId, set);
      return { done, cancel: () => void waiters.get(tabId)?.delete(fire) };
    },
    /** Run end: forget everything. */
    clear(): void {
      actAt.clear();
      notes.clear();
      waiters.clear();
    },
  };
}
export type DialogGuard = ReturnType<typeof createDialogGuard>;
