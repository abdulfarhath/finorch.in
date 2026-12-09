// D-srv: a small Chrome DevTools Protocol client over one WebSocket (flat sessions). No third-party browser driver.
import { connect as netConnect } from "node:net";
import WebSocket from "ws";

const MAX_MESSAGE = 256 * 1024 * 1024;

export type CdpEvent = { method: string; params: Record<string, unknown>; sessionId?: string };
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

/** What the rest of the host needs from a CDP connection (a fake in the tests). */
export interface CdpLike {
  send(method: string, params?: object, sessionId?: string): Promise<unknown>;
  on(handler: (e: CdpEvent) => void): () => void;
  close(): void;
}

/** One message-per-frame connection to Chrome: a WebSocket, or the NUL-framed pipe the launcher relays. */
export interface CdpTransport {
  send(text: string): void;
  isOpen(): boolean;
  close(): void;
}

export class Cdp implements CdpLike {
  private id = 0;
  private readonly pending = new Map<number, Pending>();
  private readonly handlers = new Set<(e: CdpEvent) => void>();
  private constructor(private readonly t: CdpTransport) {}

  /** The transport calls this for every message and `closed` once. */
  private onText(data: string): void {
    let m: { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: Record<string, unknown>; sessionId?: string };
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    if (m.id !== undefined) {
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (p) {
        if (m.error) p.reject(new Error(m.error.message));
        else p.resolve(m.result);
      }
    } else if (m.method) for (const h of this.handlers) h({ method: m.method, params: m.params ?? {}, ...(m.sessionId ? { sessionId: m.sessionId } : {}) });
  }

  private closed(): void {
    for (const p of this.pending.values()) p.reject(new Error("cdp closed"));
    this.pending.clear();
  }

  static connect(url: string): Promise<Cdp> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { perMessageDeflate: false, maxPayload: MAX_MESSAGE });
      ws.once("open", () => {
        const c: Cdp = new Cdp({ send: (x) => ws.send(x), isOpen: () => ws.readyState === WebSocket.OPEN, close: () => ws.close() });
        ws.on("message", (d) => c.onText(String(d)));
        ws.on("close", () => c.closed());
        resolve(c);
      });
      ws.once("error", reject);
    });
  }

  /**
   * Chrome's `--remote-debugging-pipe` through the launcher's Unix socket: JSON messages each ended by one NUL byte. No TCP port exists,
   * so another user's Chrome has nothing to connect to (a loopback DevTools port is open to every uid in the container).
   */
  static connectPipe(path: string): Promise<Cdp> {
    return new Promise((resolve, reject) => {
      const sock = netConnect(path);
      sock.once("error", reject);
      sock.once("connect", () => {
        sock.removeListener("error", reject);
        sock.on("error", () => sock.destroy());
        const c: Cdp = new Cdp({ send: (x) => void sock.write(`${x}\0`), isOpen: () => sock.writable && !sock.destroyed, close: () => sock.destroy() });
        let buf = "";
        sock.setEncoding("utf8");
        sock.on("data", (d: string) => {
          buf += d;
          let i: number;
          while ((i = buf.indexOf("\0")) >= 0) {
            const m = buf.slice(0, i);
            buf = buf.slice(i + 1);
            if (m) c.onText(m);
          }
          if (buf.length > MAX_MESSAGE) sock.destroy(); // a message that never ends
        });
        sock.on("close", () => c.closed());
        resolve(c);
      });
    });
  }

  send(method: string, params: object = {}, sessionId?: string): Promise<unknown> {
    if (!this.t.isOpen()) return Promise.reject(new Error("cdp closed"));
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.t.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(handler: (e: CdpEvent) => void): () => void {
    this.handlers.add(handler);
    return () => void this.handlers.delete(handler);
  }

  close(): void {
    this.t.close();
  }
}
