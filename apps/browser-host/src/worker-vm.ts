// D-srv: load the BUILT extension worker (background.js) in a Node vm with the chrome shim. This is the same code
// that runs in the owner's Chrome, so every gate (R1, R2, approve frames, D-cc1 secret fill) is the extension's own.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import WebSocket from "ws";
import { Browser } from "./browser.ts";
import type { CdpLike } from "./cdp.ts";
import { makeChrome } from "./chrome-shim.ts";
import { type DownloadFiles, ServerDownloads } from "./downloads.ts";
import { membraneContext } from "./membrane.ts";
import { blockedUrl, dnsResolve } from "./ssrf.ts";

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

/**
 * Where the worker really connects. The extension bundle only allows plain http for `localhost`, so a dev container on a
 * bridge network (no `network_mode: host`) keeps APP_URL = http://localhost:PORT in the bundle and reaches the engine at
 * `engineUrl` (http://host.docker.internal:PORT). Only requests to the app's own origin are moved; nothing else is.
 */
export function engineRewrite(appOrigin: string, engineUrl: string | undefined): (url: string | URL) => string {
  return (url) => {
    const u = new URL(String(url));
    const app = new URL(appOrigin);
    const web = u.protocol === "ws:" || u.protocol === "wss:";
    if (!engineUrl || u.host !== app.host || u.protocol.replace(/^ws/, "http") !== app.protocol) return u.href; // ws(s) of the app counts as the app
    const to = new URL(engineUrl);
    u.protocol = web ? to.protocol.replace(/^http/, "ws") : to.protocol;
    u.host = to.host;
    return u.href;
  };
}

export async function startWorker(cdp: CdpLike, dist: Dist, o: { appOrigin: string; extOrigin: string; allowPrivate?: boolean; engineUrl?: string; downloadDir?: string; downloadFiles?: DownloadFiles }): Promise<Worker> {
  const toEngine = engineRewrite(o.appOrigin, o.engineUrl);
  const browser = new Browser(cdp, { extId: dist.extId, content: dist.content, hook: dist.hook }, { ...(o.allowPrivate ? { allowPrivate: true } : {}) });
  // Files the site downloads (feature #8): Chrome saves into this user's own directory; see downloads.ts.
  const downloads = o.downloadDir
    ? new ServerDownloads(cdp, { dir: o.downloadDir, ...(o.downloadFiles ? { files: o.downloadFiles } : {}), frameUrl: (id) => browser.frameUrl(id), blocked: (u) => (o.allowPrivate ? Promise.resolve(false) : blockedUrl(u, dnsResolve)) })
    : undefined;
  const shim = makeChrome({ extId: dist.extId, version: dist.version, browser, ...(downloads ? { downloads } : {}) });
  browser.onContentMessage = (tab, msg, frameId) => shim.fromTab(tab, msg, frameId);

  // The engine checks `Origin == EXTENSION_ORIGIN` on every route and on the WebSocket upgrade (CONTRACT.md).
  const hostFetch = (input: string | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("origin", o.extOrigin);
    return fetch(toEngine(input), { ...init, headers });
  };
  class HostWebSocket extends WebSocket {
    constructor(url: string) {
      super(toEngine(url), { headers: { Origin: o.extOrigin } });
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
  // Every value goes in behind the membrane (membrane.ts): nothing in the context reaches the host's `Function` or `process`.
  const ctx = membraneContext(sandbox);
  await downloads?.start();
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
      void downloads?.dispose();
    },
  };
}
