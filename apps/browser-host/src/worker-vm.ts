// D-srv: load the BUILT extension worker (background.js) in a Node vm with the chrome shim. This is the same code
// that runs in the owner's Chrome, so every gate (R1, R2, approve frames, D-cc1 secret fill) is the extension's own.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import WebSocket from "ws";
import { Browser } from "./browser.ts";
import type { CdpLike } from "./cdp.ts";
import { makeChrome } from "./chrome-shim.ts";

export interface Dist {
  extId: string;
  version: string;
  background: string;
  content: string;
  hook: string;
}

/** Read dist/{background,content,hook}.js and the manifest version from a built extension folder. */
export function readDist(dir: string, extOrigin: string): Dist {
  const m = /^chrome-extension:\/\/([a-p]{32})$/.exec(extOrigin);
  if (!m) throw new Error("EXTENSION_ORIGIN must be chrome-extension://<32 letters a-p>");
  const rd = (f: string) => readFileSync(join(dir, f), "utf8");
  return { extId: m[1]!, version: (JSON.parse(rd("manifest.json")) as { version: string }).version, background: rd("background.js"), content: rd("content.js"), hook: rd("hook.js") };
}

export interface Worker {
  browser: Browser;
  /** The app page's message (the run page does this through chrome.runtime.sendMessage in local mode). */
  app(msg: unknown): Promise<unknown>;
  /** The side panel's message. */
  panel(msg: unknown): Promise<unknown>;
  storage: Map<string, unknown>;
  close(): void;
}

export async function startWorker(cdp: CdpLike, dist: Dist, o: { appOrigin: string; extOrigin: string }): Promise<Worker> {
  const browser = new Browser(cdp, { extId: dist.extId, content: dist.content, hook: dist.hook });
  const shim = makeChrome({ extId: dist.extId, version: dist.version, browser });
  browser.onContentMessage = (tab, msg) => shim.fromTab(tab, msg);

  // The engine checks `Origin == EXTENSION_ORIGIN` on every route and on the WebSocket upgrade (CONTRACT.md).
  const hostFetch = (input: string | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("origin", o.extOrigin);
    return fetch(input, { ...init, headers });
  };
  class HostWebSocket extends WebSocket {
    constructor(url: string) {
      super(url, { headers: { Origin: o.extOrigin } });
    }
  }
  // Every timer the worker makes is cleared when the session closes (its reconnect timers must not outlive it).
  const timers = new Set<NodeJS.Timeout>();
  let closed = false;
  const track = (t: NodeJS.Timeout) => (closed ? (clearTimeout(t), clearInterval(t), t) : (timers.add(t), t));
  const sandbox: Record<string, unknown> = {
    chrome: shim.chrome,
    fetch: hostFetch,
    WebSocket: HostWebSocket,
    URL, URLSearchParams, AbortSignal, AbortController, TextEncoder, TextDecoder, Headers, Response, Request, Blob, FormData,
    crypto: globalThis.crypto, atob, btoa, structuredClone, performance, queueMicrotask,
    setTimeout: (f: () => void, ms?: number) => track(setTimeout(f, ms)), clearTimeout, setInterval: (f: () => void, ms?: number) => track(setInterval(f, ms)), clearInterval,
    console: { log() {}, info() {}, debug() {}, warn() {}, error: (...a: unknown[]) => console.error("[worker]", ...a.map((x) => (x instanceof Error ? x.message : typeof x))) },
    // The device label in the app's device list: "FINORCH browser" (device.ts browserLabel reads the user-agent brands).
    navigator: { userAgent: "FINORCH-browser", userAgentData: { brands: [{ brand: "FINORCH" }] } },
  };
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  await browser.start();
  new vm.Script(dist.background, { filename: "background.js" }).runInContext(ctx);
  return {
    browser,
    app: (m) => shim.external(m, o.appOrigin),
    panel: (m) => shim.panel(m),
    storage: shim.session.data,
    close: () => {
      closed = true;
      for (const t of timers) {
        clearTimeout(t);
        clearInterval(t);
      }
      browser.close();
    },
  };
}
