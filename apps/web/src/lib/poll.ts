/**
 * Polls `fn` every `ms` while someone has used this page in the last 25 minutes. Browser only.
 * A `router.refresh()` poll goes through the proxy and slides the web session, so an unattended live page would
 * never reach the 30 minute idle sign-out (docs/11 T6). After the window the page stops asking and signs out like
 * any other; the next key or click starts the polling again.
 */
// shortcut: the 25 minute window is fixed here, not read from SESSION_IDLE_MINUTES — upgrade: pass the server's idle minutes to the page
const USED_MS = 25 * 60_000;

export function pollWhileUsed(fn: () => void, ms: number): () => void {
  let used = Date.now();
  const touch = () => { used = Date.now(); };
  window.addEventListener("pointerdown", touch);
  window.addEventListener("keydown", touch);
  const t = setInterval(() => { if (Date.now() - used < USED_MS) fn(); }, ms);
  return () => {
    clearInterval(t);
    window.removeEventListener("pointerdown", touch);
    window.removeEventListener("keydown", touch);
  };
}
