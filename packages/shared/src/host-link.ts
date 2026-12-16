/**
 * D-cloudrun2: the live browser's dial-home link. In "one run" mode the browser host (apps/browser-host) has NO inbound
 * port: it connects OUT to the app at HOST_LINK_PATH over WSS with a 60 s single-use start ticket
 * (`Authorization: Bearer <ticket>`), and every control message and the viewer stream go over that one socket.
 * JSON text frames, one message each. Checked on both ends with these schemas (apps/extension/CONTRACT.md "Live browser link").
 * Nothing here carries a value the AI could see (R2): cookies of a "stay signed in" site go host <-> app only, sealed at rest.
 */
import { z } from "zod";

export const HOST_LINK_VERSION = 1;
export const HOST_LINK_PATH = "/api/browser/host";
/** One frame of the link at most (a viewer frame is a JPEG in base64: well under this). */
export const HOST_LINK_MAX_BYTES = 4 * 1024 * 1024;

const zId = z.int().min(0).max(2 ** 31);
const zVid = z.string().regex(/^[A-Za-z0-9-]{1,40}$/);
const zHost = z.string().regex(/^[a-z0-9.-]{1,253}$/);

/** One cookie of a "stay signed in" site (CDP Network.Cookie fields the browser needs to set it again). */
export const zLinkCookie = z.strictObject({
  name: z.string().min(1).max(256),
  value: z.string().max(4096),
  domain: z.string().min(1).max(253),
  path: z.string().max(1024).default("/"),
  expires: z.number().finite().optional(),
  httpOnly: z.boolean().optional(),
  secure: z.boolean().optional(),
  sameSite: z.enum(["Strict", "Lax", "None"]).optional(),
});
export type LinkCookie = z.infer<typeof zLinkCookie>;

/** App -> host. `id`: a request whose answer is a `reply` with the same id. */
export const zHostDown = z.discriminatedUnion("t", [
  /** Pair the worker (a code bound to this run, G6) and start the run: exactly what the app page tells the extension. */
  z.strictObject({ t: z.literal("start"), id: zId, start: z.record(z.string(), z.unknown()), pairCode: z.string().regex(/^[A-Z0-9]{8}$/).optional() }),
  /** [Take over] / [Give back] (the worker's own take_over / resume, in the extension's order). */
  z.strictObject({ t: z.literal("takeover"), id: zId, on: z.boolean() }),
  /** The run is over or must stop (idle, wall clock): the host sends its last meter and `bye`, then exits. */
  z.strictObject({ t: z.literal("end"), why: z.string().regex(/^[a-z_]{1,40}$/) }),
  /** A viewer opened / sent a message / left (the app's relay, after its own checks). */
  z.strictObject({ t: z.literal("view_open"), vid: zVid }),
  z.strictObject({ t: z.literal("view_in"), vid: zVid, m: z.unknown() }),
  z.strictObject({ t: z.literal("view_close"), vid: zVid }),
  /** Stay signed in (opted-in sites only): cookies to set before the run starts. */
  z.strictObject({ t: z.literal("state_in"), cookies: z.array(zLinkCookie).max(500) }),
  /** Stay signed in: the cookies of these sites now, to keep (answered by a `reply` with data.cookies). */
  z.strictObject({ t: z.literal("state_out"), id: zId, sites: z.array(zHost).max(50) }),
]);
export type HostDown = z.infer<typeof zHostDown>;

/** Host -> app. */
export const zHostUp = z.discriminatedUnion("t", [
  z.strictObject({ t: z.literal("hello"), v: z.literal(HOST_LINK_VERSION), run_id: z.uuid() }),
  z.strictObject({ t: z.literal("reply"), id: zId, ok: z.boolean(), error: z.string().max(200).optional(), data: z.unknown().optional() }),
  z.strictObject({ t: z.literal("view_out"), vid: zVid, m: z.record(z.string(), z.unknown()) }),
  /** Cumulative for this task: browser ms since Chrome started, stream bytes sent to viewers (G9). */
  z.strictObject({ t: z.literal("meter"), browser_ms: z.int().min(0), stream_bytes: z.int().min(0) }),
  z.strictObject({ t: z.literal("bye"), why: z.string().regex(/^[a-z_]{1,40}$/) }),
]);
export type HostUp = z.infer<typeof zHostUp>;

/** Parse one frame (text) with a schema; null when it is not JSON or not valid. */
export function parseLinkFrame<T>(schema: z.ZodType<T>, data: unknown): T | null {
  const s = typeof data === "string" ? data : data instanceof Uint8Array ? new TextDecoder().decode(data) : null;
  if (s === null) return null;
  if (s.length > HOST_LINK_MAX_BYTES) return null;
  try {
    const r = schema.safeParse(JSON.parse(s));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
