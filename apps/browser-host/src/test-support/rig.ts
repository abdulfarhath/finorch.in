// A real Chrome + the real extension worker + a stand-in engine + one static page, for the gate and vault tests.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrowserHost, type UserSession } from "../host.ts";
import { Cdp, type CdpLike } from "../cdp.ts";
import { launchChrome } from "../chrome-launch.ts";
import { readDist } from "../worker-vm.ts";
import { type FakeEngine, fakeEngine } from "./fake-engine.ts";

export const CHROME = process.env.CHROME_BIN ?? "/usr/bin/google-chrome";
export const skipChrome = process.env.SMOKE === "0" || !existsSync(CHROME);
export const EXT_ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
export const RUN = "22222222-2222-4222-8222-222222222222";

export interface Rig {
  host: BrowserHost;
  engine: FakeEngine;
  session: UserSession;
  /** Every CDP method the host sent to Chrome, with its params (for what-typed-by-whom checks). */
  sent: { method: string; params: Record<string, unknown> }[];
  evalMain(expr: string): Promise<unknown>;
  /** Start the run, wait for the worker's socket and take the first look. */
  look(): Promise<{ epoch: number; els: { id: number; role: string; label?: string }[]; page_sig: string }>;
  close(): Promise<void>;
}

export async function makeRig(o: { enginePort: number; pagePort: number; html: string; mode?: "training" | "replay"; /** Own page routes (downloads, uploads); default: `html` for every URL. */ handler?: (q: IncomingMessage, r: ServerResponse) => void; files?: Record<string, { mime: string; body: Buffer }> }): Promise<Rig> {
  const work = mkdtempSync(join(tmpdir(), "finorch-rig-"));
  const dist = join(work, "dist");
  execFileSync("node", [join(import.meta.dirname, "../../../extension/build.mjs")], { env: { ...process.env, APP_URL: `http://localhost:${o.enginePort}`, EXT_OUT_DIR: dist }, stdio: "ignore" });
  const page = createServer(o.handler ?? ((_q, r) => (r.writeHead(200, { "content-type": "text/html" }), r.end(o.html))));
  await new Promise<void>((r) => page.listen(o.pagePort, "127.0.0.1", r));
  const engine = await fakeEngine(o.enginePort, { extOrigin: EXT_ORIGIN, hosts: ["localhost"], runId: RUN, ...(o.files ? { files: o.files } : {}) });
  const sent: Rig["sent"] = [];
  const host = new BrowserHost({
    profileRoot: join(work, "profiles"),
    dist: readDist(dist, EXT_ORIGIN),
    appOrigin: engine.origin,
    extOrigin: EXT_ORIGIN,
    secret: "s".repeat(20),
    allowPrivate: true, // the test page is on 127.0.0.1
    connect: async (userId) => {
      const l = await launchChrome(join(work, "profiles"), userId, CHROME);
      const real = await Cdp.connect(l.wsUrl);
      const cdp: CdpLike = {
        send: (method, params, sessionId) => (sent.push({ method, params: (params ?? {}) as Record<string, unknown> }), real.send(method, params, sessionId)),
        on: (h) => real.on(h),
        close: () => real.close(),
      };
      return { cdp, kill: l.kill };
    },
  });
  const rig: Rig = {
    host, engine, sent,
    session: undefined as unknown as UserSession,
    evalMain: (expr) => rig.session.worker.browser.evaluate(rig.session.worker.browser.front()!.id, expr, "main"),
    async look() {
      const url = `http://localhost:${o.pagePort}/`;
      const r = (await host.startRun("user-1", { t: "start", run_id: RUN, mode: o.mode ?? "training", start_url: url }, "ABCD2345")) as { ok?: boolean };
      if (!r.ok) throw new Error(`start failed ${JSON.stringify(r)}`);
      rig.session = await host.session("user-1");
      await engine.waitFor((f) => f.t === "hello");
      engine.send({ t: "start", mode: o.mode ?? "training", start_url: url });
      engine.send({ t: "do", act: { op: "WAIT", reason: "look" }, wait_ms: 300 });
      const s = (await engine.waitFor((f) => f.t === "snapshot")) as { epoch: number; snapshot: { page_sig: string; els: { id: number; role: string; label?: string }[] } };
      return { epoch: s.epoch, els: s.snapshot.els, page_sig: s.snapshot.page_sig };
    },
    async close() {
      await host.closeAll();
      await engine.close();
      page.closeAllConnections();
      page.close();
    },
  };
  return rig;
}
