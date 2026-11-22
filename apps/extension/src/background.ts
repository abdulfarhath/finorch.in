// Service worker. All run state lives on the server (docs/11 §2); the worker may sleep at any time.
// Wakes (browser start, install, the 30 s tick alarm, side panel or app messages) re-check idle logout and
// reconnect the active run.
import {
  type Act,
  type GateKind,
  type TraceEvent,
  zAct,
  zActOp,
  zEvidenceKind,
  zGateKind,
  zTrace,
  zTraceEvent,
} from "@orchesh/shared";
import { z } from "zod";
import { fetchAllowlist, isAllowedUrl, originPattern } from "./allowlist.ts";
import { APP_ORIGIN } from "./config.ts";
import { authFetch, getSession, idleExpired, logout, pair, setSession } from "./device.ts";
import { EVIDENCE_KEY, addMissed, dropStaleGrant, hasGrant, originOf, setEvidenceState, setGrant } from "./evidence-ui.ts";
import {
  type AppReply,
  type EvidenceMissing,
  type PanelMessage,
  type PanelReply,
  PREPARE_CHECK,
  type Sheet,
  type SheetState,
  type StartError,
  type TeachBinds,
  zAppMessage,
  zPanelMessage,
  zSheet,
  zTeachBinds,
} from "./messages.ts";
import { SHEET_STATE_KEY, fetchSheet } from "./prepare.ts";
import { ruleMatch } from "@orchesh/resolver";
import { type GateScan, type SnapEl, type Snapshot, mergeFrames } from "@orchesh/snapshot";
import { type GateView, clearGate, getGate, onGate, pauseGate } from "./gate-ui.ts";
import { TEACH_KEY, type TeachView } from "./teach-ui.ts";
import type { ExecFailure, ExecRequest } from "./page/execute.ts";
import type { MaskRequest } from "./page/mask.ts";
import { scanGates } from "./page/gates.ts";
import { type ServerFrame, ensureConnected, send, setFrameHandler, startRun, stop } from "./socket.ts";

/** True from a detected or server-sent gate until the user presses Continue (or Stop / logout). Mirrors the `gate` key in storage.session. */
let gateOpen = false;

const TICK = "tick";

// In memory for this worker lifetime only; refetched on wake, at every start and on permissions.onAdded.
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

const zFrameProbe = z.tuple([z.string().max(8192), z.string().max(300)]);

/**
 * Injects the content script into the frames of an allowlisted tab the extension works in, and returns their frame
 * ids (top frame first): the top frame and child frames of the top frame's origin (srcdoc / about:blank included).
 * Other frames stay invisible: no script, no snapshot (the top frame's snapshot skips every iframe). A frame on
 * another allowlisted host is left out too: the server decides the run mode from the recipe's domains (R11), so a
 * run must not read or type on a host outside them. content.ts guards against a second run in the same frame. The caller checked the tab URL.
 */
// shortcut: cross-origin child frames are not snapshotted, even on an allowlisted host — upgrade: send the run's recipe domains with the run and accept frames on those hosts
async function inject(tabId: number, onError?: (message: string) => void): Promise<number[]> {
  const fail = (e: unknown) => onError?.(e instanceof Error ? e.message : String(e));
  // A one-line probe in every frame the extension can reach (host permission = allowlisted, granted sites only).
  const probe = await chrome.scripting
    .executeScript({ target: { tabId, allFrames: true }, func: () => [location.href, location.origin] })
    .catch((e: unknown) => (fail(e), []));
  const seen = probe.map((r) => ({ frameId: r.frameId, at: zFrameProbe.safeParse(r.result).data }));
  const top = seen.find((f) => f.frameId === 0)?.at;
  if (!top) return [];
  const ok = seen
    .filter((f) => f.at && (f.frameId === 0 || (top[1] !== "null" && f.at[1] === top[1])))
    .map((f) => f.frameId)
    .sort((a, b) => a - b);
  await chrome.scripting.executeScript({ target: { tabId, frameIds: ok }, files: ["content.js"] }).catch(fail);
  return ok;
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
  if (s.runId) void loadRunSheet(s.runId);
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
  if (msg.t === "continue") {
    if (finalOpen) receipt = { sig: finalSig ?? "", step: finalStep }; // B5.6 moment 3: the next gate-free new page is the result page
    finalOpen = false;
    gateOpen = false;
    send({ t: "continue" });
    await clearGate();
  }
  // Pause / Stop have no frame in ext-messages.schema.json, so they go over HTTP (CONTRACT.md "Pause and stop").
  if (msg.t === "pause") {
    await pauseGate();
    if (s.runId) await authFetch(`/api/extension/runs/${encodeURIComponent(s.runId)}/pause`, "POST");
    return { ok: true };
  }
  if (msg.t === "stop") {
    if (teach && !s.runId) {
      // Stop during Teach (side panel "Teach" section): end the recording and upload the trace.
      return (await stopTeach()).ok ? { ok: true } : { ok: false, error: "network" };
    }
    if (s.runId) await authFetch(`/api/extension/runs/${encodeURIComponent(s.runId)}/stop`, "POST");
    gateOpen = false;
    resetEvidence();
    stop();
    await chrome.storage.session.remove(["runId", "conn"]);
    await clearGate();
    return { ok: true };
  }
  await wake();
  return { ok: true };
}

