// Service worker. All run state lives on the server (docs/11 §2); the worker may sleep at any time.
// Wakes (browser start, install, the 30 s tick alarm, side panel or app messages) re-check idle logout and
// reconnect the active run.
import { fetchAllowlist, isAllowedUrl, originPattern } from "./allowlist.ts";
import { APP_ORIGIN } from "./config.ts";
import { getSession, idleExpired, logout, pair, setSession } from "./device.ts";
import { type PanelMessage, type PanelReply, zAppMessage, zPanelMessage } from "./messages.ts";
import { ensureConnected, send, startRun, stop } from "./socket.ts";

const TICK = "tick";

// In memory for this worker lifetime only; refetched on wake.
let allowlist: Promise<string[]> | null = null;

function loadAllowlist(): Promise<string[]> {
  allowlist ??= fetchAllowlist().then(async (hosts) => {
    if (hosts === null) {
      allowlist = null; // failure or not paired: allow nothing now, try again on the next event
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

// The tick alarm wakes a sleeping worker while paired: idle check + reconnect. Cleared when unpaired.
async function ensureTick(): Promise<void> {
  if (!(await chrome.alarms.get(TICK))) await chrome.alarms.create(TICK, { periodInMinutes: 0.5 });
}

async function wake(): Promise<void> {
  const s = await getSession();
  if (!s.device) return chrome.alarms.clear(TICK).then(() => undefined);
  if (idleExpired(s)) return logout("idle");
  await ensureTick();
  await ensureConnected();
}

async function onPanel(msg: PanelMessage): Promise<PanelReply> {
  if (msg.t === "pair") {
    const error = await pair(msg.code, msg.label);
    if (error) return { ok: false, error };
    allowlist = null;
    void loadAllowlist();
    await wake();
    return { ok: true };
  }
  if (msg.t === "unpair") {
    await logout("unpair");
    return { ok: true };
  }
  const s = await getSession();
  if (idleExpired(s)) {
    await logout("idle"); // activity after the deadline does not revive the token
    return { ok: true };
  }
  if (s.device) await setSession({ lastActivity: Date.now() });
  if (msg.t === "continue") send({ t: "continue" });
  await wake();
  return { ok: true };
}

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);
void loadAllowlist();
void wake();

chrome.runtime.onStartup.addListener(() => void wake());
chrome.runtime.onInstalled.addListener(() => void wake());
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === TICK) void wake();
});

// Logout from any path (unpair, idle, 401, revoked close): close the socket, forget the allowlist, stop ticking.
chrome.storage.session.onChanged.addListener((changes) => {
  if (!changes.device || changes.device.newValue !== undefined) return;
  stop();
  allowlist = null;
  void chrome.alarms.clear(TICK);
});

// Side panel only: content scripts (sender.tab set) and other pages are ignored.
chrome.runtime.onMessage.addListener((raw: unknown, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.tab || !sender.url?.startsWith(chrome.runtime.getURL("sidepanel.html")))
    return false;
  const msg = zPanelMessage.safeParse(raw);
  if (!msg.success) return false;
  void onPanel(msg.data).then(reply);
  return true;
});

// The app page announces a run it started (externally_connectable, app origin only). Not user activity.
chrome.runtime.onMessageExternal.addListener((raw: unknown, sender, reply) => {
  if (sender.origin !== APP_ORIGIN) return false;
  const msg = zAppMessage.safeParse(raw);
  if (!msg.success) return false;
  void (async () => {
    const s = await getSession();
    if (!s.device || idleExpired(s)) {
      if (s.device) await logout("idle");
      return reply({ ok: false, error: "not_paired" });
    }
    await ensureTick();
    await startRun(msg.data.run_id);
    reply({ ok: true });
  })();
  return true;
});

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== "complete") return;
  void loadAllowlist().then((hosts) => (isAllowedUrl(tab.url, hosts) ? inject(tabId) : undefined));
});

// The user granted a host from the side panel: inject into its open tabs.
chrome.permissions.onAdded.addListener(() => {
  void loadAllowlist().then(injectOpenTabs);
});
