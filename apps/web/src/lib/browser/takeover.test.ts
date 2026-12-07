import assert from "node:assert/strict";
import { test } from "node:test";
import { takeOver } from "./takeover";
import { watchRunEnd } from "./stream-rules";

function deps(o: { pauseFails?: boolean } = {}) {
  const log: string[] = [];
  return {
    log,
    d: {
      pauseAgent: async () => {
        log.push("pause");
        if (o.pauseFails) throw new Error("no");
      },
      resumeAgent: async () => void log.push("resume"),
      hostInput: async (on: boolean) => (log.push(`input:${on}`), true),
    },
  };
}

// takeover-pauses-agent
test("take over pauses the agent BEFORE input is allowed; give back stops input BEFORE the agent resumes", async () => {
  const a = deps();
  assert.deepEqual(await takeOver(a.d, true), { ok: true });
  assert.deepEqual(a.log, ["pause", "input:true"]);
  const b = deps();
  assert.deepEqual(await takeOver(b.d, false), { ok: true });
  assert.deepEqual(b.log, ["input:false", "resume"]);
});

test("take over: if the agent cannot be paused, input stays off", async () => {
  const a = deps({ pauseFails: true });
  const r = await takeOver(a.d, true);
  assert.equal(r.ok, false);
  assert.deepEqual(a.log, ["pause"], "no input:true after a failed pause");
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
