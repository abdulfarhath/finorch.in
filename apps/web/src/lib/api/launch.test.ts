/** D-startcard4: the default API launcher starts only a run placed in the live browser; one placed in the owner's Chrome waits. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { apiLauncher, setApiLauncher } from "./launch";

test("a run placed in the owner's own Chrome is never started in the live browser (it waits)", async () => {
  setApiLauncher(null);
  const was = process.env.BROWSER_LAUNCHER;
  process.env.BROWSER_LAUNCHER = "local"; // a live browser is set up: still not used for this run
  try {
    assert.deepEqual(await apiLauncher()("0190a000-0000-7000-8000-0000000000a1", { run_id: "0190a000-0000-7000-8000-0000000000e1", mode: "replay" }, { where: "local" }), { ok: false });
  } finally {
    if (was === undefined) delete process.env.BROWSER_LAUNCHER; else process.env.BROWSER_LAUNCHER = was;
  }
});
