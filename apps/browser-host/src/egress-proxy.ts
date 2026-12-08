// D-srv: the egress proxy Chrome is told to use (--proxy-server). It resolves the name ITSELF, refuses a private /
// loopback / link-local / metadata address, and connects to the address it checked (a pinned IP), so a DNS answer that
// changes between a check and the connection (rebinding) gives nothing. HTTPS and WebSocket (ws:// and wss://) reach it
// as CONNECT; plain http as a normal proxy request. ssrf.ts is the first layer (by URL), this is the last (by connected IP).
// Only ports 80 and 443 (plus EGRESS_EXTRA_PORTS) are allowed: no mail, databases or admin ports. A handler never throws: a
// bad request from Chrome (a page can make it send odd ones) gets 400 / 403 / 502, and the host process keeps running.
import { type Server, createServer, request } from "node:http";
import type { Duplex } from "node:stream";
import { type Socket, connect } from "node:net";
import { type Resolve, dnsResolve, isBlockedIp } from "./ssrf.ts";

export interface EgressProxy {
  url: string;
  close(): Promise<void>;
}

export interface EgressOptions {
  allowPrivate?: boolean;
  resolve?: Resolve;
  /** Ports besides 80 and 443 (default: EGRESS_EXTRA_PORTS, a comma list, empty). */
  extraPorts?: number[];
  connectMs?: number;
  idleMs?: number;
  maxConns?: number;
  /** A request line + headers must arrive within this time (a half-open client is dropped). Default 10 s. */
  headerMs?: number;
  /** The most bytes of request line + headers (default 16 KiB; more gets 431 and the socket closes). */
  maxHeaderBytes?: number;
}

export const extraPortsFromEnv = (env: NodeJS.ProcessEnv = process.env): number[] =>
  (env.EGRESS_EXTRA_PORTS ?? "").split(",").map((x) => x.trim()).filter((x) => /^\d{1,5}$/.test(x)).map(Number).filter((n) => n >= 1 && n <= 65535);

export async function startEgressProxy(o: EgressOptions = {}): Promise<EgressProxy> {
  const resolve = o.resolve ?? dnsResolve;
  const ports = new Set([80, 443, ...(o.extraPorts ?? extraPortsFromEnv())]);
  const connectMs = o.connectMs ?? 10_000;
  const idleMs = o.idleMs ?? 120_000;
  const maxConns = o.maxConns ?? 256;
  const headerMs = o.headerMs ?? 10_000;
  /** Refuse and close for good: end() only half-closes, so an allowHalfOpen peer would keep the slot; destroy after the flush, and after a short timer if it never flushes. */
  const refuse = (c: Duplex, msg: string): void => {
    if (c.destroyed) return;
    const t = setTimeout(() => c.destroy(), 1_000);
    t.unref();
    c.once("close", () => clearTimeout(t));
    if (c.writable) c.end(msg, () => c.destroy());
    else c.destroy();
  };
  const portOk = (p: string | number): number | null => {
    const n = typeof p === "number" ? p : /^\d{1,5}$/.test(p) ? Number(p) : NaN;
    return Number.isInteger(n) && ports.has(n) ? n : null;
  };
  /** The one address to connect to, or null when the target must be refused. */
  const pick = async (host: string): Promise<string | null> => {
    const h = host.replace(/^\[|\]$/g, "");
    const addrs = /^[\d.]+$|:/.test(h) ? [h] : await Promise.race([resolve(h).catch(() => [] as string[]), new Promise<string[]>((r) => setTimeout(() => r([]), connectMs).unref())]); // a DNS lookup that hangs refuses the name
    if (addrs.length === 0) return null;
    if (!o.allowPrivate && addrs.some(isBlockedIp)) return null; // any private answer refuses the name
    return addrs[0]!;
  };
  const server: Server = createServer({ maxHeaderSize: o.maxHeaderBytes ?? 16_384, headersTimeout: headerMs, requestTimeout: headerMs * 3, connectionsCheckingInterval: Math.max(50, Math.min(headerMs / 2, 5_000)) }, (req, res) => {
    void (async () => {
      try {
        let u: URL;
        try {
          u = new URL(req.url ?? "");
        } catch {
          return void res.writeHead(400).end();
        }
        if (u.protocol !== "http:") return void res.writeHead(400).end();
        const port = portOk(u.port || 80);
        if (port === null) return void res.writeHead(403).end("port not allowed");
        const ip = await pick(u.hostname);
        if (!ip) return void res.writeHead(403).end("blocked");
        const up = request({ host: ip, port, path: u.pathname + u.search, method: req.method, headers: { ...req.headers, host: u.host }, timeout: connectMs }, (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        });
        up.on("timeout", () => up.destroy());
        up.on("error", () => void (res.headersSent ? res.destroy() : res.writeHead(502).end()));
        req.pipe(up);
      } catch {
        if (!res.headersSent) res.writeHead(502).end();
        else res.destroy();
      }
    })();
  });
  server.maxConnections = maxConns; // over the cap: the socket is closed at once
  server.on("connection", (c: Socket) => {
    c.on("error", () => undefined);
  });
  server.on("clientError", (e: NodeJS.ErrnoException, c) => refuse(c, e.code === "HPE_HEADER_OVERFLOW" ? "HTTP/1.1 431 Request Header Fields Too Large\r\nConnection: close\r\n\r\n" : "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n"));
  let dropLogged = false;
  server.on("drop", () => {
    if (dropLogged) return;
    dropLogged = true;
    console.warn(`egress proxy: connection cap (${maxConns}) reached, new connections are dropped`);
  });
  server.on("connect", (req, client: Socket, head) => {
    client.on("error", () => client.destroy());
    client.setTimeout(connectMs * 3, () => client.destroy()); // a CONNECT still unanswered after the DNS and connect limits is dropped (replaced by the idle timer once the tunnel is open)
    void (async () => {
      try {
        const m = /^(\[[^\]]+\]|[^:\s]+):(\d{1,6})$/.exec(req.url ?? "");
        if (!m) return void refuse(client, "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
        const port = portOk(m[2]!);
        if (port === null) return void refuse(client, "HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        const ip = await pick(m[1]!);
        if (!ip) return void refuse(client, "HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        if (client.destroyed) return; // the client left while DNS was pending: open no upstream socket
        let open = false;
        const up: Socket = connect({ port, host: ip });
        const fail = () => {
          up.destroy();
          if (!open) refuse(client, "HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
          else client.destroy();
        };
        up.setTimeout(connectMs);
        up.on("timeout", fail);
        up.on("error", fail);
        up.on("close", () => open && client.destroy()); // before the tunnel opens, fail() answers 502 and refuse() closes
        client.on("close", () => up.destroy());
        up.once("connect", () => {
          open = true;
          up.setTimeout(idleMs); // a tunnel nobody uses for 2 minutes is closed
          client.setTimeout(idleMs, () => fail());
          client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          if (head.length) up.write(head);
          up.pipe(client);
          client.pipe(up);
        });
      } catch {
        client.destroy();
      }
    })();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))),
  };
}
