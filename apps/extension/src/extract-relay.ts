// Feature #7 (D-ext1): relays a server `extract` frame to the run tab's content script (page/extract.ts) and answers with
// `extract_reply`. Dependencies are injected so the logic is testable without chrome.*.
// The reply may hold cell values (op `read`): they go to the server's code only and are never logged here (R2).
import { type OutFrame, type ServerFrame, zPageStructure, zReadResult } from "@orchesh/shared";
import { z } from "zod";

type ExtractFrame = Extract<ServerFrame, { t: "extract" }>;

/** A page that never answers (it navigated, or is frozen) must not hold the run's queue for ever. */
export const EXTRACT_TIMEOUT_MS = { scan: 30_000, read: 60_000, next: 45_000 } as const;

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
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error("timeout")), ms);
    p.then((v) => { clearTimeout(t); res(v); }, (e: unknown) => { clearTimeout(t); rej(e instanceof Error ? e : new Error("failed")); });
  });

export async function relayExtract(f: ExtractFrame, d: ExtractDeps): Promise<void> {
  const fail = (error: string) => d.send({ t: "extract_reply", req_id: f.req_id, ok: false, error });
  try {
    if (f.op !== "scan" && !f.map) return fail("bad_request");
    if (f.op === "next" && (await d.gateOpen())) return fail("gate");
    const tabId = await d.findTab();
    if (tabId === undefined) return fail("no_page");
    const msg = f.op === "scan" ? { type: "extract_scan" } : { type: f.op === "read" ? "extract_read" : "extract_next", map: f.map };
    const parsed = zPageReply.safeParse(await withTimeout(d.ask(tabId, msg), EXTRACT_TIMEOUT_MS[f.op]));
    if (!parsed.success) return fail("bad_reply");
    const r = parsed.data;
    if (!r.ok) return fail(/^[a-z_]{1,40}$/.test(r.error) ? r.error : "read_failed");
    if ("structure" in r && f.op === "scan") return d.send({ t: "extract_reply", req_id: f.req_id, ok: true, structure: r.structure });
    if ("result" in r && f.op === "read") return d.send({ t: "extract_reply", req_id: f.req_id, ok: true, result: r.result });
    if ("clicked" in r && f.op === "next") return d.send({ t: "extract_reply", req_id: f.req_id, ok: true, clicked: r.clicked });
    fail("bad_reply");
  } catch {
    fail("no_page"); // no error text: it could quote page content
  }
}