// The worker opens the panel itself (below), so it also learns which tab the user invoked the extension on.
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => undefined);
// Toolbar icon or its keyboard shortcut (`_execute_action`). Chrome grants `activeTab` on that tab until it leaves
// its origin: the only grant, short of `<all_urls>`, that lets captureVisibleTab shoot it (B5.6).
chrome.action.onClicked.addListener((tab) => {
  // sidePanel.open needs the click's user gesture: call it before any await.
  void chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => undefined);
  const origin = originOf(tab.url);
  if (tab.id !== undefined && origin) void setGrant(tab.id, origin).then(syncEvidence);
});
// Chrome drops `activeTab` when the tab goes to another origin (a URL the worker cannot see counts as one).
chrome.tabs.onUpdated.addListener((_tabId, _info, tab) => {
  void dropStaleGrant(tab).then((dropped) => (dropped ? syncEvidence() : undefined));
});
chrome.tabs.onRemoved.addListener((tabId) => void setGrant(tabId, undefined).then(syncEvidence)); // the run tab may be gone: say so in the panel
void loadAllowlist();
void wake();
void chrome.storage.session.remove(TEACH_KEY); // a new worker has no recording in memory: the panel must not show one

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
  gateOpen = false;
  resetEvidence();
  if (teach) endTeach(teach); // no token left to upload with: the recording is discarded
  void clearGate();
  void chrome.alarms.clear(TICK);
});

// Side panel, plus `record_events` from the Teach tab's content script; other pages are ignored.
chrome.runtime.onMessage.addListener((raw: unknown, sender, reply) => {
  if (sender.id === chrome.runtime.id && sender.tab) return onRecordEvents(raw, sender);
  if (sender.id !== chrome.runtime.id || sender.tab || !sender.url?.startsWith(chrome.runtime.getURL("sidepanel.html")))
    return false;
  const msg = zPanelMessage.safeParse(raw);
  if (!msg.success) return false;
  void onPanel(msg.data).then(reply);
  return true;
});

// The app page starts a run (`start`, or the v2.1 `run`), or starts / stops a Teach session (externally_connectable,
// app origin only). Not user activity. A run and a recording never overlap.
chrome.runtime.onMessageExternal.addListener((raw: unknown, sender, reply: (r: AppReply) => void) => {
  if (sender.origin !== APP_ORIGIN) return false;
  const msg = zAppMessage.safeParse(raw);
  if (!msg.success) return false;
  const m = msg.data;
  void (async (): Promise<AppReply> => {
    const s = await getSession();
    if (!s.device || idleExpired(s)) {
      if (s.device) await logout("idle");
      return { ok: false, error: "not_paired" };
    }
    await ensureTick();
    if (m.t === "teach") return startTeach(m.session_id, teachPaths(m.session_id));
    if (m.t === "teach_stop") return stopTeach(m.session_id);
    if (m.t === "start") return startV3(m);
    if (teach) return { ok: false, error: "busy" };
    // v2.1 `run`: mode comes from the sheet route.
    allowlist = null; // the tick alarm keeps the worker alive for hours: read the sites confirmed since
    await beginRun(m.run_id, { runId: m.run_id, phase: "running" });
    return { ok: true };
  })().then(reply);
  return true;
});

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== "complete") return;
  void loadAllowlist().then(async (hosts) => {
    if (!isAllowedUrl(tab.url, hosts)) return;
    await inject(tabId);
    if (teach?.tabId === tabId && !teach.stopping) await recordStart(teach); // a full load ended the old recorder
  });
});

// The user granted a host from the side panel: inject into its open tabs.
chrome.permissions.onAdded.addListener(() => {
  allowlist = null; // the user usually grants a site just after confirming it in the app: the cached list predates it
  void loadAllowlist().then(injectOpenTabs);
});

// ── B5.4 executor: server `do` frames (CONTRACT.md §4) ─────────────────────────────────────────────────────
// One act at a time, in arrival order. The value (TYPE/SELECT) and file bytes live only in locals of one
// runDo() call and the one tabs.sendMessage to the page; never stored, never logged (R2, docs/11 §2).

const VALUE_TTL_MS = 30_000;
const WAIT_DEFAULT_MS = 1000;
const SETTLE_MS = 300; // let a click start its navigation or re-render before the snapshot
const LOAD_MAX_MS = 15_000;
const FILE_MAX = 10 * 1024 * 1024;
const EXT: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/json": "json",
  "application/xml": "xml",
  "text/xml": "xml",
  "application/zip": "zip",
};

