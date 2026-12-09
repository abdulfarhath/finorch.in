// Content script. Injected by the service worker only on allowlisted, user-granted hosts (docs/11 §2).
// Reads the DOM; acts only on server `do` messages. Never logs or stores field values.
import { onExtractMessage } from "./page/extract.ts";
import { onExecuteMessage } from "./page/execute.ts";
import { isNavMessage } from "./page/history-hook.ts";
import { onMaskMessage } from "./page/mask.ts";
import { noteRoute, onRecorderMessage } from "./page/recorder.ts";
import { net, noteChange, whenQuiet } from "./page/settle.ts";
import { readNetMessage } from "./page/net-hook.ts";
import { onSnapshotMessage } from "./page/snapshot.ts";
import { watchUserInput } from "./page/user-input.ts";

declare global {
  interface Window {
    __orchesh?: true;
  }
}

if (!window.__orchesh) {
  window.__orchesh = true;
  // B5.3 snapshotter; B5.4 executor acts on its `refs` of the current `epoch`.
  chrome.runtime.onMessage.addListener(onSnapshotMessage);
  chrome.runtime.onMessage.addListener(onExecuteMessage);
  chrome.runtime.onMessage.addListener(onExtractMessage); // feature #7: data extraction (scan / read / next)
  chrome.runtime.onMessage.addListener(onMaskMessage); // B5.6 evidence mask
  chrome.runtime.onMessage.addListener(onRecorderMessage); // B5.8 Teach recorder
  watchUserInput(); // D-rev11: the user's own input arms auto-continue at a LOGIN / OTP / CAPTCHA gate
  // Route change of a single-page app: the next snapshot waits for the new page, and a recording notes the move
  // once the page is quiet. The message is from hook.js (MAIN world) and carries no data; the page can fake it,
  // which costs one more look and nothing else.
  const onRoute = () => {
    noteChange();
    void whenQuiet().then(noteRoute);
  };
  addEventListener("message", (e) => {
    if (e.source !== window) return;
    if (isNavMessage(e.data)) return onRoute();
    // C3: the MAIN-world hook says a request started / ended (a number only). The page can fake it: one more wait up to the cap.
    const n = readNetMessage(e.data);
    if (n) { if (n.start) net.start(n.id); else net.end(n.id); }
  });
  addEventListener("popstate", onRoute);
  addEventListener("hashchange", onRoute);
}

export {};
