import assert from "node:assert/strict";
import { test } from "node:test";
import { startRun, type Starters } from "./start-run";

const START = { run_id: "r1", mode: "replay", start_url: "https://x.test/", title: "t" } as never;
const make = (where: "local" | "server") => {
  const calls: string[] = [];
  const d: Starters = {
    where: () => where,
    server: async (s) => { calls.push(`server:${s.run_id}`); return { ok: true }; },
    extension: async () => { calls.push("extension"); return { ok: true, said: "ext" }; },
  };
  return { d, calls };
};

test("a server-run start calls startServerRun and not the extension", async () => {
  const { d, calls } = make("server");
  const r = await startRun(d, "ext1", START, undefined, "Started");
  assert.deepEqual(calls, ["server:r1"]);
  assert.deepEqual(r, { ok: true, said: "Started" });
});

test("a local start calls the extension and not the server", async () => {
  const { d, calls } = make("local");
  const r = await startRun(d, "ext1", START, undefined, "Started");
  assert.deepEqual(calls, ["extension"]);
  assert.equal(r.said, "ext");
});

test("a refused server start (409) is said and not ok", async () => {
  const { d } = make("server");
  d.server = async () => ({ ok: false, error: "already running" });
  assert.deepEqual(await startRun(d, null, START, undefined, "Started"), { ok: false, said: "already running" });
});
