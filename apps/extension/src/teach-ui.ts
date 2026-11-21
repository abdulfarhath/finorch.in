// B5.8 Teach state for the side panel, shared by the service worker (writes) and the side panel (reads).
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

export async function getTeach(): Promise<TeachView | undefined> {
  const parsed = zTeachView.safeParse((await chrome.storage.session.get(TEACH_KEY))[TEACH_KEY]);
  return parsed.success ? parsed.data : undefined;
}
