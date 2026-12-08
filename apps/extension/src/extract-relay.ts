// Feature #7 (D-ext1): relays a server `extract` frame to the run tab's content script (page/extract.ts) and answers with
// `extract_reply`. Dependencies are injected so the logic is testable without chrome.*.
// The reply may hold cell values (op `read`): they go to the server's code only and are never logged here (R2).
import { EXTRACT_READ_RETRY, EXTRACT_TIMEOUTS, type OutFrame, type ServerFrame, zPageStructure, zReadResult } from "@orchesh/shared";
import { z } from "zod";

type ExtractFrame = Extract<ServerFrame, { t: "extract" }>;

/** A page that never answers (it navigated, or is frozen) must not hold the run's queue for ever. */
export const EXTRACT_TIMEOUT_MS = EXTRACT_TIMEOUTS.relay;

const zPageReply = z.union([
  z.object({ ok: z.literal(true), structure: zPageStructure }),
  z.object({ ok: z.literal(true), result: zReadResult }),
  z.object({ ok: z.literal(true), clicked: z.boolean() }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);

export interface ExtractDeps {
  /** The run tab (undefined = none, or away from the allowed sites). */
  findTab(): Promise<number | undefined>;
  /** True while a gate (captcha, OTP, payment, ...) is open: nothing is clicked then. */
  gateOpen(): Promise<boolean>;
  /** chrome.tabs.sendMessage to the top frame. */
  ask(tabId: number, msg: unknown): Promise<unknown>;
  send(frame: OutFrame): void;
  /** Test hooks: the clock and the wait between read retries. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Test hook: replaces the per-op page timeout. */
  timeoutMs?: number;
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error("timeout")), ms);
    p.then((v) => { clearTimeout(t); res(v); }, (e: unknown) => { clearTimeout(t); rej(e instanceof Error ? e : new Error("failed")); });
  });

/**
 * After a next click the tab may navigate: its content script is gone for a moment and the next `read` finds no
 * receiver. A read within this window of a successful next is retried a few times.
 */
export const NEXT_WINDOW_MS = 20_000;
export const READ_RETRIES = EXTRACT_READ_RETRY.tries;
export const READ_RETRY_MS = EXTRACT_READ_RETRY.pauseMs;
let lastNextAt = -Infinity;

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function relayExtract(f: ExtractFrame, d: ExtractDeps): Promise<void> {
  const reply = (extra: { ok: false; error: string } | { ok: true; structure: z.infer<typeof zPageStructure> } | { ok: true; result: z.infer<typeof zReadResult> } | { ok: true; clicked: boolean }): OutFrame =>
    ({ t: "extract_reply", req_id: f.req_id, ...extra }) as OutFrame;
  const fail = (error: string) => reply({ ok: false, error });
  let timedOut = false;
  // Round-4 L1: ONE deadline for the whole op (every retry included): a late failure is not retried with a fresh full
  // wait, so the relay always answers before the server's own wait ends (EXTRACT_TIMEOUTS.server > relay).
  const now = d.now ?? Date.now;
  const deadline = now() + (d.timeoutMs ?? EXTRACT_TIMEOUT_MS[f.op]);
  const attempt = async (): Promise<OutFrame> => {
    timedOut = false;
    try {
      if (f.op !== "scan" && !f.map) return fail("bad_request");
      if (f.op === "next" && (await d.gateOpen())) return fail("gate");
      const tabId = await d.findTab();
      if (tabId === undefined) return fail("no_page");
      const msg = f.op === "scan" ? { type: "extract_scan" } : { type: f.op === "read" ? "extract_read" : "extract_next", map: f.map };
      const parsed = zPageReply.safeParse(await withTimeout(d.ask(tabId, msg), Math.max(0, deadline - now())));
      if (!parsed.success) return fail("bad_reply");
      const r = parsed.data;
      if (!r.ok) return fail(/^[a-z_]{1,40}$/.test(r.error) ? r.error : "read_failed");
      if ("structure" in r && f.op === "scan") return reply({ ok: true, structure: r.structure });
      if ("result" in r && f.op === "read") return reply({ ok: true, result: r.result });
      if ("clicked" in r && f.op === "next") {
        if (r.clicked) lastNextAt = (d.now ?? Date.now)();
        return reply({ ok: true, clicked: r.clicked });
      }
      return fail("bad_reply");
    } catch (e) {
      // A page that did not answer in time is "timeout" (the server treats it as lost, not as a page without the table);
      // no other error text: it could quote page content.
      timedOut = e instanceof Error && e.message === "timeout";
      return fail(timedOut ? "timeout" : "no_page");
    }
  };
  let out = await attempt();
  if (f.op === "read" && (d.now ?? Date.now)() - lastNextAt < NEXT_WINDOW_MS) {
    const sleep = d.sleep ?? defaultSleep;
    // Only a fast failure is retried: after a "timeout" the page is frozen or gone, and another full wait would outlast the server's.
    for (let i = 1; i < READ_RETRIES && "ok" in out && out.ok === false && !timedOut; i++) {
      if (deadline - now() <= READ_RETRY_MS) break; // no time left for another try: answer now
      await sleep(READ_RETRY_MS);
      out = await attempt();
    }
  }
  d.send(out);
}
