/**
 * CORE2-1 (SPEC-5 §5.1 V-2..V-6): the value scopes on the real database (PGlite, real migrations, RLS as the user).
 * Resolution when a step needs `session.x`: the run's own value, then the recipe default, then the profile value, then
 * nothing (the caller asks). Built-ins `session.run_id` / `session.today` are code's. A retry copies the source run's
 * values (source `copied`); nothing writes a run value into the profile.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { copyRunValues, putRunValue, readRunValueForTyping, runValueRows, withUser } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { saveProfileValues } from "@/lib/sessions";
import { q } from "../harness/checks";
import { lastRun, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";

const WA = "message chinnu saying hi on whatsapp";

scenario("values:resolution-run-default-profile-ask", { world: { values: { "session.pan": { value: "ABCPE1234F", label: "PAN" } } } }, async (w) => {
  const a = (await waOrder(w, WA))!;
  await waOrder(w, "message husn saying hello on whatsapp");
  const b = (await lastRun(w))!;
  assert.notEqual(a.id, b.id);
  await withUser(appDb(), w.user.id, async (tx) => {
    const read = async (runId: string, name: string, defaults?: Map<string, string>) =>
      (await readRunValueForTyping(tx, runId, name, defaults ? { defaults } : {}))?.value ?? null;
    // V-2: each run reads its own order's values, never the other's.
    const typedA = (await runValueRows(tx, a.id)).filter((r) => r.scope === "run").map((r) => r.name);
    assert.ok(typedA.length >= 2, `run A holds its own values: ${typedA.join(", ")}`);
    const valuesA = await Promise.all(typedA.map((n) => read(a.id, n)));
    const valuesB = await Promise.all(typedA.map((n) => read(b.id, n)));
    assert.deepEqual(valuesA.filter(Boolean).sort(), ["chinnu", "hi"]);
    assert.ok(!valuesB.some((v) => v === "chinnu" || v === "hi"), "run B never reads run A's values");
    // V-3: run value > recipe default > profile value > nothing.
    const contact = typedA.find((n) => (valuesA[typedA.indexOf(n)] ?? "") === "chinnu")!;
    assert.equal(await read(a.id, contact, new Map([[contact, "default contact"]])), "chinnu", "the run's own value wins over a default");
    assert.equal(await read(a.id, "session.company", new Map([["session.company", "Fakecorp"]])), "Fakecorp", "a default when the run has none");
    assert.equal(await read(a.id, "session.pan"), "ABCPE1234F", "the profile value when the run has none");
    assert.equal(await read(a.id, "session.pan", new Map([["session.pan", "ABCPF9999K"]])), "ABCPF9999K", "the default wins over the profile");
    await putRunValue(tx, { userId: w.user.id, runId: a.id, name: "session.pan", value: "ABCPT4321Q", source: "you" });
    assert.equal(await read(a.id, "session.pan"), "ABCPT4321Q", "the run's own value wins over the profile");
    assert.equal(await read(b.id, "session.pan"), "ABCPE1234F", "another run still reads the profile");
    assert.equal(await read(a.id, "session.nothing_here"), null, "no value anywhere: the caller asks");
    // V-6: built-ins come from code.
    assert.equal(await read(a.id, "session.run_id"), a.id);
    assert.match((await read(a.id, "session.today"))!, /^\d{4}-\d{2}-\d{2}$/);
    await assert.rejects(putRunValue(tx, { userId: w.user.id, runId: a.id, name: "session.today", value: "2026-01-01", source: "you" }));
    // V-4: a retry copies the source run's values (source copied), and only those.
    const copied = await copyRunValues(tx, { userId: w.user.id, fromRunId: a.id, toRunId: b.id });
    assert.ok(copied.includes(contact));
    assert.equal(await read(b.id, contact), "chinnu");
    // V-5: the profile's own write path refuses a password (only the login card keeps one).
    const r = await saveProfileValues(tx, { id: w.user.id }, { "session.password": { value: "x" } });
    assert.deepEqual(r.filled, []);
  });
  // V-5: no run wrote the profile: only the PAN the user saved is there, unchanged.
  const prof = await q<{ name: string; source: string }>(w, `select name, source from profile_values where user_id = '${w.user.id}' order by name`);
  assert.deepEqual(prof, [{ name: "profile.pan", source: "you" }]);
  const src = await q<{ source: string }>(w, `select distinct source from run_values where run_id = '${b.id}' and text_hash is not null order by source`);
  assert.ok(src.some((s) => s.source === "copied"), "copied values carry source copied");
});
