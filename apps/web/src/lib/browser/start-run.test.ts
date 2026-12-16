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

test("D-startcard1: the server's placement wins over the page's choice and is never sent to the extension", async () => {
  const sent: unknown[] = [];
  const { d, calls } = make("local");
  d.extension = async (_id, s) => { sent.push(s); calls.push("extension"); return { ok: true, said: "ext" }; };
  await startRun(d, "ext1", { ...(START as object), where: "server" } as never, undefined, "Started");
  assert.deepEqual(calls, ["server:r1"], "placed in the live browser: the server starts it although this page says local");
  const page = make("server");
  page.d.extension = d.extension;
  await startRun(page.d, "ext1", { ...(START as object), where: "local" } as never, undefined, "Started");
  assert.deepEqual(page.calls, [], "placed in the user's Chrome: the extension starts it although this page says server");
  assert.equal(sent.length, 1);
  assert.equal("where" in (sent[0] as object), false, "the extension never gets the placement");
});
