// copied from sbc-firm-os/src/lib/integration/http.ts (owner's own code, 2026-12-07)
/**
 * D-162: the safe parts of firm-os http.ts for Microsoft Graph downloads. Adapted to FINORCH:
 * - Graph calls with the token go through `ctx.authFetch` (run-tool.ts: token only to graph.microsoft.com, no
 *   redirects). A file's bytes come from the pre-signed link Graph gives (`@microsoft.graph.downloadUrl`), fetched
 *   with `ctx.fetchNoToken`: that is firm-os `downloadBytes`' second hop (https, no user:password, an allowed host,
 *   no further redirect, no headers at all, so the token never leaves Graph).
 * - `readCappedBytes` stops reading past the size cap (a file larger than its Content-Length says is cut off too).
 * - firm-os `IntegrationError` is `UpstreamError` here; its message is a fixed word, never a URL or a reply body.
 */
import type { ToolCtx } from "@orchesh/shared";

export type UpstreamCode = "too_large" | "redirect" | "timeout" | "unreachable" | "expired" | "denied" | "not_found" | "rate" | "upstream";

export class UpstreamError extends Error {
  constructor(readonly code: UpstreamCode) {
    super(`upstream ${code}`);
    this.name = "UpstreamError";
  }
}

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

export async function readCappedBytes(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await drop(response);
    throw new UpstreamError("too_large");
  }
  if (response.body === null) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new UpstreamError("too_large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** Maps a status to a plain error; null means the status is a success. */
export function errorForStatus(status: number): UpstreamError | null {
  if (status >= 200 && status < 300) return null;
  if (status === 401) return new UpstreamError("expired");
  if (status === 403) return new UpstreamError("denied");
  if (status === 404) return new UpstreamError("not_found");
  if (status === 429) return new UpstreamError("rate");
  return new UpstreamError("upstream");
}

const drop = (response: Response): Promise<void> => response.body?.cancel().catch(() => undefined) ?? Promise.resolve();

/**
 * A file at a pre-signed link an app handed off to (firm-os `downloadBytes`, second hop). The link must be https,
 * hold no sign-in details and pass `allowed`; the call carries no headers, and a further redirect stops it.
 */
export async function fetchHandOff(
  ctx: Pick<ToolCtx, "fetchNoToken">,
  link: string,
  allowed: (target: URL) => boolean,
  o: { maxBytes: number; timeoutMs: number },
): Promise<Buffer> {
  if (!ctx.fetchNoToken || !URL.canParse(link)) throw new UpstreamError("redirect");
  const target = new URL(link);
  if (target.protocol !== "https:" || target.username !== "" || target.password !== "" || !allowed(target)) throw new UpstreamError("redirect");
  let r: Response;
  try {
    r = await ctx.fetchNoToken(target.toString(), { method: "GET", signal: AbortSignal.timeout(o.timeoutMs) });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    throw new UpstreamError(name === "TimeoutError" || name === "AbortError" ? "timeout" : "unreachable");
  }
  if (REDIRECT_STATUSES.has(r.status)) {
    await drop(r);
    throw new UpstreamError("redirect");
  }
  const failure = errorForStatus(r.status);
  if (failure) {
    await drop(r);
    throw failure;
  }
  return readCappedBytes(r, o.maxBytes);
}
