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
import { zPageStructure, zReadResult, type ClientFrame, type ExtractionMap, type ExtractPort, type ReadResult } from "@orchesh/shared";
import { sendToRun } from "./gateway";

export type ExtractReply = Extract<ClientFrame, { t: "extract_reply" }>;
type Wait = { resolve: (f: ExtractReply | undefined) => void; timer: ReturnType<typeof setTimeout>; run: string };

const g = globalThis as unknown as { orcheshExtractWaits?: Map<string, Wait> };
const waits = (g.orcheshExtractWaits ??= new Map());

/** Longest waits: scan and read answer from the page at once; next also waits for the page to settle. */
export const EXTRACT_TIMEOUT_MS = { scan: 30_000, read: 30_000, next: 45_000 } as const;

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

/** The run's socket closed (or the run ended): every waiting call ends now. */
export function dropExtractWaits(runId: string): void {
  for (const [k, w] of waits) {
    if (w.run !== runId) continue;
    waits.delete(k);
    clearTimeout(w.timer);
    w.resolve(undefined);
  }
}

export function gatewayExtractPort(runId: string, o: { timeoutMs?: Partial<Record<"scan" | "read" | "next", number>>; alive?: () => Promise<boolean>; send?: typeof sendToRun } = {}): ExtractPort {
  const ask = (op: "scan" | "read" | "next", map?: ExtractionMap): Promise<ExtractReply | undefined> =>
    new Promise((resolve) => {
      const req_id = randomUUID();
      const key = `${runId}|${req_id}`;
      const timer = setTimeout(() => { waits.delete(key); resolve(undefined); }, o.timeoutMs?.[op] ?? EXTRACT_TIMEOUT_MS[op]);
      waits.set(key, { resolve, timer, run: runId });
      if (!(o.send ?? sendToRun)(runId, { t: "extract", req_id, op, ...(map ? { map } : {}) })) {
        waits.delete(key);
        clearTimeout(timer);
        resolve(undefined);
      }
    });
  return {
    async scan() {
      const r = await ask("scan");
      if (!r?.ok) return undefined;
      const s = zPageStructure.safeParse(r.structure);
      return s.success ? s.data : undefined;
    },
    async read(map) {
      const r = await ask("read", map);
      if (!r) return FAILED;
      const p = zReadResult.safeParse(r.result);
      return p.success ? p.data : FAILED;
    },
    async next(map) {
      if (o.alive && !(await o.alive())) return false;
      const r = await ask("next", map);
      return r?.ok === true && r.clicked === true;
    },
  };
}
