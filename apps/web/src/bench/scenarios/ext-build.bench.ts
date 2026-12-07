/**
 * CORE3 lane A4 (D-core3-a4-*): the owner always runs the right extension. The extension's first frame says its
 * protocol and build; the server refuses a run on another protocol (a chat line, no act reaches the page) and only
 * warns softly when the protocol is the same but the build is not the app's commit. The idle logout never cuts a run.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { test } from "node:test";
import { EXT_BUILD_DIFFERS_LINE, EXT_OUTDATED_LINE, PROTOCOL_VERSION } from "@orchesh/shared";
import { buildLine } from "../../../../extension/src/build-line";
import { IDLE_MS, idleExpired } from "../../../../extension/src/idle";
import { approveSend, lastCard, lastRun } from "../harness/flows";
import { q } from "../harness/checks";
import { scenario } from "../harness/scenario";

const WA = "message chinnu saying hi on whatsapp";
const text = (card: { data: Record<string, unknown> } | undefined) => JSON.stringify(card?.data ?? {});

scenario("ext-build:extension-protocol-mismatch-warns", {}, async (w) => {
  w.ext.helloAs = { protocol: PROTOCOL_VERSION - 1, build: "abcdef1@1201-100000" }; // an older extension build
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const card = await lastCard(w, "your_turn");
  assert.ok(text(card).includes(EXT_OUTDATED_LINE), `the chat says the extension is out of date: ${text(card)}`);
  assert.ok(text(card).includes("rebuild and reload it"), "and what to do");
  const [now] = await q<{ status: string }>(w, `select status from runs where id = '${run.id}'`);
  assert.ok(["queued", "waiting_human"].includes(now!.status), `the run waits, it does not start: ${now!.status}`);
  assert.equal(w.ext.acts.length, 0, "no act ran in the browser");
  assert.ok(!w.ext.framesIn.some((f) => f.frame.t === "do"), "no `do` frame was even sent to that extension");
  // The side panel's footer says the same (its /api/build answer carries the app's protocol).
  const app = { id: "3199974@1207-100000", sha: "3199974", dirty: false, started_at: "2026-12-07T10:00:00.000Z", min_ext_version: null, protocol: PROTOCOL_VERSION };
  const line = buildLine("0.1.0", app, "abcdef1@1201-100000", PROTOCOL_VERSION - 1);
  assert.deepEqual([line.text, line.warn], [EXT_OUTDATED_LINE, true]);
});

scenario("ext-build:extension-without-hello-is-out-of-date", {}, async (w) => {
  w.ext.helloAs = null; // a build from before A4 never says hello
  await w.human.say(WA);
  const card = await lastCard(w, "your_turn");
  assert.ok(text(card).includes(EXT_OUTDATED_LINE), `an extension that says nothing is out of date: ${text(card)}`);
  assert.equal(w.ext.acts.length, 0, "no act ran");
});

scenario("ext-build:extension-same-protocol-new-build-soft-warning", {}, async (w) => {
  const warns: string[] = [];
  const warn = console.warn;
  console.warn = (...a: unknown[]) => void warns.push(a.join(" "));
  try {
    w.ext.helloAs = { protocol: PROTOCOL_VERSION, build: "abcdef1@1201-100000" }; // same protocol, another commit
    await w.human.say(WA);
    await approveSend(w);
  } finally {
    console.warn = warn;
  }
  assert.ok(warns.some((x) => /soft warning/.test(x)), `the server logs a soft warning: ${JSON.stringify(warns)}`);
  assert.ok(!warns.some((x) => /refused/.test(x)), "and does not refuse");
  const card = await lastCard(w, "your_turn");
  assert.ok(!text(card).includes(EXT_OUTDATED_LINE), "no out-of-date line in the chat");
  assert.ok(w.ext.acts.length > 0, "the run went on and acted");
  const app = { id: "3199974@1207-100000", sha: "3199974", dirty: false, started_at: "2026-12-07T10:00:00.000Z", min_ext_version: null, protocol: PROTOCOL_VERSION };
  const line = buildLine("0.1.0", app, "abcdef1@1201-100000");
  assert.ok(line.text.includes(EXT_BUILD_DIFFERS_LINE) && line.warn, `the panel shows a soft line: ${line.text}`);
  assert.ok(!line.text.includes(EXT_OUTDATED_LINE), "not the out-of-date line");
});

test("ext-build:no-idle-logout-during-run", () => {
  const device = { token: "t", label: "b" };
  const stale = Date.now() - IDLE_MS - 60_000; // 31 minutes of the user's silence
  assert.equal(idleExpired({ device, lastActivity: stale }), true, "an idle device with no run is logged out");
  assert.equal(idleExpired({ device, lastActivity: stale, runId: "run-1" }), false, "a live run pauses the idle timer");
  assert.equal(idleExpired({ device, lastActivity: Date.now(), runId: undefined }), false, "the clock restarts when the run ends");
});
