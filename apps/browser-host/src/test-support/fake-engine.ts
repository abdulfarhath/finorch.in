// Test stand-in for the :3100 engine: the three HTTP routes the extension worker calls (pair, allowlist, run token) and
// the run WebSocket. It sends valid `zServerFrame`s, so the REAL worker bundle answers them. No AI, no database.
import { createServer, type Server } from "node:http";
import { type WebSocket, WebSocketServer } from "ws";

export interface FakeEngine {
  origin: string;
  server: Server;
  /** Frames the worker sent, in order. */
  got: Record<string, unknown>[];
  /** Send a server frame (seq and run_id are added). */
  send(frame: Record<string, unknown>): void;
  waitFor(pred: (f: Record<string, unknown>) => boolean, ms?: number): Promise<Record<string, unknown>>;
  /** The next frame (after this call) that matches. */
  next(pred: (f: Record<string, unknown>) => boolean, ms?: number): Promise<Record<string, unknown>>;
  paired: number;
  /** Evidence downloads the worker posted (`/evidence/download`): headers and the raw bytes. */
  uploads: { headers: Record<string, string | string[] | undefined>; body: Buffer }[];
  /** `/evidence/missing` notes the worker posted. */
  missing: Record<string, unknown>[];
  close(): Promise<void>;
}

export async function fakeEngine(port: number, o: { extOrigin: string; hosts: string[]; runId: string; onOpen?: (e: FakeEngine) => void; /** Files the worker may GET at `/runs/:id/files/:key` (an UPLOAD act's file). */ files?: Record<string, { mime: string; body: Buffer }> }): Promise<FakeEngine> {
  const got: Record<string, unknown>[] = [];
  const waiters: { pred: (f: Record<string, unknown>) => boolean; res: (f: Record<string, unknown>) => void }[] = [];
  let sock: WebSocket | undefined;
  let seq = 0;
  const wss = new WebSocketServer({ noServer: true });
  const eng: FakeEngine = {
    origin: `http://localhost:${port}`,
    got,
    paired: 0,
    uploads: [],
    missing: [],
    server: undefined as unknown as Server,
    send(frame) {
      sock?.send(JSON.stringify({ ...frame, run_id: o.runId, seq: ++seq }));
    },
    waitFor(pred, ms = 15_000) {
      const have = got.find(pred);
      if (have) return Promise.resolve(have);
      return new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error("timeout waiting for a frame")), ms);
        waiters.push({ pred, res: (f) => (clearTimeout(t), res(f)) });
      });
    },
    next(pred, ms = 15_000) {
      const from = got.length;
      return new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error("timeout waiting for the next frame")), ms);
        waiters.push({ pred: (f) => got.indexOf(f) >= from && pred(f), res: (f) => (clearTimeout(t), res(f)) });
      });
    },
    async close() {
      sock?.terminate();
      eng.server.closeAllConnections();
      await new Promise((r) => eng.server.close(r));
    },
  };
  const server = createServer((req, res) => {
    const json = (c: number, b: unknown) => (res.writeHead(c, { "content-type": "application/json" }), res.end(JSON.stringify(b)));
    if (req.headers.origin !== o.extOrigin) return json(403, { error: "not_allowed" });
    if (req.url === "/api/extension/pair") {
      eng.paired++;
      return json(200, { deviceToken: "d".repeat(40) });
    }
    if (req.url === "/api/extension/allowlist") return json(200, { hosts: o.hosts });
    if (req.url?.startsWith("/api/extension/runs/") && req.url.endsWith("/token")) return json(200, { jwt: "aaa.bbb.ccc" });
    if (req.url === "/api/extension/logout") return json(200, {});
    const route = /^\/api\/extension\/runs\/[^/]+\/(files\/([^/]+)|evidence\/(download|missing))$/.exec(req.url ?? "");
    if (route?.[2] && req.method === "GET") {
      const f = o.files?.[decodeURIComponent(route[2])];
      if (!f) return json(404, {});
      res.writeHead(200, { "content-type": f.mime, "content-length": f.body.length });
      return void res.end(f.body);
    }
    if (route?.[3] && req.method === "POST") {
      const parts: Buffer[] = [];
      req.on("data", (c: Buffer) => void parts.push(c));
      req.on("end", () => {
        const body = Buffer.concat(parts);
        if (route[3] === "download") eng.uploads.push({ headers: req.headers, body });
        else eng.missing.push(JSON.parse(body.toString() || "{}") as Record<string, unknown>);
        json(200, { ok: true });
      });
      return;
    }
    json(404, {});
  });
  eng.server = server;
  server.on("upgrade", (req, socket, head) => {
    if (req.headers.origin !== o.extOrigin) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      sock = ws;
      ws.on("message", (d) => {
        const f = JSON.parse(String(d)) as Record<string, unknown>;
        got.push(f);
        for (const w of [...waiters]) {
          if (!w.pred(f)) continue;
          waiters.splice(waiters.indexOf(w), 1);
          w.res(f);
        }
      });
      o.onOpen?.(eng);
    });
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  return eng;
}
