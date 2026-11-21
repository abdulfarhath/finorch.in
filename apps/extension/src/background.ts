// Service worker. All run state lives on the server (docs/11 §2); the worker may sleep at any time.
// Wakes (browser start, install, the 30 s tick alarm, side panel or app messages) re-check idle logout and
// reconnect the active run.
import { type Act, type GateKind, zAct, zActOp, zEvidenceKind, zGateKind } from "@orchesh/shared";
import { z } from "zod";
import { fetchAllowlist, isAllowedUrl, originPattern } from "./allowlist.ts";
import { APP_ORIGIN } from "./config.ts";
import { authFetch, getSession, idleExpired, logout, pair, setSession } from "./device.ts";
import { type PanelMessage, type PanelReply, zAppMessage, zPanelMessage } from "./messages.ts";
import type { Snapshot } from "@orchesh/snapshot";
import { clearGate, getGate, onGate, pauseGate } from "./gate-ui.ts";
import type { ExecFailure, ExecRequest } from "./page/execute.ts";
import type { MaskRequest } from "./page/mask.ts";
import { detectGates } from "./page/gates.ts";
import { type ServerFrame, ensureConnected, send, setFrameHandler, startRun, stop } from "./socket.ts";

/** True from a detected or server-sent gate until the user presses Continue (or Stop / logout). Mirrors the `gate` key in storage.session. */
let gateOpen = false;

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
  gateOpen = false;
  resetEvidence();
  void clearGate();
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
    resetEvidence();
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

// ── B5.4 executor: server `do` frames (CONTRACT.md "Executor") ─────────────────────────────────────────────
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
/** Keys of a `do` frame that zExtMessage does not carry (read from the raw frame). */
const zDoExtra = z.object({
  epoch: z.int().min(0).optional(),
  value: z.string().max(4096).optional(),
  wait_ms: z.int().min(0).max(10_000).optional(),
  static_set: z.array(zHash).max(20000).optional(),
  page_sig: zHash.optional(),
  /** Recipe step this act belongs to (B5.6): sent as `x-step-id` with evidence. */
  step_id: z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/).optional(),
});
type DoExtra = z.infer<typeof zDoExtra>;
// Content script replies cross a boundary too (the page may be hostile).
const zExecReply = z.union([
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), failure: z.string().regex(/^[a-z_]{1,40}$/) }),
]);
const zSnapshotReply = z.object({ ok: z.literal(true), snapshot: z.record(z.string(), z.unknown()), epoch: z.int().min(0) });

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// shortcut: run tab = the last tab used on an allowlisted host (kept in memory; a worker restart re-picks) — upgrade: the app sends the tab to use with the run, or the side panel pins it
let runTabId: number | undefined;
async function findRunTab(): Promise<number | undefined> {
  const hosts = await loadAllowlist();
  if (hosts.length === 0) return undefined;
  const tabs = (await chrome.tabs.query({ url: hosts.map(originPattern) })).filter(
    (t) => t.id !== undefined && isAllowedUrl(t.url, hosts),
  );
  const pick = tabs.find((t) => t.id === runTabId) ?? tabs.sort((a, b) => b.lastAccessed - a.lastAccessed)[0];
  runTabId = pick?.id;
  return runTabId;
}

function toB64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** GET the run's document from the server (memory only). undefined on any failure or unsupported type. */
async function fetchFile(runId: string, key: string): Promise<ExecRequest["file"]> {
  const res = await authFetch(`/api/extension/runs/${encodeURIComponent(runId)}/files/${encodeURIComponent(key)}`);
  if (!res?.ok) return undefined;
  const mime = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  const ext = EXT[mime];
  if (!ext || Number(res.headers.get("content-length") ?? 0) > FILE_MAX) return undefined;
  const buf = await res.arrayBuffer().catch(() => null);
  if (!buf || buf.byteLength === 0 || buf.byteLength > FILE_MAX) return undefined;
  return { name: `${key.slice("docs.".length)}.${ext}`, mime, b64: toB64(buf) };
}

