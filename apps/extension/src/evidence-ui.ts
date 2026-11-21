// B5.6 evidence capture state, shared by the service worker (writes) and the side panel (reads).
// Two chrome.storage.session keys: tab ids, site origins, states and counts only, never page content or a field value.
import { z } from "zod";

export const EVIDENCE_KEY = "evidence";
const GRANT_KEY = "captureGrant";

/**
 * `on` = the run tab can be captured; `no_grant` = the user has not invoked the extension on the run tab since it
 * came to its current site; `no_tab` = no allowed portal tab. `missed` = moments of this run with no screenshot.
 */
export const zEvidenceView = z.strictObject({
  runId: z.string(),
  state: z.enum(["on", "no_grant", "no_tab"]),
  missed: z.int().min(0),
});
export type EvidenceView = z.infer<typeof zEvidenceView>;

/** Tabs the user invoked the extension on (toolbar icon or its shortcut) and the origin each was on: Chrome's `activeTab` grants. */
const zGrants = z.record(z.string(), z.string().max(300));

export function originOf(url: string | undefined): string | undefined {
  return url && URL.canParse(url) ? new URL(url).origin : undefined;
}

export async function getEvidence(): Promise<EvidenceView | undefined> {
  const parsed = zEvidenceView.safeParse((await chrome.storage.session.get(EVIDENCE_KEY))[EVIDENCE_KEY]);
  return parsed.success ? parsed.data : undefined;
}

async function getGrants(): Promise<Record<string, string>> {
  const parsed = zGrants.safeParse((await chrome.storage.session.get(GRANT_KEY))[GRANT_KEY]);
  return parsed.success ? parsed.data : {};
}

/** True when the extension was invoked on this tab and the tab is still on that origin. */
export async function hasGrant(tab: { id?: number; url?: string }): Promise<boolean> {
  const origin = (await getGrants())[String(tab.id)];
  return origin !== undefined && origin === originOf(tab.url);
}

// Worker writes are read-modify-write: one at a time.
let write: Promise<void> = Promise.resolve();

/** Worker: the user invoked the extension on this tab (`origin` set), or its grant is gone (`origin` undefined). */
export function setGrant(tabId: number, origin: string | undefined): Promise<void> {
  write = write
    .then(async () => {
      const grants = await getGrants();
      if (grants[String(tabId)] === origin) return;
      if (origin === undefined) delete grants[String(tabId)];
      else grants[String(tabId)] = origin;
      await chrome.storage.session.set({ [GRANT_KEY]: grants });
    })
    .catch(() => undefined);
  return write;
}

/** Worker: drop the grant when the tab is no longer on the origin it was given on. True when one was dropped. */
export async function dropStaleGrant(tab: { id?: number; url?: string }): Promise<boolean> {
  if (tab.id === undefined || (await getGrants())[String(tab.id)] === undefined || (await hasGrant(tab))) return false;
  await setGrant(tab.id, undefined);
  return true;
}

function update(runId: string, change: (v: EvidenceView) => EvidenceView): Promise<void> {
  write = write
    .then(async () => {
      if ((await chrome.storage.session.get("runId")).runId !== runId) return; // the run ended or switched
      const cur = await getEvidence();
      const next = change(cur?.runId === runId ? cur : { runId, state: "no_tab", missed: 0 });
      if (JSON.stringify(next) !== JSON.stringify(cur)) await chrome.storage.session.set({ [EVIDENCE_KEY]: next });
    })
    .catch(() => undefined);
  return write;
}

export function setEvidenceState(runId: string, state: EvidenceView["state"]): Promise<void> {
  return update(runId, (v) => ({ ...v, state }));
}

/** Worker: one evidence moment of this run has no screenshot. */
export function addMissed(runId: string): Promise<void> {
  return update(runId, (v) => ({ ...v, missed: v.missed + 1 }));
}
