import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { test } from "node:test";
import type { WebSocketServer } from "ws";
import { appOrigin, handleStreamUpgrade, originOk } from "./stream";

const SECRET = "k".repeat(32);
const RUN = "55555555-5555-4555-8555-555555555555";
const APP = "https://app.example.in";

function rig() {
  const written: string[] = [];
  let destroyed = false;
  let upgraded = 0;
  const socket = { write: (s: string) => void written.push(s), destroy: () => void (destroyed = true) } as unknown as Duplex;
  const wss = { handleUpgrade: () => void upgraded++ } as unknown as WebSocketServer;
  const host = { start: async () => ({ ok: true }), takeover: async () => true, end: async () => undefined, streamUrl: () => "ws://127.0.0.1:1/x", headers: () => ({}) };
  // The DB claim's rules (single use, of this user): proven in packages/db browser-runs.test.ts.
  const issued = new Map<string, { userId: string; used: boolean }>();
  const claim = async (token: string, userId: string) => {
    const t = issued.get(token);
    if (!t || t.used || t.userId !== userId) return null;
    t.used = true;
    return { runId: RUN };
  };
  let n = 0;
  const tok = () => {
    const t = `t${++n}`.padEnd(43, "x");
    issued.set(t, { userId: "user-a", used: false });
    return t;
  };
  const req = (o: { token?: string; origin?: string }) => ({ url: `/api/browser/stream${o.token ? `?token=${o.token}` : ""}`, headers: { ...(o.origin ? { origin: o.origin } : {}) } }) as unknown as IncomingMessage;
  const go = async (r: IncomingMessage, userOf: () => Promise<string | null>) => {
    written.length = 0;
    destroyed = false;
    await handleStreamUpgrade(wss, r, socket, Buffer.alloc(0), host, { userOf, appOrigin: APP, run: (id, u) => id === RUN && u === "user-a", claim });
    return { code: /^HTTP\/1.1 (\d+)/.exec(written[0] ?? "")?.[1], destroyed, upgraded };
  };
  return { req, go, tok };
}

// stream-upgrade-403s
test("handleStreamUpgrade: no cookie, no token, another user and a bad Origin each give 403", async () => {
  process.env.BROWSER_HOST_SECRET = SECRET;
  const { req, go, tok } = rig();
  assert.deepEqual(await go(req({ token: tok(), origin: APP }), async () => null), { code: "403", destroyed: true, upgraded: 0 }, "no cookie");
  assert.deepEqual(await go(req({ origin: APP }), async () => "user-a"), { code: "403", destroyed: true, upgraded: 0 }, "no token");
  assert.deepEqual(await go(req({ token: tok(), origin: APP }), async () => "user-b"), { code: "403", destroyed: true, upgraded: 0 }, "another user");
  assert.deepEqual(await go(req({ token: tok(), origin: "https://evil.example" }), async () => "user-a"), { code: "403", destroyed: true, upgraded: 0 }, "bad Origin");
  assert.deepEqual(await go(req({ token: tok() }), async () => "user-a"), { code: "403", destroyed: true, upgraded: 0 }, "no Origin");
  const ok = await go(req({ token: tok(), origin: APP }), async () => "user-a");
  assert.equal(ok.upgraded, 1, "the right user, token and Origin opens the socket");
});

test("stream origin rule: only the app's own origin", () => {
  assert.equal(appOrigin({ APP_URL: "https://app.example.in/x" }), APP);
  assert.equal(appOrigin({}), null);
  assert.equal(originOk(APP, APP), true);
  assert.equal(originOk("https://app.example.in.evil.com", APP), false);
  assert.equal(originOk(undefined, APP), false);
  assert.equal(originOk(APP, null), false);
});

test("handleStreamUpgrade per run: the viewer goes over the run's link (no host port); no link yet gives 503", async () => {
  const written: string[] = [];
  let upgraded = 0;
  const socket = { write: (s: string) => void written.push(s), destroy: () => undefined } as unknown as Duplex;
  const wss = { handleUpgrade: () => void upgraded++ } as unknown as WebSocketServer;
  const req = { url: `/api/browser/stream?token=${"p".repeat(43)}`, headers: { origin: APP } } as unknown as IncomingMessage;
  const base = { userOf: async () => "user-a", appOrigin: APP, run: () => true, claim: async () => ({ runId: RUN }), mode: () => "per_run" as const };
  await handleStreamUpgrade(wss, req, socket, Buffer.alloc(0), undefined, { ...base, viewerOf: () => null });
  assert.match(written[0] ?? "", /^HTTP\/1.1 503/);
  const v = { send: () => undefined, close: () => undefined, onMessage: () => undefined, onClose: () => undefined };
  await handleStreamUpgrade(wss, req, socket, Buffer.alloc(0), undefined, { ...base, viewerOf: (id) => (id === RUN ? v : null) });
  assert.equal(upgraded, 1);
  await handleStreamUpgrade(wss, req, socket, Buffer.alloc(0), undefined, { ...base, mode: () => "off" as const });
  assert.match(written.at(-1) ?? "", /^HTTP\/1.1 503/, "no live browser on this server");
});