async function perform(tabId: number, runId: string, act: Act, x: DoExtra, deadline: number): Promise<ExecFailure | undefined> {
  if (act.op === zActOp.enum.WAIT) return void (await sleep(x.wait_ms ?? WAIT_DEFAULT_MS));
  if (act.op === zActOp.enum.DONE || act.op === zActOp.enum.BLOCKED) return "invalid_act";
  let file: ExecRequest["file"];
  if (act.op === zActOp.enum.UPLOAD) {
    file = act.file ? await fetchFile(runId, act.file) : undefined;
    if (!file) return "file_unavailable";
  }
  const req: ExecRequest = { type: "do", act, epoch: x.epoch, value: x.value, deadline, file };
  x.value = undefined;
  file = undefined;
  try {
    const r = zExecReply.safeParse(await chrome.tabs.sendMessage(tabId, req, { frameId: 0 }));
    return !r.success ? "no_page" : r.data.ok ? undefined : (r.data.failure as ExecFailure);
  } catch {
    return "no_page"; // no content script in the tab (page loading, not injected)
  } finally {
    req.value = undefined;
    req.file = undefined;
  }
}

/** Wait for the tab to settle, (re)inject the content script and take a snapshot. null when not possible. */
async function snapshotTab(tabId: number, x: DoExtra | null): Promise<z.infer<typeof zSnapshotReply> | null> {
  await sleep(SETTLE_MS);
  const until = Date.now() + LOAD_MAX_MS;
  let tab = await chrome.tabs.get(tabId).catch(() => null);
  while (tab?.status === "loading" && Date.now() < until) {
    await sleep(200);
    tab = await chrome.tabs.get(tabId).catch(() => null);
  }
  if (tab?.status !== "complete" || !isAllowedUrl(tab.url, await loadAllowlist())) return null;
  await inject(tabId); // no-op when the page already has it
  try {
    const msg = { type: "snapshot", staticSet: x?.static_set ?? [], page_sig: x?.page_sig };
    const r = zSnapshotReply.safeParse(await chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/** Run one `do`, then send `result` and (unless no snapshot could be taken) a fresh `snapshot` with its epoch. */
async function runDo(frame: DoFrame, x: DoExtra | null, deadline: number): Promise<void> {
  const act = zAct.safeParse(frame.act);
  const tabId = await findRunTab();
  let failure: ExecFailure | undefined;
  if (gateOpen || (await getGate()) !== undefined) failure = "gate"; // R1 (storage.session survives worker sleep): nothing runs while a gate is open; the human acts, then Continue
  else if (!act.success || !x) failure = "invalid_act";
  else if (tabId === undefined) failure = "no_page";
  else {
    lastStep = x.step_id ?? lastStep;
    if (act.data.op === zActOp.enum.CLICK) await beforeLeave(tabId, frame.run_id, act.data, x);
    failure = await perform(tabId, frame.run_id, act.data, x, deadline);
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
  send({ t: "snapshot", snapshot: snap.snapshot }, { epoch: snap.epoch });
  const shown = snap.snapshot as unknown as Snapshot;
  page = { tabId, snapshot: shown, epoch: snap.epoch };
  // B5.5: a gate on the fresh page hands control to the human (R1). The snapshot comes from our own content script.
  const gates = detectGates(shown);
  if (gates[0] && !gateOpen) await openGate(frame.run_id, gates.map((g) => g.kind), x?.step_id ?? lastStep, true);
  else if (!gates[0] && receipt && shown.page_sig !== receipt.sig) {
    const step = receipt.step;
    receipt = undefined;
    await capture(frame.run_id, zEvidenceKind.enum.receipt, step); // moment 3: result page (ARN / receipt)
  }
}

/** Open the gate (R1). Moment 2: when it is a final-submit gate, capture the page first: never during a gate. */
async function openGate(runId: string, kinds: GateKind[], stepId: string | undefined, announce: boolean): Promise<void> {
  const kind = kinds[0]!;
  if (kinds.some((k) => FINAL.has(k))) {
    finalOpen = true;
    if (page && page.snapshot.page_sig !== finalSig) {
      finalSig = page.snapshot.page_sig;
      finalStep = stepId;
      await capture(runId, zEvidenceKind.enum.screenshot, stepId);
    }
  }
  gateOpen = true;
  if (announce) send({ t: "gate", gate: kind });
  await onGate(kind);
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
const FILL_OPS = new Set<string>([zActOp.enum.TYPE, zActOp.enum.SELECT, zActOp.enum.UPLOAD]);
const FINAL = new Set<GateKind>([zGateKind.enum.SUBMIT, zGateKind.enum.DSC, zGateKind.enum.EVC]);
const zMaskReply = z.object({ ok: z.boolean() });

/** Last snapshot sent to the server: the mask covers its fields, checked against the page's epoch. */
let page: { tabId: number; snapshot: Snapshot; epoch: number } | undefined;
let lastStep: string | undefined;
let dirty = false;
let fillStep: string | undefined;
let finalOpen = false;
let finalSig: string | undefined;
let finalStep: string | undefined;
let receipt: { sig: string; step: string | undefined } | undefined;

function resetEvidence(): void {
  page = receipt = finalSig = finalStep = fillStep = lastStep = undefined;
  dirty = finalOpen = false;
}

/** Moment 1: the act leaves a filled page. */
async function beforeLeave(tabId: number, runId: string, act: Act, x: DoExtra): Promise<void> {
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
  // captureVisibleTab shoots the window's active tab: it must be the run tab, before and after.
  const before = await chrome.tabs.get(p.tabId).catch(() => null);
  if (!before?.active || before.status !== "complete" || !isAllowedUrl(before.url, await loadAllowlist())) return;
  const ids = p.snapshot.els.filter((e) => e.secret || FIELD_ROLES.has(e.role)).map((e) => e.id);
  let png = "";
  // shortcut: captureVisibleTab needs activeTab (granted by a toolbar click on the run tab, lost on a cross-origin navigation); per-host grants do not count — upgrade: optional `<all_urls>` asked once at pairing, or chrome.debugger Page.captureScreenshot
  try {
    if (await mask(p.tabId, { type: "mask", op: "on", epoch: p.epoch, ids }))
      png = await chrome.tabs.captureVisibleTab(before.windowId, { format: "png" }).catch(() => "");
  } finally {
    if (!(await mask(p.tabId, { type: "mask", op: "off" }))) png = ""; // mask gone or layout moved while up
  }
  const after = await chrome.tabs.get(p.tabId).catch(() => null);
  if (!png.startsWith(PNG_PREFIX) || !after?.active || after.windowId !== before.windowId || after.url !== before.url) return;
  let bin = atob(png.slice(PNG_PREFIX.length));
  png = "";
  const body = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) body[i] = bin.charCodeAt(i);
  bin = "";
  const headers: Record<string, string> = { "content-type": "image/png", "x-evidence-kind": kind };
  if (stepId) headers["x-step-id"] = stepId;
  // shortcut: one upload attempt, no retry; a failed POST loses that screenshot — upgrade: retry with backoff while the run is active
  void authFetch(`/api/extension/runs/${encodeURIComponent(runId)}/evidence`, "POST", { body, headers }).finally(() => body.fill(0));
}


let doQueue: Promise<void> = Promise.resolve();
setFrameHandler((msg, raw) => {
  if (msg.t === "gate") {
    // Queued behind the act in flight, so a final-submit gate is captured (moment 2) before it opens.
    const { run_id, gate } = msg;
    doQueue = doQueue.then(() => openGate(run_id, [gate], lastStep, false)).catch(() => undefined);
    return;
  }
  if (msg.t !== "do") return;
  const deadline = Date.now() + Math.min(msg.value_ttl_ms ?? VALUE_TTL_MS, VALUE_TTL_MS); // by receive time: the frame has no issued time
  const extra = zDoExtra.safeParse(raw);
  delete raw.value; // the parsed copy in `extra` is now the only holder
  // shortcut: the WebSocket event's JSON string still holds the value until GC — upgrade: fetch the value as bytes over a one-shot HTTP route and zero the buffer after typing
  const x = extra.success ? extra.data : null;
  doQueue = doQueue.then(() => runDo(msg, x, deadline)).catch(() => undefined);
});
