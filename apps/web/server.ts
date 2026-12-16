/**
 * One service (CLAUDE.md §6): Next.js plus the extension WebSocket gateway on the same port.
 * `/ws` upgrades go to the gateway (src/lib/ws/gateway.ts); every other request and upgrade goes to Next.
 *
 * Next attaches its own `upgrade` listener (dev HMR) to `httpServer` on the first request. It gets a server
 * that never listens, and non-/ws upgrades are re-emitted on it, so Next never sees `/ws` (its proxy matcher
 * would answer that request and end the socket).
 */
import "./als-global.ts";
import { createServer } from "node:http";
import next from "next";
import { WebSocketServer } from "ws";
import { HOST_LINK_MAX_BYTES, HOST_LINK_PATH, WS_MAX_PAYLOAD } from "@orchesh/shared";
import { startGateway } from "./src/lib/ws/gateway.ts";
import { handleStreamUpgrade } from "./src/lib/browser/stream.ts";
import { devAuthBypass } from "./src/lib/dev-auth.ts";
import { getBuild } from "./src/lib/build-info.ts";
import "./src/lib/engine/loop.ts"; // B4.3: registers the run handler on the gateway at boot
import "./src/lib/engine/training.ts"; // FX5.2: registers the training handler on the gateway at boot
import "./src/lib/controller/panel.ts"; // D-core2-2d: side panel presses go through the controller
import "./src/lib/jobs/index.ts"; // B9.1: retention timer (advisory-locked)
import "./src/lib/workflows/listener.ts"; // #5: a skill run that ends resumes its workflow run
import { hostLinkUpgrade } from "./src/lib/browser/live.ts"; // D-cloudrun1: a run that ends in the live browser revokes its device and stops its browser
import { startWebhookWorker } from "./src/lib/api/webhooks.ts";
import { dbFor } from "./src/lib/db.ts";

const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT ?? 3000);
// CORE2-6 (D-live1): the build id is fixed here, once, at start; /api/build and the app badge show it.
const build = getBuild();
// Throws (refuses to start) when ORCHESH_DEV_AUTH_BYPASS=1 is set in production.
if (devAuthBypass()) console.warn("WARNING: ORCHESH_DEV_AUTH_BYPASS=1, login is OFF: every request is the demo user (dev only, A-86)");

const nextUpgrades = createServer();
const app = next({ dev, hostname: "localhost", port, httpServer: nextUpgrades });
await app.prepare();
const handle = app.getRequestHandler();

// 8 MiB (shared WS_MAX_PAYLOAD): the extension drops a shot that would push a frame past WS_SAFE_FRAME_BYTES (M5).
// #15: signed webhooks for run events (outbox of migration 0040; claims keep several processes apart).
startWebhookWorker(() => dbFor("JOBS_DATABASE_URL"));

const wsUpgrade = startGateway(new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD }));

// D-srv: the server browser's viewer socket (frames out, takeover input in); the host's own port is never public.
const viewerWss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
// D-cloudrun3: a per-run browser host dials home here (Bearer start ticket, single use); it has no port of its own.
const hostWss = new WebSocketServer({ noServer: true, maxPayload: HOST_LINK_MAX_BYTES, perMessageDeflate: false });
const server = createServer((req, res) => void handle(req, res));
server.on("upgrade", (req, socket, head) => {
  const path = (req.url ?? "").split("?")[0];
  if (path === "/ws") wsUpgrade(req, socket, head);
  else if (path === "/api/browser/stream") void handleStreamUpgrade(viewerWss, req, socket, head);
  else if (path === HOST_LINK_PATH) hostLinkUpgrade(hostWss, req, socket, head);
  else nextUpgrades.emit("upgrade", req, socket, head);
});
server.listen(port, () => console.log(`> FINORCH ready on http://localhost:${port} (${dev ? "dev" : "production"}, build ${build.id})`));
