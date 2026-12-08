// D-srv: a small Chrome DevTools Protocol client over one WebSocket (flat sessions). No third-party browser driver.
import WebSocket from "ws";

export type CdpEvent = { method: string; params: Record<string, unknown>; sessionId?: string };
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

/** What the rest of the host needs from a CDP connection (a fake in the tests). */
export interface CdpLike {
  send(method: string, params?: object, sessionId?: string): Promise<unknown>;
  on(handler: (e: CdpEvent) => void): () => void;
  close(): void;
}

export class Cdp implements CdpLike {
  private id = 0;
  private readonly pending = new Map<number, Pending>();
  private readonly handlers = new Set<(e: CdpEvent) => void>();
  private constructor(private readonly ws: WebSocket) {
    ws.on("message", (data) => {
      let m: { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: Record<string, unknown>; sessionId?: string };
      try {
        m = JSON.parse(String(data));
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
    });
    ws.on("close", () => {
      for (const p of this.pending.values()) p.reject(new Error("cdp closed"));
      this.pending.clear();
    });
  }

  static connect(url: string): Promise<Cdp> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
      ws.once("open", () => resolve(new Cdp(ws)));
      ws.once("error", reject);
    });
  }

  send(method: string, params: object = {}, sessionId?: string): Promise<unknown> {
    if (this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error("cdp closed"));
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(handler: (e: CdpEvent) => void): () => void {
    this.handlers.add(handler);
    return () => void this.handlers.delete(handler);
  }

  close(): void {
    this.ws.close();
  }
}
