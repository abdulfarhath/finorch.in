// Content script. Injected by the service worker only on allowlisted, user-granted hosts (docs/11 §2).
// Reads the DOM; acts only on server `do` messages. Never logs or stores field values.
declare global {
  interface Window {
    __orchesh?: true;
  }
}

if (!window.__orchesh) {
  window.__orchesh = true;
  // Entry point for B5.3 (snapshotter) and B5.4 (executor).
}

export {};
