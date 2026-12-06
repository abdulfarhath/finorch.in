// copied from sbc-firm-os/src/lib/integration/http.ts (owner's own code, 2026-12-07)
/**
 * D-161: read an app's answer with a size cap, so a connector never holds more than it may keep. Adapted from
 * firm-os `readCappedBytes`: the error is `TooLargeError` (FINORCH has no IntegrationError); the declared
 * content-length is checked first, then the stream is counted and cancelled once it passes the cap.
 */

export class TooLargeError extends Error {
  constructor() {
    super("too_large");
    this.name = "TooLargeError";
  }
}

/** The answer's bytes, or TooLargeError when it has more than `maxBytes` (declared or counted). */
export async function readCappedBytes(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new TooLargeError();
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
      throw new TooLargeError();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** The answer as text with the same cap. */
export const readCappedText = async (response: Response, maxBytes: number): Promise<string> =>
  (await readCappedBytes(response, maxBytes)).toString("utf8");
