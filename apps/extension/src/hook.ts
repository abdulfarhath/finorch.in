// MAIN-world script. Injected by the service worker beside content.js, into the same frames (background.ts inject).
// It only tells the content script that the page changed its route or has a request in flight; see page/history-hook.ts, page/net-hook.ts.
import { hookHistory, navMessage } from "./page/history-hook.ts";
import { hookNetwork, netMessage } from "./page/net-hook.ts";

// The message goes to this window only (window.postMessage posts to itself); "*" because a srcdoc frame's origin is "null".
hookHistory(history, () => window.postMessage(navMessage(), "*"));
hookNetwork(window as unknown as Parameters<typeof hookNetwork>[0], (start, id) => window.postMessage(netMessage(start, id), "*"));

export {};
