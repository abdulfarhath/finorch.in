// CORE3-B1 trusted input (D-core3-b1-1). The service worker drives clicks, typing and Enter through chrome.debugger
// (Chrome DevTools Protocol Input.*), so the page sees `isTrusted` events like a user's (as Claude for Chrome and Skyvern
// do). The content script keeps every check (R1 gate, looksLikeGate, D-cc2 approved click, R2 values) and asks this
// module only AFTER them; the worker repeats the held check here, so no CDP command is ever sent while a gate is held.
// Attach on demand; detach when a gate opens, at run end, after the approved click, or after a short idle (the bar shows only while acting).
// R1 is live: release() bumps a generation, and every run re-checks it (and the optional live `isHeld`) after the attach and before each command.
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

/** `held` = a gate / pause / human step is held (R1); `refused` = an approved click nobody approved (nothing sent); `no_attach` / `no_api` / `frame` = nothing sent, fall back to synthetic; `error` = a command was sent and MAY have landed (never fall back). */
export type CdpReply = { ok: true } | { ok: false; reason: "held" | "refused" | "no_attach" | "error" | "no_api" | "frame" };

/** Pure decision, before any CDP call. */
export function cdpDecision(c: { held: boolean; approved: boolean; approving: boolean; op: CdpAsk["op"] }): "go" | "held" | "refused" {
  if (c.approved) return c.approving && (c.op === "move" || c.op === "press") ? "go" : "refused"; // only the worker's own approved click
  return c.held ? "held" : "go";
}

const PROTOCOL = "1.3";
const COMMAND_MS = 5_000; // a dialog or a hidden tab can stall Input.*: give up, never hang the act
const IDLE_MS = 4_000;

/** Only the run tab's top frame may ask for input. Pure, so the worker's rule is tested. */
export function mayAsk(s: { tabId: number | undefined; frameId: number | undefined; runTabId: number | undefined }): boolean {
  return s.tabId !== undefined && s.frameId === 0 && s.tabId === s.runTabId;
}

/** Pure: what the worker passes to `cdp.run` for one message (frame / run-tab rule, held, live isHeld). `undefined` = refused. */
export function buildCdpCall(
  m: { t?: unknown } & CdpAsk,
  s: { tabId: number | undefined; frameId: number | undefined; runTabId: number | undefined },
  held: boolean,
  isHeld: () => boolean,
): { tabId: number; ask: CdpAsk; ctx: { held: boolean; isHeld: () => boolean } } | undefined {
  if (!mayAsk(s) || s.tabId === undefined) return undefined;
  const { t: _t, ...ask } = m;
  void _t;
  return { tabId: s.tabId, ask: ask as CdpAsk, ctx: { held, isHeld } };
}

export interface CdpOptions {
  commandMs?: number;
  idleMs?: number;
  /**
   * D-dialog1: enable the Page domain on every attach, so the worker hears `Page.javascriptDialogOpening` (site-dialog.ts
   * answers it). Off by default (the tests of the input commands see only Input.*).
   */
  pageEvents?: boolean;
  /** D-dialog1: ms the debugger must stay attached for a site box that may still come after FINORCH's act (the idle detach waits for it). */
  hold?: () => number;
}

