/**
 * Feature #12: the ONE way an adapter reads its manager's server. GET only, the injected fetch, `redirect: "error"`
 * (a credential never follows a redirect), one timer that covers the headers AND the body (a server that trickles
 * its answer is cut off), a byte cap on the body (a huge answer is refused before JSON.parse), and an overall
 * `deadline` across every call of one lookup. Errors are PmError code words only: never the URL, a header or a body.
 */
import { PmError, type PmCallOpts, type PmWhy } from "./types";

export const PM_BODY_MAX = 2 * 1024 * 1024;

export async function pmGetJson(url: string, headers: Record<string, string>, o: PmCallOpts, on404: PmWhy = "unreachable"): Promise<unknown> {
  const left = o.deadline !== undefined ? o.deadline - Date.now() : Infinity;
  const ms = Math.min(o.timeoutMs ?? 8000, left);
  if (!(ms > 0)) throw new PmError("unreachable");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    let res: Response;
    try {
      res = await o.fetch(url, { method: "GET", headers, redirect: "error", signal: ctl.signal });
    } catch {
      throw new PmError("unreachable");
    }
    if (!res.ok) {
      void res.body?.cancel().catch(() => undefined); // free the connection (never awaited: a cancel can wait on another reader)
      if (res.status === 401 || res.status === 403) throw new PmError("unauthorized");
      if (res.status === 404) throw new PmError(on404);
      throw new PmError(res.status >= 500 ? "unreachable" : "bad_answer");
    }
    const text = await readCapped(res);
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new PmError("bad_answer");
    }
  } finally {
    clearTimeout(timer);
  }
}

async function readCapped(res: Response): Promise<string> {
  const len = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(len) && len > PM_BODY_MAX) throw new PmError("bad_answer");
  if (!res.body) return "";
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > PM_BODY_MAX) {
        await reader.cancel().catch(() => undefined);
        throw new PmError("bad_answer");
      }
      parts.push(value);
    }
  } catch (e) {
    throw e instanceof PmError ? e : new PmError("unreachable"); // aborted by the timer mid-body
  }
  return Buffer.concat(parts).toString("utf8");
}
