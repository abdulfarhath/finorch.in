// C3: MAIN-world hook that tells the content script a network request started or ended (fetch and XMLHttpRequest), so the
// settle wait can see "a request is in flight". Reads nothing of the request: no URL, method, header or body; the message
// is {__orchesh_net: 1, s: 1|0, id}. Same shape as history-hook.ts. The page can fake the message: it costs a wait of at most
// the cap (ACT_CAP_MS / NAV_CAP_MS) and nothing else.
export const NET_MSG = "__orchesh_net";
const HOOKED = Symbol.for("orchesh.net-hook");

export const netMessage = (start: boolean, id: number): Record<string, number> => ({ [NET_MSG]: 1, s: start ? 1 : 0, id });
export function readNetMessage(data: unknown): { start: boolean; id: number } | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const d = data as Record<string, unknown>;
  if (d[NET_MSG] !== 1 || typeof d.id !== "number" || !Number.isFinite(d.id)) return undefined;
  return { start: d.s === 1, id: d.id };
}

type Fn = (this: unknown, ...args: never[]) => unknown;
/** The members of `window` this file wraps. Structural, so a test needs no DOM. */
export interface NetWindow {
  fetch?: Fn;
  XMLHttpRequest?: { prototype: { send: Fn; addEventListener: Fn } };
}

/** The wrapper reports the original's name and source text, so `fetch.toString()` still reads like the browser's function. */
function nativeLook(wrap: Fn, orig: Fn): void {
  try {
    Object.defineProperty(wrap, "name", { value: orig.name, configurable: true });
    Object.defineProperty(wrap, "toString", { value: () => Function.prototype.toString.call(orig), configurable: true });
  } catch { /* a frozen function: leave it */ }
}

/** Wraps fetch and XMLHttpRequest.send once: the original runs, `post(start, id)` tells the start and the end. A failing `post` is swallowed. */
export function hookNetwork(win: NetWindow, post: (start: boolean, id: number) => void): void {
  const marked = win as NetWindow & { [HOOKED]?: true };
  if (marked[HOOKED]) return;
  Object.defineProperty(marked, HOOKED, { value: true });
  let next = 1;
  const tell = (start: boolean, id: number) => { try { post(start, id); } catch { /* never let the page see an exception from the hook */ } };
  const f = win.fetch as ((this: unknown, ...a: unknown[]) => Promise<unknown>) | undefined;
  if (typeof f === "function") {
    win.fetch = function (this: unknown, ...args: unknown[]) {
      const id = next++;
      tell(true, id);
      let p: Promise<unknown>;
      try { p = f.apply(this, args); } catch (e) { tell(false, id); throw e; }
      const end = () => tell(false, id);
      // A separate chain: the page's own promise gets no extra handler (an unhandled rejection still reaches the page).
      void Promise.resolve(p).then(end, end);
      return p;
    } as Fn;
    nativeLook(win.fetch as Fn, f as Fn);
  }
  const X = win.XMLHttpRequest?.prototype;
  const send = X?.send as ((this: unknown, ...a: unknown[]) => unknown) | undefined;
  if (X && typeof send === "function") {
    X.send = function (this: { addEventListener(t: string, cb: () => void, o?: { once: boolean }): void }, ...args: unknown[]) {
      const id = next++;
      tell(true, id);
      try { this.addEventListener("loadend", () => tell(false, id), { once: true }); } catch { tell(false, id); }
      try { return send.apply(this, args); } catch (e) { tell(false, id); throw e; }
    } as Fn;
    nativeLook(X.send, send as Fn);
  }
}
