// B5.8 Teach state, written by the service worker (the side panel no longer shows it: "i will show you" is gone, F-21).
// One chrome.storage.session key: recording state and event count only, never an event, a label or a value.
import { z } from "zod";

export const TEACH_KEY = "teach";

/** `recording`: the user is demonstrating on the portal tab; `stopping`: the trace is being uploaded. */
export const zTeachView = z.strictObject({
  state: z.enum(["recording", "stopping"]),
  /** Events the worker holds so far (the page sends them in small batches). */
  events: z.int().min(0),
});
export type TeachView = z.infer<typeof zTeachView>;

