// Content script. Injected by the service worker only on allowlisted, user-granted hosts (docs/11 §2).
// Reads the DOM; acts only on server `do` messages. Never logs or stores field values.
import { onExecuteMessage } from "./page/execute.ts";
import { onMaskMessage } from "./page/mask.ts";
import { onRecorderMessage } from "./page/recorder.ts";
import { onSnapshotMessage } from "./page/snapshot.ts";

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
  chrome.runtime.onMessage.addListener(onMaskMessage); // B5.6 evidence mask
  chrome.runtime.onMessage.addListener(onRecorderMessage); // B5.8 Teach recorder
}

export {};
