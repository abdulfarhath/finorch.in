/**
 * What the start page looked like (its page_sig) right after the last reload, per user and host. A tab that shows the SAME page
 * now is in the clean start state, so no reload is needed; a tab that shows anything else (a chat left open, a half-filled
 * form) is reloaded, so the saved steps still start from the start page (CORE2-3 RC-4, bench recipes:teach-with-chat-already-open).
 * shortcut: in memory (a server restart reloads once more) and capped — upgrade: keep it in the site memory table
 */
const startSigs = new Map<string, string>();
const START_SIGS_MAX = 500;
export const startSigKey = (userId: string, host: string): string => `${userId}|${host}`;
export function noteStartSig(userId: string, host: string, sig: string): void {
  const k = startSigKey(userId, host);
  startSigs.delete(k);
  startSigs.set(k, sig);
  if (startSigs.size > START_SIGS_MAX) startSigs.delete(startSigs.keys().next().value!);
}
export const knownStartSig = (userId: string, host: string): string | undefined => startSigs.get(startSigKey(userId, host));
/** Tests only. */
export const forgetStartSigs = (): void => startSigs.clear();

/**
 * Lean tab: does a learning run need to reload its start page? Not when the run tab is already on it and loaded. A reload of
 * a chat web app cost ~34 s; a tab on another page of the site, a page that is not the one the last reload showed, a page that shows almost
 * nothing yet (still loading) or an error status is reloaded, as before (CORE2-3 RC-4: every learning run starts from its start page).
 */
export function startPath(u: string): string {
  try { return new URL(u).pathname || "/"; } catch { return ""; }
}

export function tabIsOnStartPage(o: { startUrl: string | undefined; startHost: string | null; tabHost: string | undefined; urlPath: string; controls: number; minControls: number; status?: number | undefined; sig: string; cleanSig: string | undefined }): boolean {
  return !!o.startUrl && !!o.tabHost && o.startHost === o.tabHost && startPath(o.startUrl) === o.urlPath
    && o.cleanSig !== undefined && o.sig === o.cleanSig
    && o.controls >= o.minControls && (o.status === undefined || o.status < 400);
}