type DoFrame = Extract<ServerFrame, { t: "do" }>;
const zHash = z.string().regex(/^[0-9a-f]{16}$/);
// Content script replies cross a boundary too (the page may be hostile).
const zExecReply = z.union([
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), failure: z.string().regex(/^[a-z_]{1,40}$/) }),
]);
const zSnapshotReply = z.object({
  ok: z.literal(true),
  snapshot: z.looseObject({
    page_sig: zHash,
    url_path: z.string(),
    els: z.array(z.looseObject({ id: z.int().min(0) })).max(20000),
    text_hashes: z.array(z.string()),
  }),
  epoch: z.int().min(0),
  acted_id: z.int().min(0).optional(),
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** `prefer` when it is still an allowlisted tab, else the allowlisted tab used last (the active one). */
async function pickTab(prefer: number | undefined): Promise<number | undefined> {
  const hosts = await loadAllowlist();
  if (hosts.length === 0) return undefined;
  const tabs = (await chrome.tabs.query({ url: hosts.map(originPattern) })).filter(
    (t) => t.id !== undefined && isAllowedUrl(t.url, hosts),
  );
  return (tabs.find((t) => t.id === prefer) ?? tabs.sort((a, b) => b.lastAccessed - a.lastAccessed)[0])?.id;
}

/** Run tab: in memory, mirrored in the run view (storage.session) so a worker restart keeps the same tab. */
let runTabId: number | undefined;
async function findRunTab(): Promise<number | undefined> {
  const v = await getRunView();
  const s = await getSession();
  const prefer = runTabId ?? (v && v.runId === s.runId ? v.tabId : undefined);
  runTabId = await pickTab(prefer);
  if (runTabId !== undefined && s.runId && v?.tabId !== runTabId) await setRunTab(s.runId, runTabId);
  return runTabId;
}

async function setRunTab(runId: string, tabId: number): Promise<void> {
  runTabId = tabId;
  await updateRunView(runId, (v) => ({ ...v, tabId }));
}

function toB64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** GET the run's file from the server (memory only). undefined on any failure or unsupported type. */
async function fetchFile(runId: string, key: string): Promise<ExecRequest["file"]> {
  const res = await authFetch(`/api/extension/runs/${encodeURIComponent(runId)}/files/${encodeURIComponent(key)}`);
  if (!res?.ok) return undefined;
  const mime = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  const ext = EXT[mime];
  if (!ext || Number(res.headers.get("content-length") ?? 0) > FILE_MAX) return undefined;
  const buf = await res.arrayBuffer().catch(() => null);
  if (!buf || buf.byteLength === 0 || buf.byteLength > FILE_MAX) return undefined;
  return { name: `${key.slice(key.indexOf(".") + 1)}.${ext}`, mime, b64: toB64(buf) };
}

/**
 * Frame and frame-local act for a `do`. Snapshot ids are frame-scoped (mergeFrames): the part holding `target_id`
 * gets the act with its own id and epoch. Without a matching snapshot (other epoch, worker restarted) the act goes to
 * the top frame as it is, and the page's epoch check answers `stale_target`.
 */
function route(tabId: number, act: RunAct, epoch: number | undefined): { frameId: number; act: RunAct; epoch: number | undefined } {
  const id = act.target_id;
  const part = id === undefined || page?.tabId !== tabId || page.epoch !== epoch
    ? undefined
    : page.parts.find((p) => id >= p.start && id < p.start + p.count);
  if (!part || id === undefined) return { frameId: 0, act, epoch };
  return { frameId: part.frameId, act: { ...act, target_id: id - part.start }, epoch: part.epoch };
}

const GUARDED_OPS = new Set<string>(["CLICK", "TYPE", "SELECT", "UPLOAD"]);

async function perform(tabId: number, runId: string, act: RunAct, x: DoExtra, deadline: number): Promise<ExecFailure | undefined> {
  if (act.op === "WAIT") return void (await sleep(x.wait_ms ?? WAIT_DEFAULT_MS));
  // R1 on the whole page: a frame's own scan cannot see a gate signal in another frame (an OTP box in an iframe
  // makes the top frame's "Verify" a gate control), so the worker checks the merged snapshot too.
  if (GUARDED_OPS.has(act.op) && act.target_id !== undefined && page?.tabId === tabId && page.epoch === x.epoch && page.scan.controls.has(act.target_id))
    return "gate";
  const to = route(tabId, act, x.epoch);
  let file: ExecRequest["file"];
  if (act.op === "UPLOAD") {
    file = act.file ? await fetchFile(runId, act.file) : undefined;
    if (!file) return "file_unavailable";
  }
  const req: ExecRequest = { type: "do", act: to.act, epoch: to.epoch, value: x.value, deadline, file };
  x.value = undefined;
  file = undefined;
  try {
    const r = zExecReply.safeParse(await chrome.tabs.sendMessage(tabId, req, { frameId: to.frameId }));
    return !r.success ? "no_page" : r.data.ok ? undefined : (r.data.failure as ExecFailure);
  } catch {
    return "no_page"; // no content script in the tab (page loading, not injected)
  } finally {
    req.value = undefined;
    req.file = undefined;
  }
}

/** FX5.3 OPEN: guard, then navigate the run tab (or open one). The snapshot after it is taken by runDo. */
async function performOpen(runId: string, act: RunAct, tabId: number | undefined): Promise<{ failure?: ExecFailure; tabId?: number }> {
  const c = await checkUrl(act.url ?? "");
  if (!c.ok) return { failure: c.failure, tabId };
  const opened = await openUrl(c.url, tabId);
  if (opened === undefined) return { failure: "no_page", tabId };
  await setRunTab(runId, opened);
  return { tabId: opened };
}

/** One frame's part of a merged snapshot: its ids are `start .. start + count - 1`, valid for its own `epoch`. */
interface Part { frameId: number; epoch: number; start: number; count: number }
interface Taken { snapshot: Snapshot; epoch: number; parts: Part[]; acted: number | undefined }
type FrameShot = { frameId: number; snapshot: Snapshot; epoch: number; acted?: number };

async function frameShot(tabId: number, frameId: number, staticSet: string[], pageSig: string | undefined): Promise<FrameShot | null> {
  try {
    const msg = { type: "snapshot", staticSet, page_sig: pageSig };
    const r = zSnapshotReply.safeParse(await chrome.tabs.sendMessage(tabId, msg, { frameId }));
    return r.success ? { frameId, snapshot: r.data.snapshot as unknown as Snapshot, epoch: r.data.epoch, acted: r.data.acted_id } : null;
  } catch {
    return null; // a child frame that navigated away or never answered is left out
  }
}

async function waitLoaded(tabId: number): Promise<chrome.tabs.Tab | null> {
  await sleep(SETTLE_MS);
  const until = Date.now() + LOAD_MAX_MS;
  let tab = await chrome.tabs.get(tabId).catch(() => null);
  while (tab?.status === "loading" && Date.now() < until) {
    await sleep(200);
    tab = await chrome.tabs.get(tabId).catch(() => null);
  }
  const hosts = await loadAllowlist();
  if (tab?.status !== "complete" || !isAllowedUrl(tab.url, hosts)) return null;
  const frames = await inject(tabId); // no-op in frames that already have it
  if (frames[0] !== 0) return null;
  const set = x?.static_set ?? [];
  const take = async (pick: (f: number) => [string[], string | undefined]): Promise<FrameShot[] | null> => {
    const got = await Promise.all(frames.map((f) => frameShot(tabId, f, ...pick(f))));
    return got[0] ? got.filter((g): g is FrameShot => g !== null) : null;
  };
  // Top frame only (most portals): one request, as before.
  let shots = await take(() => (frames.length === 1 ? [set, x?.page_sig] : [[], undefined]));
  if (!shots) return null;
  let merged = mergeFrames(shots.map((g) => g.snapshot));
  let acted: number | undefined;
  const actedOf = (s: FrameShot[], starts: (number | undefined)[]) => {
    s.forEach((g, k) => {
      if (g.acted !== undefined && starts[k] !== undefined) acted = starts[k]! + g.acted;
    });
  };
  actedOf(shots, merged.starts);
  // With child frames the signature is the merged one: first look without the static set, then, when the page is
  // the one the set belongs to, look again with it, each frame checking its own signature (A-27 per frame).
  if (frames.length > 1 && set.length > 0 && (x?.page_sig === undefined || x.page_sig === merged.snapshot.page_sig)) {
    const sigs = new Map(shots.map((g) => [g.frameId, g.snapshot.page_sig]));
    shots = await take((f) => [set, sigs.get(f)]);
    if (!shots) return null;
    merged = mergeFrames(shots.map((g) => g.snapshot));
    acted = undefined; // the second look has no acted element (the page forgot it): match by the first look's id
  }
  const parts = shots.flatMap((g, k): Part[] => {
    const start = merged.starts[k];
    return start === undefined ? [] : [{ frameId: g.frameId, epoch: g.epoch, start, count: g.snapshot.els.length }];
  });
  return { snapshot: merged.snapshot, epoch: shots[0]!.epoch, parts };
}

/** Run one `do`, then send `result` and (unless no snapshot could be taken) a fresh `snapshot` with its epoch. */
async function runDo(frame: DoFrame, x: DoExtra | null, deadline: number): Promise<void> {
  const act = zAct.safeParse(frame.act);
  let tabId = await findRunTab();
  if (teach && teach.tabId === tabId) tabId = undefined; // never act on a tab that is being recorded
  const sheet = await loadRunSheet(frame.run_id);
  let failure: ExecFailure | undefined;
  if (gateOpen || (await getGate()) !== undefined) failure = "gate"; // R1 (storage.session survives worker sleep): nothing runs while a gate is open; the human acts, then Continue
  else if (!act.success || !x) failure = "invalid_act";
  // R11 backstop (the server is the first line): a prepare_check run only snapshots. Unknown mode fails closed.
  else if ((sheet === null || sheet.mode === PREPARE_CHECK) && act.data.op !== zActOp.enum.WAIT) failure = "invalid_act";
  else if (tabId === undefined) failure = "no_page";
  else {
    lastStep = x.step_id ?? lastStep;
    if (act.data.op === zActOp.enum.CLICK) await beforeLeave(tabId, frame.run_id, act.data, x);
    failure = await perform(tabId, frame.run_id, act.data, x, deadline);
    // The executor refused a gate control and no gate is open (a fill-first page, or a guarded control on a page
    // without a gate): hand over now, before the result, so the server and the panel show the same gate (R1).
    // The gate kind is the refused control's own (a declaration page's Save is SUBMIT), else the page's first gate.
    if (failure === "gate") {
      const id = act.data.target_id;
      const kind = (id === undefined ? undefined : page?.scan.controls.get(id)) ?? page?.scan.gates[0]?.kind ?? zGateKind.enum.BLOCKED;
      await openGate(frame.run_id, [kind], lastStep, true);
    }
    if (!failure && FILL_OPS.has(act.data.op)) {
      dirty = true;
      fillStep = x.step_id;
    }
  }
  if (x) x.value = undefined;
  const snap = tabId === undefined ? null : await snapshotTab(tabId, x);
  if (!snap || tabId === undefined) {
    send({ t: "result", ok: false, failure: tabId === undefined ? "no_page" : "snapshot_failed" });
    return;
  }
  send(failure ? { t: "result", ok: false, failure } : { t: "result", ok: true });
  send({ t: "snapshot", snapshot: { ...snap.snapshot } }, { epoch: snap.epoch });
  const shown = snap.snapshot;
  // Gate rules over the merged snapshot (all frames): an OTP box in an iframe is a gate of the page.
  const scan = scanGates(shown);
  page = { tabId, snapshot: shown, epoch: snap.epoch, parts: snap.parts, scan };
  await notePortalWork(shown, act.success && act.data.op === zActOp.enum.WAIT && !failure);
  if (sheet?.mode === PREPARE_CHECK) await writeSheetState(frame.run_id, sheet, shown);
  // B5.5: a gate on the fresh page hands control to the human (R1). The snapshot comes from our own content script.
  // Not on a fill-first page (captcha + ordinary fields): code fills the other fields, the executor refuses the
  // captcha box and the form's buttons, and the gate opens on the server's `gate` frame or on such a refusal.
  const { gates, fillFirst } = scan;
  if (gates[0] && !gateOpen && !fillFirst) await openGate(frame.run_id, gates.map((g) => g.kind), x?.step_id ?? lastStep, true);
  else if (!gates[0] && receipt && shown.page_sig !== receipt.sig) {
    const step = receipt.step;
    receipt = undefined;
    await capture(frame.run_id, zEvidenceKind.enum.receipt, step); // moment 3: result page (ARN / receipt)
  }
}

// T6: the human working in the run's portal tab is using Orchesh, though the side panel sees no click. Two polls in
// a row (WAIT, no act of ours between them) that show another page or other field states mean the human acted:
// that counts as activity, so the device is not signed out under a person who is typing a long form.
// Page signature and field states only; never a value.
let lastFields: string | undefined;
async function notePortalWork(snap: Snapshot, polled: boolean): Promise<void> {
  const fields = `${snap.page_sig}|${snap.els.map((e) => e.state ?? "-").join(",")}`;
  const moved = polled && lastFields !== undefined && lastFields !== fields;
  lastFields = polled ? fields : undefined; // an act of ours changes the page: start again from the next poll
  if (!moved) return;
  const s = await getSession();
  if (s.device && !idleExpired(s)) await setSession({ lastActivity: Date.now() });
}

/**
 * What the human is asked to do when the gate is a guarded control and the page shows no such gate (A-67): tick the
 * declaration (its page's buttons are refused too), or open the next page through a link or tab that names a gate
 * act ("Proceed to Submit"). Undefined: the page shows the gate itself.
 */
function handOver(kind: GateKind, snap: Snapshot, scan: GateScan): GateView["guard"] {
  if (scan.gates.some((g) => g.kind === kind)) return undefined;
  const ctl = snap.els.filter((e) => scan.controls.get(e.id) === kind);
  if (ctl.some((e) => e.role === "checkbox")) return "declaration";
  if (ctl.some((e) => e.role === "link" || e.role === "tab")) return "nav";
  return undefined;
}

/**
 * Open the gate (R1). Moment 2: when the page shows a final-submit gate, capture it first: never during a gate.
 * A SUBMIT hand-over at a guarded control (declaration, "Proceed to Submit" link) is not final submit: no moment 2,
 * and Continue on it does not wait for a result page. `gateStep` = the recipe gate step the server names on its
 * `gate` frame: the receipt (moment 3) carries the final gate's step.
 */
async function openGate(runId: string, kinds: GateKind[], stepId: string | undefined, announce: boolean, gateStep?: string): Promise<void> {
  const kind = kinds[0]!;
  const p = page;
  if (p && kinds.some((k) => FINAL.has(k)) && p.scan.gates.some((g) => FINAL.has(g.kind))) {
    finalOpen = true;
    if (p.snapshot.page_sig !== finalSig) {
      finalSig = p.snapshot.page_sig;
      finalStep = stepId;
      await capture(runId, zEvidenceKind.enum.screenshot, stepId);
    }
    if (gateStep) finalStep = gateStep;
  }
  gateOpen = true;
  if (announce) send({ t: "gate", gate: kind });
  await onGate(kind, p ? handOver(kind, p.snapshot, p.scan) : undefined);
}

// ── B5.6 evidence (docs/03 §5): masked screenshots at 3 moments, uploaded and dropped ───────────────────────
// 1. After a form page is filled: before a CLICK on a button/link/tab of the page the server acted on, when a
//    TYPE/SELECT/UPLOAD succeeded since the last such capture.
// 2. Before final submit: a SUBMIT/DSC/EVC gate opens (detected or sent by the server); captured before it opens, once per page_sig.
// 3. Result page: after Continue on that gate, the first snapshot without a gate whose page_sig differs (kind `receipt`).
// Never during a gate. Fail closed: no mask, no screenshot. The PNG lives only in locals until the POST ends.
// shortcut: evidence trigger state (dirty page, pending receipt) is worker memory, lost on a worker restart — upgrade: keep the flags in storage.session
const FIELD_ROLES = new Set<string>(["textbox", "combobox", "file"]);
const NAV_ROLES = new Set<string>(["button", "link", "tab"]);
const FILL_OPS = new Set<string>(["TYPE", "SELECT", "UPLOAD"]);
const FINAL = new Set<GateKind>([zGateKind.enum.SUBMIT, zGateKind.enum.DSC, zGateKind.enum.EVC]);
const zMaskReply = z.object({ ok: z.boolean() });

/** Last snapshot sent to the server (all frames merged) with its frame parts and gate scan: acts are routed and
 * guarded by it, the mask covers its fields, checked against the page's epoch. */
let page: { tabId: number; snapshot: Snapshot; epoch: number; parts: Part[]; scan: GateScan } | undefined;
let lastStep: string | undefined;
let dirty = false;
let fillStep: string | undefined;
let finalOpen = false;
let finalSig: string | undefined;
let finalStep: string | undefined;
let receipt: { sig: string; step: string | undefined } | undefined;

function resetEvidence(): void {
  lastFields = undefined;
  page = receipt = finalSig = finalStep = fillStep = lastStep = undefined;
  dirty = finalOpen = false;
}

/** Side panel "Evidence screenshots": can the run tab be captured now? Called at run start, after every act, and when the grant changes. */
async function syncEvidence(): Promise<void> {
  try {
    const { runId } = await getSession();
    if (!runId) return;
    const tabId = await findRunTab();
    const tab = tabId === undefined ? null : await chrome.tabs.get(tabId).catch(() => null);
    await setEvidenceState(runId, !tab ? "no_tab" : (await hasGrant(tab)) ? "on" : "no_grant");
  } catch {
    // storage or tabs call failed: the next act syncs again
  }
}

/** Fail visibly: count the lost moment for the side panel and tell the server (best effort) why it has no screenshot. */
async function noEvidence(
  runId: string,
  kind: z.infer<typeof zEvidenceKind>,
  stepId: string | undefined,
  reason: EvidenceMissing["reason"],
): Promise<void> {
  await addMissed(runId);
  const body: EvidenceMissing = { kind, reason, ...(stepId ? { step_id: stepId } : {}) };
  void authFetch(`/api/extension/runs/${encodeURIComponent(runId)}/evidence/missing`, "POST", {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

/** Moment 1: the act leaves a filled page. */
async function beforeLeave(tabId: number, runId: string, act: RunAct, x: DoExtra): Promise<void> {
  const role = act.target_id === undefined ? undefined : page?.snapshot.els[act.target_id]?.role;
  if (!dirty || page?.tabId !== tabId || page.epoch !== x.epoch || !role || !NAV_ROLES.has(role)) return;
  dirty = false;
  await capture(runId, zEvidenceKind.enum.screenshot, fillStep);
}

async function mask(tabId: number, req: MaskRequest): Promise<boolean> {
  try {
    const r = zMaskReply.safeParse(await chrome.tabs.sendMessage(tabId, req, { frameId: 0 }));
    return r.success && r.data.ok;
  } catch {
    return false;
  }
}

const PNG_PREFIX = "data:image/png;base64,";

/** Mask, wait for paint (the page does), capture, unmask, check nothing moved, upload, drop. */
async function capture(runId: string, kind: z.infer<typeof zEvidenceKind>, stepId: string | undefined): Promise<void> {
  const p = page;
  if (!p || gateOpen || (await getGate()) !== undefined) return;
  const lost = (reason: EvidenceMissing["reason"]) => noEvidence(runId, kind, stepId, reason);
  // captureVisibleTab shoots the window's active tab: it must be the run tab, before and after.
  const before = await chrome.tabs.get(p.tabId).catch(() => null);
  if (!before?.active || before.status !== "complete" || !isAllowedUrl(before.url, await loadAllowlist())) return lost("not_visible");
  // captureVisibleTab needs `activeTab` in force on the run tab; the per-site host grant is needed too but does not
  // count by itself (Chromium PermissionsData::CanCaptureVisiblePage), and `<all_urls>` is ruled out (docs/11 T8).
  // shortcut: a run does not wait for the capture grant, so a moment that comes before the user's toolbar click on a new site has no screenshot (prompted in the side panel, counted, reported to the server) — upgrade: the server holds acts while the extension reports `no_grant` (a new gate kind), or the owner accepts chrome.debugger Page.captureScreenshot
  if (!(await hasGrant(before))) return lost("no_grant");
  // Value fields, and every element whose text the snapshot did not keep (docs/03 V2: not a label and not yet static
  // text, so it may be a client value the portal echoes, like a name on a review page). What the server may not
  // read, the screenshot does not show.
  // Top frame ids only: the page mask covers every iframe whole (child frames are not masked one by one).
  const top = p.parts.find((x) => x.frameId === 0)?.count ?? 0;
  const ids = p.snapshot.els.filter((e) => e.id < top && (e.secret || FIELD_ROLES.has(e.role) || e.label === undefined)).map((e) => e.id);
  let png = "";
  let masked = false;
  let refused = false;
  try {
    masked = await mask(p.tabId, { type: "mask", op: "on", epoch: p.epoch, ids });
    if (masked)
      png = await chrome.tabs.captureVisibleTab(before.windowId, { format: "png" }).catch((e: unknown) => {
        refused = String(e).includes("activeTab"); // the browser says the grant is not in force
        return "";
      });
  } finally {
    if (!(await mask(p.tabId, { type: "mask", op: "off" }))) {
      png = ""; // mask gone or layout moved while up
      masked = false;
    }
  }
  if (refused) {
    await setGrant(p.tabId, undefined);
    return lost("no_grant");
  }
  if (!masked) return lost("mask_failed");
  if (!png.startsWith(PNG_PREFIX)) return lost("capture_failed");
  const after = await chrome.tabs.get(p.tabId).catch(() => null);
  if (!after?.active || after.windowId !== before.windowId || after.url !== before.url) return lost("not_visible");
  let bin = atob(png.slice(PNG_PREFIX.length));
  png = "";
  const body = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) body[i] = bin.charCodeAt(i);
  bin = "";
  const headers: Record<string, string> = { "content-type": "image/png", "x-evidence-kind": kind };
  if (stepId) headers["x-step-id"] = stepId;
  // shortcut: one upload attempt, no retry; a failed POST loses that screenshot — upgrade: retry with backoff while the run is active
  void authFetch(`/api/extension/runs/${encodeURIComponent(runId)}/evidence`, "POST", { body, headers })
    .finally(() => body.fill(0))
    .then((res) => (res?.ok ? undefined : lost("upload_failed")));
}


/** Optional extra on a server `gate` frame: the recipe gate step it opens (CONTRACT.md "Evidence"). */
const zGateExtra = z.object({ step_id: z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/).optional() });

let doQueue: Promise<void> = Promise.resolve();
setFrameHandler((msg, raw) => {
  if (msg.t === "gate") {
    // Queued behind the act in flight, so a final-submit gate is captured (moment 2) before it opens.
    const { run_id, gate } = msg;
    const step = zGateExtra.safeParse(raw).data?.step_id;
    doQueue = doQueue.then(() => openGate(run_id, [gate], step ?? lastStep, false, step)).catch(() => undefined).then(syncEvidence);
    return;
  }
  if (msg.t !== "do") return;
  const deadline = Date.now() + Math.min(msg.value_ttl_ms ?? VALUE_TTL_MS, VALUE_TTL_MS); // by receive time: the frame has no issued time
  const extra = zDoExtra.safeParse(raw);
  delete raw.value; // the parsed copy in `extra` is now the only holder
  // shortcut: the WebSocket event's JSON string still holds the value until GC — upgrade: fetch the value as bytes over a one-shot HTTP route and zero the buffer after typing
  const x = extra.success ? extra.data : null;
  doQueue = doQueue.then(() => runDo(msg, x, deadline)).catch(() => undefined).then(syncEvidence);
});

// ── B5.7 Prepare + check (docs/01 §5, R11) ─────────────────────────────────────────────────────────────────
// The run mode comes with the run's sheet (labels and bind names, no values), fetched once per run start / wake
// and cached in memory + storage.session. After each snapshot of a prepare_check run the worker writes
// `sheetState` = { [bind]: FieldState } for the side panel's ticks. Every path that ends or switches the run
// (end, switch, Stop, logout) changes `runId` in storage.session, which clears both keys.
const RUN_SHEET_KEY = "runSheet";
const zRunSheet = z.object({ runId: z.string(), sheet: zSheet });
let runSheet: z.infer<typeof zRunSheet> | undefined;

/** The run's sheet (mode + rows), or null when it cannot be had now (refetched on the next call). */
async function loadRunSheet(runId: string): Promise<Sheet | null> {
  if (runSheet?.runId === runId) return runSheet.sheet;
  const stored = zRunSheet.safeParse((await chrome.storage.session.get(RUN_SHEET_KEY))[RUN_SHEET_KEY]);
  const cached = stored.success && stored.data.runId === runId ? stored.data.sheet : null;
  const sheet = cached ?? (await fetchSheet(runId));
  if (!sheet || (await getSession()).runId !== runId) return null;
  runSheet = { runId, sheet };
  if (!cached) await chrome.storage.session.set({ [RUN_SHEET_KEY]: runSheet });
  return sheet;
}

const SHEET_ROLES = ["textbox", "combobox", "checkbox", "radio", "file"] as const;

/**
 * The page field of a sheet row, matched like the resolver's T2 rule tier (`ruleMatch`: exact label, then fuzzy
 * label, then near text) on the row's fieldmap role and label. A row without a role (older server) is tried on
 * every field role and counts only when exactly one role finds it.
 */
function sheetField(snap: Snapshot, f: Sheet["fields"][number]): SnapEl | undefined {
  if (f.pages?.length && !f.pages.includes(snap.page_sig)) return undefined; // same label on another page is another field
  const hits = (f.role ? [f.role] : SHEET_ROLES)
    .map((role) => ruleMatch({ id: "sheet", intent: "sheet", page: snap.page_sig, target: { role, label: [f.label] } }, snap).el)
    .filter((e): e is SnapEl => e !== undefined);
  return hits.length === 1 ? hits[0] : undefined;
}

/** Sheet row -> state of its field on this page (resolver T2 match). No values. */
async function writeSheetState(runId: string, sheet: Sheet, snap: Snapshot): Promise<void> {
  const state: SheetState = {};
  for (const f of sheet.fields) {
    const st = sheetField(snap, f)?.state;
    if (st) state[f.bind] = st;
  }
  if ((await getSession()).runId === runId) await chrome.storage.session.set({ [SHEET_STATE_KEY]: state });
}

chrome.storage.session.onChanged.addListener((changes) => {
  if (!changes.runId) return;
  if (changes.runId.newValue === undefined) void chrome.storage.session.remove(EVIDENCE_KEY); // a new run overwrites it
  void chrome.storage.session.remove(SHEET_STATE_KEY);
  if (runSheet?.runId === changes.runId.newValue) return; // already loaded for the new run
  runSheet = undefined;
  void chrome.storage.session.remove(RUN_SHEET_KEY);
});

// ── B5.8 Teach recorder (docs/05 §2) = run mode `demo` (F-03 fallback) ─────────────────────────────────────
// One session at a time on one tab, never together with a run (the recorder's snapshots bump the executor's
// epoch). The salt and bind hashes stay in memory for the session: here (record_start is re-sent after every
// full page load of the Teach tab) and in the page's recorder; never in storage. Buffered events are value-free.
// shortcut: Teach state is worker memory, kept alive by a 20 s extension API call; a worker crash loses the recording and the page keeps recording until reload — upgrade: keep the session id, tab and buffered events in storage.session and refetch the binds on wake
const TRACE_MAX = 5000;
const KEEPALIVE_MS = 20_000;

/** Server routes of one recording: v2.1 Teach session, or a v3 `demo` run (CONTRACT.md §2). */
interface TeachPaths { binds: string; trace: string }
function teachPaths(id: string, run = false): TeachPaths {
  const base = run ? `/api/extension/runs/${encodeURIComponent(id)}` : `/api/extension/teach/${encodeURIComponent(id)}`;
  return { binds: `${base}/binds`, trace: `${base}/trace` };
}

interface Teach {
  sessionId: string;
  paths: TeachPaths;
  tabId: number;
  binds: TeachBinds;
  events: TraceEvent[];
  stopping: boolean;
  keepAlive: ReturnType<typeof setInterval>;
}
let teach: Teach | undefined;

const zRecordOk = z.object({ ok: z.literal(true) });
const zRecordStop = z.object({ ok: z.literal(true), events: z.array(zTraceEvent).max(TRACE_MAX) });
const zRecordEvents = z.object({ type: z.literal("record_events"), events: z.array(zTraceEvent).max(TRACE_MAX) });

/** (Re)start the page recorder on the Teach tab. undefined when it runs, else why not (Chrome's message when there is one). */
async function recordStart(t: Teach): Promise<string | undefined> {
  const tab = await chrome.tabs.get(t.tabId).catch(() => null);
  const hosts = await loadAllowlist();
  if (!isAllowedUrl(tab?.url, hosts)) return "the tab closed or left the allowed site";
  let injectError: string | undefined;
  await inject(t.tabId, (e) => (injectError ??= e));
  // shortcut: record_start sends an empty static set (the worker has none outside a run), so traces keep labels but no free text or shown options — upgrade: the binds route also returns static sets per page_sig
  const msg = { type: "record_start", salt: t.binds.salt, binds: t.binds.binds, staticSet: [] };
  try {
    const ok = zRecordOk.safeParse(await chrome.tabs.sendMessage(t.tabId, msg, { frameId: 0 })).success;
    return ok ? undefined : "the page recorder refused to start";
  } catch (e) {
    return injectError ?? (e instanceof Error ? e.message : String(e));
  }
}

async function startTeach(sessionId: string, paths: TeachPaths): Promise<AppReply> {
  if (teach) return teach.sessionId === sessionId && !teach.stopping ? { ok: true } : { ok: false, error: "busy" };
  if ((await getSession()).runId) return { ok: false, error: "busy" };
  allowlist = null; // the tick alarm keeps the worker alive for hours: read the sites confirmed since
  const hosts = await loadAllowlist();
  if (hosts.length === 0) return { ok: false, error: "no_hosts" };
  const tabId = await pickTab(undefined);
  if (tabId === undefined) return { ok: false, error: "no_tab", detail: hosts.join(", ").slice(0, 300) };
  const res = await authFetch(`/api/extension/teach/${encodeURIComponent(sessionId)}/binds`);
  if (!res?.ok) return { ok: false, error: "binds_failed", detail: res ? `HTTP ${res.status}` : "no answer" };
  const binds = zTeachBinds.safeParse(await res.json().catch(() => null));
  if (!binds.success) return { ok: false, error: "binds_failed", detail: "unexpected answer" };
  if (teach || (await getSession()).runId) return { ok: false, error: "busy" }; // a run or session began meanwhile
  const t: Teach = {
    sessionId,
    tabId,
    binds: binds.data,
    events: [],
    stopping: false,
    keepAlive: setInterval(() => void chrome.runtime.getPlatformInfo(), KEEPALIVE_MS),
  };
  teach = t;
  const why = await recordStart(t);
  if (why === undefined) {
    await showTeach(t);
    return { ok: true };
  }
  endTeach(t);
  return { ok: false, error: "no_recorder", detail: why.slice(0, 300) };
}

/** Side panel "Teach" section: recording state and event count only (storage.session, no event content). */
function showTeach(t: Teach): Promise<void> {
  if (teach !== t) return Promise.resolve();
  const view: TeachView = { state: t.stopping ? "stopping" : "recording", events: t.events.length };
  return chrome.storage.session.set({ [TEACH_KEY]: view }).catch(() => undefined);
}

function endTeach(t: Teach): void {
  clearInterval(t.keepAlive);
  if (teach === t) {
    teach = undefined;
    void chrome.storage.session.remove(TEACH_KEY);
  }
  t.binds = { salt: "", binds: [] };
  t.events = [];
}

/** Stop the page recorder, append its last events and upload the trace once. */
async function stopTeach(sessionId?: string): Promise<AppReply> {
  const t = teach;
  if (!t || t.stopping || (sessionId !== undefined && t.sessionId !== sessionId)) return { ok: false, error: "failed" };
  t.stopping = true;
  await showTeach(t);
  let tail: TraceEvent[] = [];
  try {
    const r = zRecordStop.safeParse(await chrome.tabs.sendMessage(t.tabId, { type: "record_stop" }, { frameId: 0 }));
    if (r.success) tail = r.data.events;
  } catch {
    // tab closed or loading: upload what was buffered
  }
  const trace = zTrace.safeParse({ events: [...t.events, ...tail].slice(0, TRACE_MAX) });
  const path = t.paths.trace;
  endTeach(t);
  if (!trace.success) return { ok: false, error: "failed" };
  // shortcut: one upload attempt; a failed POST loses the demonstration — upgrade: keep the trace in memory and retry with backoff until the app acknowledges
  const res = await authFetch(path, "POST", {
    body: JSON.stringify(trace.data),
    headers: { "content-type": "application/json" },
  });
  return res?.ok ? { ok: true } : { ok: false, error: "failed" };
}

/** `record_events` from the Teach tab's top frame: buffer them. Recording on the page counts as user activity. */
function onRecordEvents(raw: unknown, sender: chrome.runtime.MessageSender): boolean {
  const t = teach;
  if (!t || sender.tab?.id !== t.tabId || sender.frameId !== 0) return false;
  const msg = zRecordEvents.safeParse(raw);
  if (!msg.success) return false;
  // shortcut: events past TRACE_MAX (5000, the zTrace cap) are dropped — upgrade: stop the recording and tell the user at the cap
  t.events.push(...msg.data.events.slice(0, Math.max(0, TRACE_MAX - t.events.length)));
  void showTeach(t);
  void getSession().then((s) => (s.device && !idleExpired(s) ? setSession({ lastActivity: Date.now() }) : undefined));
  return false;
}
