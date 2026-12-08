import assert from "node:assert/strict";
import { test } from "node:test";
import { takeOver } from "./takeover";
import { watchRunEnd } from "./stream-rules";

function deps(o: { hostRefuses?: boolean } = {}) {
  const log: string[] = [];
  return {
    log,
    d: {
      hostTakeover: async (on: boolean) => (log.push(`host:${on}`), !o.hostRefuses),
      audit: async (on: boolean) => void log.push(`audit:${on}`),
    },
  };
}

// takeover-one-pause: the web route asks the host once; the host owns the pause / resume (host.test: order), so there is no second one
test("take over and give back are ONE host call each (no second pause or resume from the web route)", async () => {
  const a = deps();
  assert.deepEqual(await takeOver(a.d, true), { ok: true });
  assert.deepEqual(a.log, ["host:true", "audit:true"]);
  const b = deps();
  assert.deepEqual(await takeOver(b.d, false), { ok: true });
  assert.deepEqual(b.log, ["host:false", "audit:false"]);
});

test("take over: if the host refuses, nothing is audited and the answer is not ok", async () => {
  const a = deps({ hostRefuses: true });
  const r = await takeOver(a.d, true);
  assert.equal(r.ok, false);
  assert.deepEqual(a.log, ["host:true"]);
});

test("stream: a finished run ends the relay once", async () => {
  let status: string | null = "running";
  let ended = 0;
  const stop = watchRunEnd({ getStatus: async () => status, isDone: (s) => ["done", "failed", "stopped"].includes(s), onEnd: () => void ended++, everyMs: 5 });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(ended, 0);
  status = "done";
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(ended, 1);
  status = "done";
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(ended, 1, "ended once");
  stop();
});
