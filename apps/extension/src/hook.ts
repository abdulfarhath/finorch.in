// MAIN-world script. Injected by the service worker beside content.js, into the same frames (background.ts inject).
// It only tells the content script that the page changed its route; see page/history-hook.ts.
import { hookHistory, navMessage } from "./page/history-hook.ts";

// The message goes to this window only (window.postMessage posts to itself); "*" because a srcdoc frame's origin is "null".
hookHistory(history, () => window.postMessage(navMessage(), "*"));

export {};