export function createCdpInput(api: DebuggerApi, opt: CdpOptions = {}) {
  const attached = new Set<number>();
  const maybe = new Set<number>(); // may still be attached (a command failed and the detach did not go through): release() always detaches these
  const pending = new Set<number>(); // attach in flight
  const commandMs = opt.commandMs ?? COMMAND_MS;
  const idleMs = opt.idleMs ?? IDLE_MS;
  let gen = 0; // bumped by release(): an ask that started before it must not send
  let approving = false;
  let approvedPresses = 0; // approvingClick allows exactly ONE approved press
  let busy = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;

  const alreadyAttached = (e: unknown) => /already attached/i.test(e instanceof Error ? e.message : String(e));

  async function ensure(tabId: number, g: number): Promise<"yes" | "no" | "stale"> {
    if (attached.has(tabId)) return "yes";
    pending.add(tabId);
    try {
      try {
        await api.attach({ tabId }, PROTOCOL);
      } catch (e) {
        if (!alreadyAttached(e)) throw e;
        // Ours from before a worker restart, or devtools'. Detach is allowed only for our own: then attach again; else fall back.
        await api.detach({ tabId });
        await api.attach({ tabId }, PROTOCOL);
      }
    } catch {
      return "no"; // devtools open, chrome:// page, denied: the caller falls back to synthetic events
    } finally {
      pending.delete(tabId);
    }
    if (g !== gen) {
      await api.detach({ tabId }).catch(() => undefined); // a gate opened / the run ended while attaching: undo it
      return "stale";
    }
    attached.add(tabId);
    // D-dialog1: site boxes come as Page events; a failure here only means no box is answered (input still works).
    if (opt.pageEvents) await send(tabId, "Page.enable", {}).catch(() => undefined);
    return "yes";
  }

  function send(tabId: number, method: string, params: object): Promise<unknown> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stall = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error("timeout")), commandMs); });
    return Promise.race([api.sendCommand({ tabId }, method, params), stall]).finally(() => clearTimeout(timer));
  }

  function scheduleIdle(): void {
    if (idle) clearTimeout(idle);
    idle = undefined;
    if (busy > 0 || idleMs <= 0) return;
    const wait = Math.max(idleMs, Math.min(opt.hold?.() ?? 0, 30_000)); // D-dialog1: a box may still come (bounded)
    idle = setTimeout(() => void release(), wait);
    (idle as { unref?: () => void }).unref?.();
  }

  /** Detach one tab (a gate opened) or all (run end). Never throws. Also stops asks and attaches still in flight. */
  async function release(tabId?: number): Promise<void> {
    gen++;
    const ids = tabId === undefined ? [...new Set([...attached, ...maybe])] : attached.has(tabId) || maybe.has(tabId) ? [tabId] : [];
    for (const id of ids) {
      attached.delete(id);
      maybe.delete(id);
      await api.detach({ tabId: id }).catch(() => undefined);
    }
  }

  return {
    attached: (tabId: number) => attached.has(tabId),
    /** D-dialog1: true only inside the worker's own approved click (D-cc2): a box that press opens is covered by the user's Yes. */
    approvingNow: () => approving,
    /**
     * D-dialog1: attach with no input (an act that goes by synthetic events: an iframe, a missed point), so a site box the
     * act opens is still heard. Same R1 rule as `run`: nothing at all while held. Never throws.
     */
    async watch(tabId: number, ctx: { held: boolean; isHeld?: () => boolean }): Promise<boolean> {
      if (ctx.held || ctx.isHeld?.() === true) return false;
      const g = gen;
      busy++;
      if (idle) clearTimeout(idle);
      try {
        return (await ensure(tabId, g).catch(() => "no" as const)) === "yes";
      } finally {
        busy--;
        scheduleIdle();
      }
    },
    /** Run `fn` as the worker's own approved click (D-cc2): only now may an `approved` ask pass. Cleared and detached after, even on a throw. */
    async approvingClick<T>(fn: () => Promise<T>): Promise<T> {
      approving = true;
      approvedPresses = 1;
      try {
        return await fn();
      } finally {
        approving = false;
        approvedPresses = 0;
        await release();
      }
    },
    /**
     * Run one ask on `tabId`. The decision (gate / approved) comes first: a refused ask sends nothing, not even an attach.
     * `isHeld` (optional) is read live after the attach and before every command.
     */
    async run(tabId: number, ask: CdpAsk, ctx: { held: boolean; approving?: boolean; isHeld?: () => boolean }): Promise<CdpReply> {
      const isApproved = ask.op !== "text" && ask.op !== "enter" && ask.approved === true;
      const own = approving && (ask.op !== "press" || approvedPresses > 0); // one approved press per approvingClick
      const d = cdpDecision({ held: ctx.held, approved: isApproved, approving: ctx.approving === true || own, op: ask.op });
      if (d !== "go") return { ok: false, reason: d };
      if (isApproved && ask.op === "press" && approving) approvedPresses--;
      const g = gen;
      const stale = (): boolean => g !== gen || (!isApproved && ctx.isHeld?.() === true);
      busy++;
      if (idle) clearTimeout(idle);
      try {
        const e = await ensure(tabId, g);
        if (e === "no") return { ok: false, reason: "no_attach" };
        if (e === "stale") return { ok: false, reason: "held" };
        const cmd = async (method: string, params: object): Promise<boolean> => {
          if (stale()) return false;
          await send(tabId, method, params);
          return true;
        };
        let sent = true;
        try {
          if (ask.op === "move") sent = await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: ask.x, y: ask.y });
          else if (ask.op === "press") {
            const at = { x: ask.x, y: ask.y, button: "left", clickCount: 1 };
            sent = (await cmd("Input.dispatchMouseEvent", { type: "mousePressed", buttons: 1, ...at })) && (await cmd("Input.dispatchMouseEvent", { type: "mouseReleased", buttons: 0, ...at }));
          } else if (ask.op === "text") sent = await cmd("Input.insertText", { text: ask.text });
          else {
            const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
            sent = (await cmd("Input.dispatchKeyEvent", { type: "keyDown", text: "\r", ...key })) && (await cmd("Input.dispatchKeyEvent", { type: "keyUp", ...key }));
          }
        } catch {
          // The bar was cancelled, the tab went, or the command stalled: detach now (the yellow bar must go); if that fails,
          // release() still detaches it. The next ask attaches again.
          attached.delete(tabId);
          maybe.add(tabId);
          await api.detach({ tabId }).then(() => maybe.delete(tabId), () => undefined);
          return { ok: false, reason: "error" };
        }
        return sent ? { ok: true } : { ok: false, reason: "held" };
      } finally {
        busy--;
        scheduleIdle();
      }
    },
    /** The browser detached (user cancelled the bar, tab closed): forget it. */
    forget: (tabId: number) => void attached.delete(tabId),
    release,
    /** Tabs whose attach has not resolved yet (for tests). */
    pending: () => pending.size,
  };
}
export type CdpInput = ReturnType<typeof createCdpInput>;
