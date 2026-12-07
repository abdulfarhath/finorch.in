/**
 * D-srv: the viewer WebSocket `/api/browser/stream?token=` on the :3100 server (wired in server.ts). It checks, in
 * order: the session cookie's user, the viewer token (signed, 60 s, bound to that user and run), that the run is a
 * server-browser run of that user; then it relays frames from the browser-host and the user's input to it. The host
 * drops input unless takeover is on; this relay also stops at the end of the run and tells the host to stop the screencast.
 */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import WebSocket, { type WebSocketServer } from "ws";
import { eq, isTerminal, runs, withUser } from "@orchesh/db";
import { getAuth } from "../auth";
import { appDb } from "../db";
import { devAuthBypass, devBypassUser } from "../dev-auth";
import { type HostClient, hostConfig, httpHostClient } from "./host-client";
import { serverRuns } from "./registry";
import { mayStream, watchRunEnd } from "./stream-rules";

/** The signed-in user of a raw upgrade request (cookie), or null. */
export async function userOfRequest(req: IncomingMessage): Promise<string | null> {
  if (devAuthBypass()) return (await devBypassUser()).id;
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") h.set(k, v);
  const s = await getAuth().api.getSession({ headers: h, query: { disableRefresh: true } });
  return s?.user.id ?? null;
}

export async function handleStreamUpgrade(wss: WebSocketServer, req: IncomingMessage, socket: Duplex, head: Buffer, host?: HostClient): Promise<void> {
  const cfg = hostConfig();
  const refuse = (code: number): void => {
    socket.write(`HTTP/1.1 ${code} Refused\r\nConnection: close\r\n\r\n`);
    socket.destroy();
  };
  if (!cfg) return refuse(503);
  const client = host ?? httpHostClient(cfg);
  const u = new URL(req.url ?? "/", "http://x");
  const verdict = mayStream({
    token: u.searchParams.get("token"),
    userId: await userOfRequest(req).catch(() => null),
    secret: cfg.secret,
    run: (runId, userId) => !!serverRuns.get(runId, userId),
  });
  if (!verdict.ok) return refuse(403);
  const { userId, runId } = verdict;
  wss.handleUpgrade(req, socket, head, (browser) => {
    const up = new WebSocket(client.streamUrl({ userId, runId }), { headers: client.headers(), perMessageDeflate: false });
    const queue: string[] = [];
    up.on("open", () => queue.splice(0).forEach((m) => up.send(m)));
    up.on("message", (d, isBinary) => browser.readyState === browser.OPEN && browser.send(d, { binary: isBinary }));
    up.on("close", () => browser.close(1000, "browser closed"));
    up.on("error", () => browser.close(1011, "browser unavailable"));
    browser.on("message", (d) => {
      const s = String(d);
      if (s.length > 64 * 1024) return;
      if (up.readyState === up.OPEN) up.send(s);
      else if (queue.length < 20) queue.push(s);
    });
    const stop = watchRunEnd({
      getStatus: () => withUser(appDb(), userId, async (tx) => (await tx.select({ s: runs.status }).from(runs).where(eq(runs.id, runId)))[0]?.s ?? null),
      isDone: (s) => isTerminal(s as Parameters<typeof isTerminal>[0]),
      onEnd: () => {
        serverRuns.delete(runId);
        void client.end({ userId, runId }).catch(() => undefined);
        browser.close(1000, "run ended");
      },
    });
    browser.on("close", () => {
      stop();
      up.close();
    });
  });
}
