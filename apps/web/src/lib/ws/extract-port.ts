/**
 * Feature #7 (D-ext1): the ExtractPort over the run's socket. The same code serves the user's extension and the server
 * browser (apps/browser-host runs the real background + content script and connects to this gateway).
 *
 * The server sends `extract` (scan | read | next) and waits for the `extract_reply` with the same req_id. The reply is
 * resolved at the TOP of the gateway's dispatch (never through the training queue or the replay `onFrame`): the loop
 * that asked is itself waiting for it, so routing it through that loop would deadlock.
 *
 * A reply holds cell values (R2): they go to the waiting caller and nowhere else (no log, no audit).
 */
import { randomUUID } from "node:crypto";
import { EXTRACT_TIMEOUTS, PortLost, zPageStructure, zReadResult, type ClientFrame, type ExtractionMap, type ExtractPort, type ReadResult } from "@orchesh/shared";
/** The gateway's `sendToRun` (registered by gateway.ts on load: this module never imports the gateway, so it loads light). */
type SendToRun = typeof import("./gateway").sendToRun; // a type only: erased at runtime
let sender: SendToRun | undefined;
export function setExtractSender(s: SendToRun | undefined): void { sender = s; }
const sendToRun: SendToRun = (runId, frame) => (sender ? sender(runId, frame) : false);

export type ExtractReply = Extract<ClientFrame, { t: "extract_reply" }>;
type Wait = { resolve: (f: ExtractReply | undefined) => void; timer: ReturnType<typeof setTimeout>; run: string };

const g = globalThis as unknown as { orcheshExtractWaits?: Map<string, Wait> };
const waits = (g.orcheshExtractWaits ??= new Map());

/** Longest waits: never shorter than the relay's worst case (packages/shared EXTRACT_TIMEOUTS), so the server does not give up first. */
export const EXTRACT_TIMEOUT_MS = EXTRACT_TIMEOUTS.server;

const FAILED: ReadResult = { ok: false, error: "read_failed", missing: [], rows: [], next: "absent", page_key: "0000000000000000" };

/** Called by the gateway for every `extract_reply`. True when a caller was waiting for it. */
export function extractReplied(runId: string, m: ExtractReply): boolean {
  const key = `${runId}|${m.req_id}`;
  const w = waits.get(key);
  if (!w) return false;
  waits.delete(key);
  clearTimeout(w.timer);
  w.resolve(m);
  return true;
}

/** The run's socket closed or was replaced (or the run ended): every waiting call ends now (as "lost"). */
export function dropExtractWaits(runId: string): void {
  for (const [k, w] of waits) {
    if (w.run !== runId) continue;
    waits.delete(k);
    clearTimeout(w.timer);
    w.resolve(undefined);
  }
}

/** Live run 4: `pick` is the server's question about the rows (code compares them here); the page reader never needs it, and an older extension's strict map schema would refuse it. */
export function forPage(map: ExtractionMap): ExtractionMap {
  if (!map.pick) return map;
  const { pick: _q, ...rest } = map;
  void _q;
  return rest;
}

export function gatewayExtractPort(runId: string, o: { timeoutMs?: Partial<Record<"scan" | "read" | "next", number>>; alive?: () => Promise<boolean>; send?: typeof sendToRun } = {}): ExtractPort {
  const ask = (op: "scan" | "read" | "next", map?: ExtractionMap): Promise<ExtractReply | undefined> =>
    new Promise((resolve) => {
      const req_id = randomUUID();
      const key = `${runId}|${req_id}`;
      const timer = setTimeout(() => { waits.delete(key); resolve(undefined); }, o.timeoutMs?.[op] ?? EXTRACT_TIMEOUT_MS[op]);
      waits.set(key, { resolve, timer, run: runId });
      if (!(o.send ?? sendToRun)(runId, { t: "extract", req_id, op, ...(map ? { map: forPage(map) } : {}) })) {
        waits.delete(key);
        clearTimeout(timer);
        resolve(undefined);
      }
    });
  // No reply, a timeout, a dropped or replaced socket: PortLost (the page was not reached; nothing is known about it).
  const lost = (r: ExtractReply | undefined): ExtractReply => {
    if (!r || (!r.ok && r.error === "timeout")) throw new PortLost();
    return r;
  };
  return {
    async scan() {
      const r = lost(await ask("scan"));
      if (!r.ok) return undefined; // the page said there is nothing to read ("no_page", "gate")
      const s = zPageStructure.safeParse(r.structure);
      return s.success ? s.data : undefined;
    },
    async read(map) {
      const r = lost(await ask("read", map));
      const p = zReadResult.safeParse(r.result);
      return p.success ? p.data : FAILED;
    },
    async next(map) {
      if (o.alive && !(await o.alive())) return false;
      const r = lost(await ask("next", map));
      return r.ok === true && r.clicked === true;
    },
  };
}
