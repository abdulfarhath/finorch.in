import assert from "node:assert/strict";
import { test } from "node:test";
import { type LiveDeps, liveMode, startLiveWith, startMessage } from "./live";

const RUN = "66666666-6666-4666-8666-666666666666";

function deps(over: Partial<LiveDeps> = {}) {
  const calls: { start: { userId: string; start: Record<string, unknown>; pairCode?: string }[]; marked: string[]; codes: string[] } = { start: [], marked: [], codes: [] };
  const d: LiveDeps = {
    mode: () => "shared",
    hasSocket: () => false,
    isServer: async () => false,
    mark: async (runId, _u, server) => (calls.marked.push(`${runId}:${server}`), true),
    pairCode: async (_u, runId) => (calls.codes.push(runId), "ABCD2345"),
    shared: () => ({ start: async (o) => (calls.start.push(o), { ok: true }) }),
    perRun: async () => ({ ok: true }),
    ...over,
  };
  return { d, calls };
}

test("live mode: a launcher picks per run; else the shared host when its secret is set; else off", () => {
  assert.equal(liveMode({ BROWSER_LAUNCHER: "ecs" }), "per_run");
  assert.equal(liveMode({ BROWSER_LAUNCHER: "local", BROWSER_HOST_SECRET: "s".repeat(20) }), "per_run");
  assert.equal(liveMode({ BROWSER_HOST_SECRET: "s".repeat(20) }), "shared");
  assert.equal(liveMode({ BROWSER_LAUNCHER: "other" }), "off");
  assert.equal(liveMode({}), "off");
});

// one-device-per-run-pair-code
test("shared host: every run pairs with a code made for THAT run (G6) and is marked runs.where = server (G4)", async () => {
  const { d, calls } = deps();
  const r = await startLiveWith(d, "user-a", { run_id: RUN, mode: "training", start_url: "https://example.test/" });
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(calls.codes, [RUN]);
  assert.equal(calls.start[0]!.pairCode, "ABCD2345");
  assert.deepEqual(calls.start[0]!.start, { t: "start", run_id: RUN, mode: "training", start_url: "https://example.test/" });
  assert.deepEqual(calls.marked, [`${RUN}:true`]);
});

test("refusals: a second device, no live browser, or a failed start offers the user's own Chrome; nothing is marked", async () => {
  const sock = deps({ hasSocket: () => true });
  assert.match((await startLiveWith(sock.d, "u", { run_id: RUN, mode: "training" })).error ?? "", /own Chrome/);
  const twice = deps({ isServer: async () => true });
  assert.match((await startLiveWith(twice.d, "u", { run_id: RUN, mode: "training" })).error ?? "", /already in the FINORCH browser/);
  const off = deps({ mode: () => "off" });
  assert.equal((await startLiveWith(off.d, "u", { run_id: RUN, mode: "training" })).offerExtension, true);
  const bad = deps({ shared: () => ({ start: async () => ({ ok: false, error: "pair_failed" }) }) });
  assert.deepEqual(await startLiveWith(bad.d, "u", { run_id: RUN, mode: "training" }), { ok: false, error: "pair_failed", offerExtension: true });
  const down = deps({ shared: () => ({ start: async () => { throw new Error("ECONNREFUSED"); } }) });
  assert.equal((await startLiveWith(down.d, "u", { run_id: RUN, mode: "training" })).offerExtension, true);
  for (const x of [sock, twice, off, bad, down]) assert.deepEqual(x.calls.marked, []);
});

test("per run: the launcher path is taken and the start message holds ids, mode and page only (R2)", async () => {
  let got: unknown;
  const { d, calls } = deps({ mode: () => "per_run", perRun: async (_u, s) => ((got = s), { ok: true }) });
  assert.deepEqual(await startLiveWith(d, "u", { run_id: RUN, mode: "replay", title: "t" }), { ok: true });
  assert.deepEqual(got, { run_id: RUN, mode: "replay", title: "t" });
  assert.deepEqual(calls.start, [], "the shared host is not used");
  assert.deepEqual(Object.keys(startMessage({ run_id: RUN, mode: "replay", who: "blue" })).sort(), ["mode", "run_id", "t", "who"]);
});

// device-bound-to-run
test("device (G6): a run-bound device (the live browser's) may drive its own run only; the user's own extension any of theirs", async () => {
  const { deviceMayDrive } = await import("../device");
  const OTHER = "77777777-7777-4777-8777-777777777777";
  assert.equal(deviceMayDrive({ runId: RUN }, RUN), true);
  assert.equal(deviceMayDrive({ runId: RUN }, OTHER), false, "the token route answers 403 wrong_run");
  assert.equal(deviceMayDrive({ runId: null }, OTHER), true);
});
