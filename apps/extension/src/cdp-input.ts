// CORE3-B1 trusted input (D-core3-b1-1). The service worker drives clicks, typing and Enter through chrome.debugger
// (Chrome DevTools Protocol Input.*), so the page sees `isTrusted` events like a user's (as Claude for Chrome and Skyvern
// do). The content script keeps every check (R1 gate, looksLikeGate, D-cc2 approved click, R2 values) and asks this
// module only AFTER them; the worker repeats the held check here, so no CDP command is ever sent while a gate is held.
// Attach once per tab per run; detach at run end or when a gate opens (the yellow bar shows only while acting).
// Pure: the `chrome.debugger` api is passed in (a fake in the tests).

export interface DebuggerApi {
  attach(target: { tabId: number }, version: string): Promise<void>;
  detach(target: { tabId: number }): Promise<void>;
  sendCommand(target: { tabId: number }, method: string, params?: object): Promise<unknown>;
}

/** What the content script asks for. `approved` = the D-cc2 approved click (only valid while the worker is running one). */
export type CdpAsk =
  | { op: "move" | "press"; x: number; y: number; approved?: boolean }
  | { op: "text"; text: string }
  | { op: "enter" };

/** `held` = a gate / pause / human step is held (R1); `refused` = an approved click nobody approved; `no_attach` = fall back to synthetic. */
export type CdpReply = { ok: true } | { ok: false; reason: "held" | "refused" | "no_attach" | "error" | "no_api" | "frame" };

/** Pure decision, before any CDP call. */
export function cdpDecision(c: { held: boolean; approved: boolean; approving: boolean; op: CdpAsk["op"] }): "go" | "held" | "refused" {
  if (c.approved) return c.approving && (c.op === "move" || c.op === "press") ? "go" : "refused"; // only the worker's own approved click
  return c.held ? "held" : "go";
}

const PROTOCOL = "1.3";

export function createCdpInput(api: DebuggerApi) {
  const attached = new Set<number>();

  async function ensure(tabId: number): Promise<boolean> {
    if (attached.has(tabId)) return true;
    try {
      await api.attach({ tabId }, PROTOCOL);
    } catch {
      return false; // devtools open, chrome:// page, denied: the caller falls back to synthetic events
    }
    attached.add(tabId);
    return true;
  }

  async function send(tabId: number, method: string, params: object): Promise<void> {
    await api.sendCommand({ tabId }, method, params);
  }

  return {
    attached: (tabId: number) => attached.has(tabId),
    /** Run one ask on `tabId`. The decision (gate / approved) comes first: a refused ask sends nothing, not even an attach. */
    async run(tabId: number, ask: CdpAsk, ctx: { held: boolean; approving: boolean }): Promise<CdpReply> {
      const d = cdpDecision({ held: ctx.held, approved: ask.op !== "text" && ask.op !== "enter" && ask.approved === true, approving: ctx.approving, op: ask.op });
      if (d !== "go") return { ok: false, reason: d };
      if (!(await ensure(tabId))) return { ok: false, reason: "no_attach" };
      try {
        if (ask.op === "move") await send(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x: ask.x, y: ask.y });
        else if (ask.op === "press") {
          const at = { x: ask.x, y: ask.y, button: "left", clickCount: 1 };
          await send(tabId, "Input.dispatchMouseEvent", { type: "mousePressed", buttons: 1, ...at });
          await send(tabId, "Input.dispatchMouseEvent", { type: "mouseReleased", buttons: 0, ...at });
        } else if (ask.op === "text") await send(tabId, "Input.insertText", { text: ask.text });
        else {
          const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
          await send(tabId, "Input.dispatchKeyEvent", { type: "keyDown", text: "\r", ...key });
          await send(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...key });
        }
        return { ok: true };
      } catch {
        attached.delete(tabId); // the bar was cancelled or the tab went: attach again on the next ask
        return { ok: false, reason: "error" };
      }
    },
    /** The browser detached (user cancelled the bar, tab closed): forget it. */
    forget: (tabId: number) => void attached.delete(tabId),
    /** Detach one tab (a gate opened) or all (run end). Never throws. */
    async release(tabId?: number): Promise<void> {
      const ids = tabId === undefined ? [...attached] : attached.has(tabId) ? [tabId] : [];
      for (const id of ids) {
        attached.delete(id);
        await api.detach({ tabId: id }).catch(() => undefined);
      }
    },
  };
}
export type CdpInput = ReturnType<typeof createCdpInput>;
