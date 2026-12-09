// D-srv smoke: a REAL Chrome, the REAL built extension worker (dist/background.js in a vm), a stand-in engine (no AI,
// no database) and a static local page. A 2-step task (look, click) runs; the viewer receives frames. Needs Chrome
// (/usr/bin/google-chrome or CHROME_BIN) and about 700 MB: skipped when SMOKE=0 or Chrome is missing.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BrowserHost } from "./host.ts";
import { LauncherClient } from "./launcher-client.ts";
import { fakeEngine } from "./test-support/fake-engine.ts";
import { readDist } from "./worker-vm.ts";
import type { ViewerOut } from "./viewer.ts";
import { Viewer } from "./viewer.ts";

const CHROME = process.env.CHROME_BIN ?? "/usr/bin/google-chrome";
const skip = process.env.SMOKE === "0" || !existsSync(CHROME);
const EXT_ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const RUN = "11111111-1111-4111-8111-111111111111";
const ENGINE_PORT = 4510;
const PAGE_PORT = 4511;

test("smoke: server hands run a 2-step task on a local page and the viewer gets frames", { skip, timeout: 120_000 }, () => smoke(false));

// smoke-launcher
// The same task, but Chrome is started by the REAL root launcher under its own uid (needs root); the host process only talks to it.
test("smoke (root launcher): the same 2-step task with Chrome started by the launcher under the user's own uid", { skip: skip || process.getuid?.() !== 0, timeout: 120_000 }, () => smoke(true));

async function smoke(useLauncher: boolean): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), "finorch-smoke-"));
  const dist = join(work, "dist");
  execFileSync("node", [join(import.meta.dirname, "../../extension/build.mjs")], { env: { ...process.env, APP_URL: `http://localhost:${ENGINE_PORT}`, EXT_OUT_DIR: dist }, stdio: "ignore" });

  const page = createServer((_q, r) => {
    r.writeHead(200, { "content-type": "text/html" });
    r.end(`<!doctype html><title>t</title><h1 id=h>Welcome</h1><button id=b onclick="document.getElementById('h').textContent='Clicked';this.disabled=true">Go on</button>`);
  });
  await new Promise<void>((r) => page.listen(PAGE_PORT, "127.0.0.1", r));
  const engine = await fakeEngine(ENGINE_PORT, { extOrigin: EXT_ORIGIN, hosts: ["localhost"], runId: RUN });
  chmodSync(work, 0o711); // a per-user uid must be able to walk down to its own profile dir
  const host = new BrowserHost({ profileRoot: join(work, "profiles"), dist: readDist(dist, EXT_ORIGIN), appOrigin: engine.origin, extOrigin: EXT_ORIGIN, secret: "s".repeat(20), allowPrivate: true, egressExtraPorts: [PAGE_PORT] });
  let launcher: LauncherClient | undefined;
  try {
    if (useLauncher) {
      const proxy = await host.egressProxy();
      launcher = await LauncherClient.start({ profileRoot: join(work, "profiles"), chromeBin: CHROME, proxy: proxy.url, noSandbox: true, devtools: "pipe", sockDir: join(work, "sock"), uidBase: 42000, uidCount: 10, hostUid: 42990, hostGid: 42990 });
      host.cfg.launcher = launcher;
    }
    await run(host, engine);
  } finally {
    await host.closeAll();
    launcher?.close();
    await engine.close();
    page.closeAllConnections();
    page.close();
  }
}

async function run(host: BrowserHost, engine: Awaited<ReturnType<typeof fakeEngine>>): Promise<void> {
  const started = (await host.startRun("user-1", { t: "start", run_id: RUN, mode: "training", start_url: `http://localhost:${PAGE_PORT}/` }, "ABCD2345")) as { ok?: boolean; error?: string };
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.equal(engine.paired, 1, "paired once as a device");

  // viewer: collect frames and ack each (one in flight)
  const s = await host.session("user-1");
  const frames: { at: number }[] = [];
  const t0 = Date.now();
  const out = (m: ViewerOut) => {
    if (m.t === "frame") {
      frames.push({ at: Date.now() - t0 });
      void viewer.onClient({ k: "ack", seq: m.seq });
    }
  };
  const viewer: Viewer = new Viewer({ cdp: s.cdp, session: () => s.worker.browser.front()?.sessionId, out, takeover: () => false });
  // The host re-checks the front tab every 500 ms (host.ts attachViewer): the first tab can be replaced while the run starts, and one
  // refresh() then hits "Not attached to an active page" and shows nothing (this was the flaky `frames arrived: 0`). Do the same here.
  await viewer.refresh();
  const tick = setInterval(() => void viewer.refresh(), 500);

  await engine.waitFor((f) => f.t === "hello"); // the worker opened its run socket
  // step 1: look. The worker snapshots the page and sends it.
  engine.send({ t: "start", mode: "training", start_url: `http://localhost:${PAGE_PORT}/` });
  engine.send({ t: "do", act: { op: "WAIT", reason: "look" }, wait_ms: 500 });
  const snap = (await engine.waitFor((f) => f.t === "snapshot")) as { epoch: number; snapshot: { els: { id: number; role: string; label?: string }[] } };
  const btn = snap.snapshot.els.find((e) => e.role === "button" && e.label === "Go on");
  assert.ok(btn, "the snapshot names the button (labels only, R3)");

  // step 2: click it. The page changes; a new snapshot comes back.
  const before = engine.got.filter((f) => f.t === "snapshot").length;
  engine.send({ t: "do", act: { op: "CLICK", target_id: btn.id, reason: "go on" }, epoch: snap.epoch, wait_ms: 500 });
  await engine.waitFor((f) => f.t === "snapshot" && engine.got.filter((g) => g.t === "snapshot").length > before);
  const res = engine.got.filter((f) => f.t === "result").at(-1);
  assert.equal(res?.ok, true, JSON.stringify(res));
  const text = await s.worker.browser.evaluate(s.worker.browser.front()!.id, "document.getElementById('h').textContent", "main");
  assert.equal(text, "Clicked", "the click landed in the real page");
  await new Promise((r) => setTimeout(r, 800));
  assert.ok(frames.length >= 2, `frames arrived: ${frames.length}`);
  console.log(`SMOKE frames=${frames.length} first_frame_ms=${frames[0]?.at} last_frame_ms=${frames.at(-1)?.at}`);
  clearInterval(tick);
  await viewer.end("test");
}
