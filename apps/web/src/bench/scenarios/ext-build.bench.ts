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
import { IDLE_MS } from "../../../../extension/src/idle";
import { holdRun } from "@/lib/ws/browser-hold";
import { hasSocket } from "@/lib/ws/gateway";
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

const outdatedCards = (w: Parameters<typeof q>[0], runId: string) =>
  q<{ n: number }>(w, `select count(*)::int n from messages where card->>'t' = 'your_turn' and card->'data'->>'runId' = '${runId}' and card::text like '%rebuild and reload it%'`);

scenario("ext-build:outdated-extension-reconnects-one-card", {}, async (w) => {
  w.ext.helloAs = { protocol: PROTOCOL_VERSION - 1, build: "abcdef1@1201-100000" };
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  assert.equal((await outdatedCards(w, run.id))[0]!.n, 1, "one out-of-date card at first");
  // The worker sleeps; its tick alarm opens a socket again, twice; the same verdict each time.
  for (let i = 0; i < 2; i++) {
    assert.equal(hasSocket(run.id), false, "the refused socket was closed by the server");
    await w.ext.reattach();
    await w.idle();
  }
  assert.equal((await outdatedCards(w, run.id))[0]!.n, 1, "the same cause is told once, not on every reconnect");
  assert.equal(w.ext.acts.length, 0, "still nothing acted");
});

scenario("ext-build:outdated-over-browser-hold-tells-the-owner", {}, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  // The run already waits for its browser (socket dropped >8 s): a SETUP gate marked ~hold:browser, then the old extension comes back.
  await q(w, `update runs set status = 'waiting_human' where id = '${run.id}'`);
  await q(w, `update gate_events set closed_at = now() where run_id = '${run.id}' and closed_at is null`);
  assert.equal(await holdRun(w.user.id, run.id, "browser"), "held");
  assert.equal((await outdatedCards(w, run.id))[0]!.n, 0, "the browser hold does not say out of date");
  await holdRun(w.user.id, run.id, "outdated");
  const [g] = await q<{ step_id: string }>(w, `select step_id from gate_events where run_id = '${run.id}' and closed_at is null`);
  assert.equal(g!.step_id, "~hold:outdated", "the hold is re-marked with the real cause");
  assert.equal((await outdatedCards(w, run.id))[0]!.n, 1, "the owner sees the out-of-date line");
  await holdRun(w.user.id, run.id, "outdated");
  assert.equal((await outdatedCards(w, run.id))[0]!.n, 1, "and only once");
});

test("ext-build:no-idle-logout-during-run", async () => {
  // Through the wiring the extension really uses (device.ts), with an in-memory chrome.storage.session.
  const g = globalThis as Record<string, unknown>;
  Object.assign(g, { __APP_URL__: "http://localhost:3100", __SITE_ACCESS__: "all", __EXT_BUILD__: "test@0101-000000" });
  const store: Record<string, unknown> = {};
  g.chrome = {
    storage: {
      session: {
        get: async (keys: string | string[]) => Object.fromEntries([keys].flat().filter((k) => k in store).map((k) => [k, store[k]])),
        set: async (patch: Record<string, unknown>) => void Object.assign(store, patch),
        remove: async (keys: string | string[]) => void [keys].flat().forEach((k) => delete store[k]),
      },
    },
  };
  const { getSession, idleExpired } = await import("../../../../extension/src/device");
  const { endRun } = await import("../../../../extension/src/socket");
  const { forgetRunLocally, STUCK_STEP_KEY } = await import("../../../../extension/src/run-end");
  const device = { token: "t", label: "b" };
  const stale = Date.now() - IDLE_MS - 60_000; // 31 minutes of the user's silence
  assert.equal(idleExpired({ device, lastActivity: stale }), true, "an idle device with no run is logged out");
  assert.equal(idleExpired({ device, lastActivity: stale, runId: "run-1" }), false, "a live run pauses the idle timer");
  // A run longer than 30 minutes ends by either real path; each must forget the run AND restart the idle clock.
  const ends: [string, () => Promise<void>, string][] = [
    ["socket.ts endRun (the server closed with 1000 / 4004, or the token route said 403 / 404 / 409 / 410)", endRun, "outbox"],
    ["run-end.ts forgetRunLocally (the stop button, background.ts endRunLocal)", forgetRunLocally, STUCK_STEP_KEY],
  ];
  for (const [name, end, ownKey] of ends) {
    for (const k of Object.keys(store)) delete store[k];
    Object.assign(store, { device, lastActivity: stale, runId: "run-1", conn: "open", [ownKey]: { runId: "run-1" } });
    await end();
    const s = await getSession();
    assert.equal(s.runId, undefined, `${name}: the run is forgotten`);
    assert.equal(ownKey in store, false, `${name}: the path's own key goes too`);
    assert.equal(idleExpired(s), false, `${name}: right after a long run the owner is not logged out: the clock restarted`);
  }
  // Neither end may bypass the shared helper with a bare session.remove of the run keys (the old code, no clock restart).
  const { readFileSync } = await import("node:fs");
  for (const f of ["socket.ts", "background.ts"]) {
    const src = readFileSync(new URL(`../../../../extension/src/${f}`, import.meta.url), "utf8");
    assert.ok(!/session\.remove\(\s*\[\s*"runId"/.test(src), `${f} does not remove runId by hand`);
  }
});
