// Service worker. All run state lives on the server (docs/11 §2); the worker may sleep at any time.
// Entry point for B5.2 (pairing + WebSocket client, reconnect on wake).
import { fetchAllowlist, isAllowedUrl, originPattern } from "./allowlist.ts";
import { APP_ORIGIN } from "./config.ts";

// In memory for this worker lifetime only; refetched on wake.
let allowlist: Promise<string[]> | null = null;

function loadAllowlist(): Promise<string[]> {
  allowlist ??= fetchAllowlist().then(async (hosts) => {
    if (hosts === null) {
      allowlist = null; // failure: allow nothing now, try again on the next event
      return [];
    }
    await dropUnlistedGrants(hosts);
    await injectOpenTabs(hosts);
    return hosts;
  });
  return allowlist;
}

// Host permissions = allowlisted portal hosts only: drop grants the server no longer lists.
async function dropUnlistedGrants(hosts: string[]): Promise<void> {
  const keep = new Set([`${APP_ORIGIN}/*`, ...hosts.map(originPattern)]);
  const { origins = [] } = await chrome.permissions.getAll();
  const drop = origins.filter((o) => !keep.has(o));
  if (drop.length > 0) await chrome.permissions.remove({ origins: drop }).catch(() => false);
}

async function inject(tabId: number): Promise<void> {
  // Top frame only; content.ts guards against a second run in the same page.
  await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] }).catch(() => undefined);
}

// Tab URLs are visible only where a host permission is granted, so this finds granted, allowlisted tabs.
async function injectOpenTabs(hosts: string[]): Promise<void> {
  if (hosts.length === 0) return;
  const tabs = await chrome.tabs.query({ url: hosts.map(originPattern) });
  await Promise.all(tabs.map((t) => (t.id !== undefined && isAllowedUrl(t.url, hosts) ? inject(t.id) : undefined)));
}

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);
void loadAllowlist();

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== "complete") return;
  void loadAllowlist().then((hosts) => (isAllowedUrl(tab.url, hosts) ? inject(tabId) : undefined));
});

// The user granted a host from the side panel: inject into its open tabs.
chrome.permissions.onAdded.addListener(() => {
  void loadAllowlist().then(injectOpenTabs);
});
