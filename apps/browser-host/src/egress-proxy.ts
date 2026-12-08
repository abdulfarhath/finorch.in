// D-srv: the egress proxy Chrome is told to use (--proxy-server). It resolves the name ITSELF, refuses a private /
// loopback / link-local / metadata address, and connects to the address it checked (a pinned IP), so a DNS answer that
// changes between a check and the connection (rebinding) gives nothing. HTTPS and WebSocket (ws:// and wss://) reach it
// as CONNECT; plain http as a normal proxy request. ssrf.ts is the first layer (by URL), this is the last (by connected IP).
import { type Server, createServer, request } from "node:http";
import { type Socket, connect } from "node:net";
import { type Resolve, dnsResolve, isBlockedIp } from "./ssrf.ts";

export interface EgressProxy {
  url: string;
  close(): Promise<void>;
}

export async function startEgressProxy(o: { allowPrivate?: boolean; resolve?: Resolve } = {}): Promise<EgressProxy> {
  const resolve = o.resolve ?? dnsResolve;
  /** The one address to connect to, or null when the target must be refused. */
  const pick = async (host: string): Promise<string | null> => {
    const h = host.replace(/^\[|\]$/g, "");
    const addrs = /^[\d.]+$|:/.test(h) ? [h] : await resolve(h).catch(() => []);
    if (addrs.length === 0) return null;
    if (!o.allowPrivate && addrs.some(isBlockedIp)) return null; // any private answer refuses the name
    return addrs[0]!;
  };
  const server: Server = createServer((req, res) => {
    void (async () => {
      let u: URL;
      try {
        u = new URL(req.url ?? "");
      } catch {
        res.writeHead(400).end();
        return;
      }
      if (u.protocol !== "http:") return void res.writeHead(400).end();
      const ip = await pick(u.hostname);
      if (!ip) return void res.writeHead(403).end("blocked");
      const up = request({ host: ip, port: u.port || 80, path: u.pathname + u.search, method: req.method, headers: { ...req.headers, host: u.host } }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      up.on("error", () => res.headersSent || res.writeHead(502).end());
      req.pipe(up);
    })();
  });
  server.on("connect", (req, client: Socket, head) => {
    void (async () => {
      const m = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(req.url ?? "");
      const ip = m ? await pick(m[1]!) : null;
      if (!m || !ip) {
        client.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return;
      }
      const up = connect(Number(m[2]), ip, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) up.write(head);
        up.pipe(client);
        client.pipe(up);
      });
      const drop = () => (up.destroy(), client.destroy());
      up.on("error", drop);
      client.on("error", drop);
    })();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))),
  };
}
