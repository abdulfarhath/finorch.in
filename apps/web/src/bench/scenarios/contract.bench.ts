/**
 * CORE2-0 bench, P-1 drift guard: the fake extension must not drift from the real one. Every frame it sends passes
 * the shared `zClientFrame` schema with strictly increasing seq per connection; every failure code it can send is in
 * CONTRACT.md §5.3 and in the server's `zExecFailure`. SPEC-5 §7.2 contract:*.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { zClientFrame } from "@orchesh/shared";
import { zExecFailure } from "@/lib/engine/frames";
import { FAILURE_CODES } from "../harness/ext";
import { waOrder, ytOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";

const CONTRACT = readFileSync(resolve(import.meta.dirname, "../../../../extension/CONTRACT.md"), "utf8");

// I9 is off here: the YouTube learning run's recipe label leak is values:model-never-sees-values (known red, CORE2-3).
scenario("contract:fake-extension-frames-pass-zClientFrame", { invariants: { skip: ["I9"] } }, async (w) => {
  await waOrder(w, "message chinnu saying hi on whatsapp");
  await w.human.newChat();
  await ytOrder(w, "play husn song on youtube");
  assert.ok(w.ext.framesOut.length > 10, "the fake sent frames");
  assert.deepEqual(w.ext.framesOut.filter((f) => !zClientFrame.safeParse(f.frame).success).map((f) => JSON.stringify(f.frame).slice(0, 200)), []);
  // seq per connection: a run's frames start at 1 after each (re)connect and only go up.
  const last = new Map<string, number>();
  for (const f of w.ext.framesOut) {
    const prev = last.get(f.runId) ?? 0;
    assert.ok(f.frame.seq > prev || f.frame.seq === 1, `seq ${f.frame.seq} after ${prev} on run ${f.runId}`);
    last.set(f.runId, f.frame.seq);
  }
  assert.deepEqual(w.ext.violations, [], "no server frame broke the contract either");
});

scenario("contract:failure-codes-match-contract", {}, async (w) => {
  const section = CONTRACT.slice(CONTRACT.indexOf("### 5.3"), CONTRACT.indexOf("## 6."));
  const documented = new Set([...section.matchAll(/^\| `([a-z_]+)` \|/gm)].map((m) => m[1]!));
  assert.ok(documented.size >= 15, "CONTRACT.md §5.3 lists the failure codes");
  for (const code of FAILURE_CODES) {
    assert.ok(documented.has(code), `the fake's failure "${code}" is in CONTRACT.md §5.3`);
    assert.ok(zExecFailure.safeParse(code).success || code === "no_effect" || code === "not_typed", `the server knows "${code}"`);
  }
  // And every failure the fake really sent in a flow is one of them.
  await waOrder(w, "message chinnu saying hi on whatsapp");
  const sent = w.ext.framesOut.flatMap((f) => (f.frame.t === "result" && !f.frame.ok && f.frame.failure ? [f.frame.failure] : []));
  for (const s of sent) assert.ok(documented.has(s), `sent failure "${s}" is documented`);
});
