// Service worker. All run state lives on the server (docs/11 §2); the worker may sleep at any time.
// Wakes (browser start, install, the 30 s tick alarm, side panel or app messages) re-check idle logout and
// reconnect the active run. What the worker must know after a restart (run mode, phase, run tab, open gate, the
// stuck step) is in chrome.storage.session; see CONTRACT.md §8.
import {
  type Check,
  type DoExtra,
  type Shot,
  type DownloadsReply,
  DOWNLOAD_MAX_BYTES,
  type HandoverKind,
  type ManualStep,
  type RunAct,
  type RunMode,
  type ServerFrame,
  type TallyExportReply,
  type TallyTestReply,
  type TraceEvent,
  clampMs,
  mayAutoContinue,
  zDoExtra,
  zEvidenceKind,
  zHandoverKind,
  zManualStep,
  zRunAct,
  zTrace,
  zTraceEvent,
  withinFrameLimit,
  SHOT_JPEG_MAX_CHARS,
  SHOT_JPEG_MAX_EDGE,
  PROTOCOL_VERSION,
  factVersion,
  type SiteDialog,
} from "@orchesh/shared";
import { z } from "zod";
import { buildCdpCall, createCdpInput, mayAsk, type CdpReply, type DebuggerApi } from "./cdp-input.ts";
import { createDialogGuard } from "./site-dialog.ts";
import { allowedWithRefetch } from "./allow-check.ts";
import { fetchAllowlist, isAllowedUrl, originPattern } from "./allowlist.ts";
import { APP_ORIGIN, EXT_BUILD, SITE_ACCESS_ALL } from "./config.ts";
import { authFetch, browserLabel, getSession, idleExpired, logout, pair, setSession } from "./device.ts";
import { EVIDENCE_KEY, addMissed, dropStaleGrant, hasGrant, originOf, setEvidenceState, setGrant } from "./evidence-ui.ts";
import {
  type AppReply,
  type EvidenceMissing,
  type PairReply,
  type PanelMessage,
  type PanelReply,
  PREPARE_CHECK,
  type Sheet,
  type SheetState,
  type StartError,
  type StatusReply,
  type TeachBinds,
  zAppMessage,
  zPanelMessage,
  zSheet,
  zTeachBinds,
  zUserInputMessage,
  zCdpMessage,
} from "./messages.ts";
import { SHEET_STATE_KEY, fetchSheet } from "./prepare.ts";
import { ruleMatch } from "@orchesh/resolver";
import { type GateScan, type SnapEl, type Snapshot, mergeFrames, verifyBlack } from "@orchesh/snapshot";
import { type GateView, clearGate, getGate, onGate, pauseGate, setGateApprove, setGateDraft } from "./gate-ui.ts";
import { clickDone } from "./click-done.ts";
import { RUN_KEY, type RunView, clearRunView, getRunView, humanHeld, updateRunView } from "./run-ui.ts";
import { actGate, controlRefusal, getHandBack, handBack, lookSent, setHandBack, userHasControl } from "./control.ts";
import { clearBar, onPlanFrame, onTabCheck, updateBar } from "./progress.ts";
import { waitTabReady } from "./tab-ready.ts";
import { landedThenLeft } from "./act-reply.ts";
import { needsNavigate, noTabFailure, pinnedTab, startKind, startTab, useThisTab, type TabSeen } from "./tab-pin.ts";
import { TEACH_KEY, type TeachView } from "./teach-ui.ts";
import type { ExecFailure, ExecRequest } from "./page/execute.ts";
import type { MaskRequest } from "./page/mask.ts";
import { captureMasked, inTime, JPEG_BLACK, paintBoxes, scaledShot, SHOT_WAIT_MS, shotAllowed, type Box, type VisionIo } from "./page/vision.ts";
import { scanGates } from "./page/gates.ts";
import { type AutoWatch, type UserInput, autoContinueStep, noteUserInput } from "./auto-continue.ts";
import { approveTargetIn, loginTargetIn, secretBoxIn } from "./hands.ts";
import {
  type DownloadInfo, type Pending, PENDING_KEY, belongsToRun, decodeDataUrl, downloadsReply, fromB64, planDownload, readCapped, readWay, serial,
} from "./downloads.ts";
import { stepAbort } from "./page/abort.ts";
import { relayExtract } from "./extract-relay.ts";
import { TALLY_ORIGINS } from "./manifest.ts";
import { tallyExport, tallyTest } from "./tally.ts";
import { forgetRunLocally, STUCK_STEP_KEY } from "./run-end.ts";
import { ensureConnected, send, sendDurable, setFrameHandler, setOpenHandler, startRun, stop } from "./socket.ts";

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
    if (!SITE_ACCESS_ALL) await dropUnlistedGrants(hosts); // `all`: the install-time grant cannot be removed (D-96)
    await injectOpenTabs(hosts);
    return hosts;
  });
  return allowlist;
}

// Host permissions = allowlisted portal hosts only: drop grants the server no longer lists.
async function dropUnlistedGrants(hosts: string[]): Promise<void> {
  const keep = new Set([`${APP_ORIGIN}/*`, ...TALLY_ORIGINS, ...hosts.map(originPattern)]); // C3a: the Tally grant is not a site grant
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
  // A one-line probe in every frame the extension can reach (site access `ask`: granted sites only; `all`: every
  // https frame of THIS tab, which the callers checked is the run / demo tab on an allowlisted host). It returns the
  // frame's URL and origin only; frames not of the top frame's origin are dropped below and get no script.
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
  // History hook in the page's own JS world (D-117): tells content.js when a single-page app changes its route.
  await chrome.scripting.executeScript({ target: { tabId, frameIds: ok }, files: ["hook.js"], world: "MAIN" }).catch(fail);
  return ok;
}

/**
 * Tabs the extension works in now: the run tab and the demo / Teach tab. D-96: the content script goes into these
 * only (and only while they are on an allowlisted host), never into every open allowlisted tab: with site access
 * `all` the browser would let the worker script any https tab, so the run tab is the limit, not the grant.
 */
async function workTabs(): Promise<Set<number>> {
  const v = await getRunView();
  const s = await getSession();
  const ids = [runTabId, v && v.runId === s.runId ? v.tabId : undefined, teach?.tabId];
  return new Set(ids.filter((id): id is number => id !== undefined));
}

async function injectOpenTabs(hosts: string[]): Promise<void> {
  if (hosts.length === 0) return;
  const work = await workTabs();
  if (work.size === 0) return;
  const tabs = await chrome.tabs.query({ url: hosts.map(originPattern) });
  await Promise.all(tabs.map((t) => (t.id !== undefined && work.has(t.id) && isAllowedUrl(t.url, hosts) ? inject(t.id) : undefined)));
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

/** Forget the active run locally (stop, run over). */
async function endRunLocal(): Promise<void> {
  void cdp.release(); // B1: the yellow bar goes with the run
  dialogs.clear(); // D-dialog1: no window or note outlives its run
  stopAutoWatch();
  autoSent = undefined;
  gateOpen = false;
  resetEvidence();
  await forgetRunLocally(); // A4: closes the socket, forgets the run and starts the idle clock now
  await clearRunView();
  await clearGate();
  await setHandBack(undefined); // panel 6: no hand-back guard outlives its run
  await clearBar(); // panel 5
}

/**
 * The gate is done: the user pressed "i did it, continue" (`auto` false), or M10 I5 the auto-continue watch saw a
 * LOGIN / OTP / CAPTCHA gate finished on the page (`auto` true, the same frame with `auto: true`).
 * D-rev11: an auto continue keeps the local gate (and the panel's button) until the server's `gate_closed` ack
 * (`autoSent`); a server that ignores it sends nothing, so both sides keep the gate and the user presses the button.
 */
async function continueGate(runId: string, auto: boolean): Promise<void> {
  stopAutoWatch();
  if (auto) {
    autoSent = runId;
    await sendDurable(runId, { t: "continue", auto: true });
    return;
  }
  autoSent = undefined;
  await gateDoneLocal(runId);
  await sendDurable(runId, { t: "continue" });
  void queued(() => sendFresh(runId)); // FX7.1: a fresh snapshot of the next page (the gate is over)
}

/** Drop the local gate: the receipt moment arms, the panel's gate goes; `view` = a paused gate view runs again. */
async function gateDoneLocal(runId: string, view = true): Promise<void> {
  if (finalOpen) receipt = { sig: finalSig ?? "", step: finalStep }; // FX7.4 receipt: the next gate-free new page is the result page
  finalOpen = false;
  gateOpen = false;
  await clearGate();
  if (view) await updateRunView(runId, (v) => ({ ...v, phase: v.phase === "paused" ? "running" : v.phase }));
}

// ── M10 I5: auto-continue at a LOGIN / OTP / CAPTCHA gate (D-hands2) ──────────────────────────────────────────
// While such a gate is open, look at the run tab every AUTO_LOOK_MS with a LOCAL snapshot (never sent: no snapshot
// leaves during a gate; value-blind anyway). auto-continue.ts decides; on "fire" the run goes on exactly like the
// user's button. The button stays as the fallback. Paused gate, other kinds, another run: no watch.
// shortcut: the watch lives in worker memory; a worker restart drops it until the gate is announced again (reconnect) — upgrade: keep it in storage.session and resume it on wake
const AUTO_LOOK_MS = 750;
const AUTO_MAX_MS = 15 * 60_000;
const ACTIONABLE = new Set<string>(["textbox", "combobox", "checkbox", "radio", "file", "button", "tab", "link"]);
/** The open watch; `w` is updated by each look and by the user's input in the run tab (D-rev11). */
let autoWatch: { runId: string; timer: ReturnType<typeof setTimeout>; w: AutoWatch } | undefined;
/** D-rev11: the run whose auto continue waits for the server's `gate_closed` ack (the local gate stays until then). */
let autoSent: string | undefined;

function stopAutoWatch(): void {
  if (autoWatch) clearTimeout(autoWatch.timer);
  autoWatch = undefined;
}

function startAutoWatch(runId: string, kind: HandoverKind): void {
  stopAutoWatch();
  if (!mayAutoContinue(kind)) return;
  const until = Date.now() + AUTO_MAX_MS;
  const tick = async (): Promise<void> => {
    if (autoWatch?.runId !== runId) return;
    const g = await getGate();
    if ((await getSession()).runId !== runId || !g || g.kind !== kind || Date.now() > until) return stopAutoWatch();
    // Panel 6: while the user has control the watch only waits (no look, no continue); it goes on after the hand back.
    if (!g.paused && !controlRefusal(await getRunView(), runId, "auto_continue")) {
      const tabId = await findRunTab();
      const snap = tabId === undefined ? null : await snapshotTab(tabId, null).catch(() => null);
      const look = snap && {
        path: snap.snapshot.url_path, sig: snap.snapshot.page_sig,
        kinds: scanGates(snap.snapshot).gates.map((x) => x.kind),
        controls: snap.snapshot.els.filter((e) => ACTIONABLE.has(e.role)).length,
      };
      const a = autoWatch;
      if (a?.runId !== runId) return;
      const r = autoContinueStep(a.w, look, Date.now()); // a.w: the newest, with input reported during the look
      a.w = r.w;
      if (r.fire) return queued(() => continueGate(runId, true));
    }
    if (autoWatch?.runId === runId) autoWatch.timer = setTimeout(() => void tick(), AUTO_LOOK_MS);
  };
  autoWatch = { runId, timer: setTimeout(() => void tick(), AUTO_LOOK_MS), w: { kind } };
}

// ── CORE3-B1 trusted input (cdp-input.ts) ──────────────────────────────────────────────────────────────────────
// D-dialog1 (owner 16 Dec, "Finorca presses OK"): a site's own box (alert / confirm / beforeunload) right after FINORCH's act
// in the run tab gets OK through the same debugger session (site-dialog.ts decides; R1: never while a gate is held).
const dialogs = createDialogGuard({
  answer: (tabId) => (chrome.debugger.sendCommand({ tabId }, "Page.handleJavaScriptDialog", { accept: true }) as Promise<unknown>).then(() => undefined),
  now: () => Date.now(),
});
const cdp = createCdpInput(chrome.debugger as unknown as DebuggerApi, { pageEvents: true, hold: () => dialogs.holdMs() });
chrome.debugger.onDetach.addListener((src) => {
  if (src.tabId !== undefined) cdp.forget(src.tabId); // the user cancelled the bar, or the tab went
});
chrome.debugger.onEvent.addListener((src, method, params) => {
  if (method === "Page.javascriptDialogOpening" && src.tabId !== undefined) void onSiteDialog(src.tabId, (params ?? {}) as { type?: unknown; message?: unknown });
});

/** D-dialog1: a site box opened in a tab our debugger is attached to. The message stays here (never logged or sent: kind + length only). */
async function onSiteDialog(tabId: number, p: { type?: unknown; message?: unknown }): Promise<void> {
  const approving = cdp.approvingNow(); // the worker's own approved click (D-cc2): the user's Yes covers this box
  const runTab = (await findRunTab()) === tabId;
  const held = approving || gateOpen || humanHeld() || (await heldBy(await getRunView())) !== undefined;
  await dialogs.opening(tabId, p, { runTab, held, approving });
}

/** One trusted input from the run tab's top frame. R1 again here: while a gate / pause / human step is held, no CDP at all. */
async function onCdp(m: z.infer<typeof zCdpMessage>, sender: chrome.runtime.MessageSender): Promise<CdpReply> {
  const sel = { tabId: sender.tab?.id, frameId: sender.frameId, runTabId: await findRunTab() };
  if (!mayAsk(sel)) return { ok: false, reason: "refused" };
  const held = (await heldBy(await getRunView())) !== undefined;
  const call = buildCdpCall(m as Parameters<typeof buildCdpCall>[0], sel, held, () => gateOpen || humanHeld());
  if (!call) return { ok: false, reason: "refused" };
  if (!held && (m.op === "press" || m.op === "enter")) dialogs.acted(call.tabId); // D-dialog1: a box from here on is this press's own
  return cdp.run(call.tabId, call.ask, call.ctx); // approving: the worker's own approved click (cdp.approvingClick) only
}

/** D-rev11: the content script saw the user's own input (isTrusted) in `tabId`. Counts only in the watched run tab. */
async function onUserInput(what: UserInput, tabId: number | undefined): Promise<void> {
  const a = autoWatch;
  if (!a || tabId === undefined || tabId !== (await findRunTab())) return;
  if (autoWatch === a) a.w = noteUserInput(a.w, what, Date.now());
}

/** Exchange a one-time code for a device token: the side panel's typed code and the app's automatic `pair` (D-96). */
async function pairDevice(code: string, label: string): Promise<PanelReply> {
  const error = await pair(code, label);
  if (error) return { ok: false, error };
  allowlist = null;
  void loadAllowlist();
  await wake();
  return { ok: true };
}

/**
 * Panel 6: the user took control in the app (`on`) or handed it back there. The same local state as the panel's own
 * Take control / Hand back; the server already knows (it sent this).
 */
async function onUserControl(runId: string, on: boolean): Promise<void> {
  if ((await getSession()).runId !== runId) return;
  if (on) {
    ownerHeldAt = Date.now();
    await updateRunView(runId, (v) => ({ ...v, phase: "taken_over", stuck: undefined }));
    void cdp.release(); // B1: no trusted input, and the bar goes
    await stopStuckRecorder();
    return;
  }
  if (!userHasControl(await getRunView(), runId)) return;
  await setHandBack(handBack(runId));
  await updateRunView(runId, (v) => ({ ...v, phase: "running" }));
}

async function onPanel(msg: PanelMessage): Promise<PanelReply> {
  if (msg.t === "pair") return pairDevice(msg.code, msg.label);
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
  const runId = s.runId;
  if (msg.t === "continue") {
    if (!runId) return { ok: true };
    await continueGate(runId, false);
    return { ok: true };
  }
  if (msg.t === "approve") {
    // D-core2-2d (D-cc2): [Yes] at an approve gate. The gate stays open here: the server answers with approve_click
    // (which needs our SUBMIT gate), and after the click our own continue closes it.
    const g = await getGate();
    if (!runId || g?.kind !== "SUBMIT" || !g.approveId) return { ok: true };
    stopAutoWatch();
    await sendDurable(runId, { t: "approve", gate_id: g.approveId });
    return { ok: true };
  }
  if (msg.t === "pause") {
    if (!runId) return { ok: true };
    ownerHeldAt = Date.now();
    await pauseGate();
    await updateRunView(runId, (v) => ({ ...v, phase: v.phase === "running" ? "paused" : v.phase }));
    void cdp.release(); // B1: paused: no trusted input, and the bar goes
    await sendDurable(runId, { t: "control", action: "pause" });
    return { ok: true };
  }
  if (msg.t === "take_over") {
    if (!runId) return { ok: true };
    ownerHeldAt = Date.now();
    void abortStep(runId); // panel 6: an act in flight stops now; from here every act in the tab is refused
    await updateRunView(runId, (v) => ({ ...v, phase: "taken_over", stuck: undefined }));
    void cdp.release(); // B1: the user drives: no trusted input, and the bar goes
    await stopStuckRecorder();
    await sendDurable(runId, { t: "control", action: "take_over" });
    return { ok: true };
  }
  if (msg.t === "resume") {
    if (!runId) return { ok: true };
    // Panel 6: a hand back (the user had control): no act runs until a fresh look of the tab went to the server.
    if (userHasControl(await getRunView(), runId)) await setHandBack(handBack(runId));
    await updateRunView(runId, (v) => ({ ...v, phase: "running" }));
    await sendDurable(runId, { t: "control", action: "resume" });
    if (!(await getGate())) void queued(() => sendFresh(runId)); // the AI goes on from the page as it is now
    return { ok: true };
  }
  if (msg.t === "stuck_done") {
    if (!runId) return { ok: true };
    const step = await getStuckStep(runId);
    if (!step && (await getRunView())?.stuck?.load) {
      // B1: the page did not load; nothing to record. The server looks again (skip of a load step adds no note).
      await stopStuckRecorder();
      await updateRunView(runId, (v) => ({ ...v, phase: "running", stuck: undefined }));
      await sendDurable(runId, { t: "control", action: "skip" });
      void queued(() => sendFresh(runId));
      return { ok: true };
    }
    if (!step) {
      // M8 F3: the recorder saw no step (a click it could not map): the same server path as "done" in the chat. The
      // server compares the page with the one before the hand-off, saves "you did: …" or asks "Continue anyway?" in
      // the chat (then it sends `stuck` again). It asks for the snapshot itself (onRunning), so no sendFresh here.
      await stopStuckRecorder();
      await updateRunView(runId, (v) => ({ ...v, phase: "running", stuck: undefined }));
      await sendDurable(runId, { t: "continue" });
      return { ok: true };
    }
    await chrome.storage.session.remove(STUCK_STEP_KEY);
    await updateRunView(runId, (v) => ({ ...v, phase: "running", stuck: undefined }));
    await sendDurable(runId, { t: "manual_step", step });
    void queued(() => sendFresh(runId)); // FX5.5: the AI continues from the new page
    return { ok: true };
  }
  if (msg.t === "stuck_redo") {
    if (!runId) return { ok: true };
    await chrome.storage.session.remove(STUCK_STEP_KEY);
    await updateRunView(runId, (v) => (v.stuck ? { ...v, stuck: { ...v.stuck, seen: undefined } } : v));
    void startStuckRecorder(runId);
    return { ok: true };
  }
  if (msg.t === "skip") {
    if (!runId) return { ok: true };
    await stopStuckRecorder();
    await chrome.storage.session.remove(STUCK_STEP_KEY);
    await updateRunView(runId, (v) => ({ ...v, phase: "running", stuck: undefined }));
    await sendDurable(runId, { t: "control", action: "skip" });
    void queued(() => sendFresh(runId));
    return { ok: true };
  }
  if (msg.t === "stop") {
    if (teach && !runId) {
      // Stop during a demo / Teach recording: end the recording and upload the trace.
      return (await stopTeach()).ok ? { ok: true } : { ok: false, error: "network" };
    }
    if (runId) {
      send({ t: "control", action: "stop" }); // best effort on the socket; the HTTP route below always works
      await authFetch(`/api/extension/runs/${encodeURIComponent(runId)}/stop`, "POST");
    }
    await stopStuckRecorder();
    await endRunLocal();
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
  void clearRunView();
  void setHandBack(undefined);
  void clearBar();
  void chrome.storage.session.remove(STUCK_STEP_KEY);
  void chrome.alarms.clear(TICK);
});

// Side panel, plus `record_events` from a content script (Teach / demo tab, or the run tab during a human step).
chrome.runtime.onMessage.addListener((raw: unknown, sender, reply) => {
  if (sender.id === chrome.runtime.id && sender.tab) {
    const ask = zCdpMessage.safeParse(raw);
    if (ask.success) {
      void onCdp(ask.data, sender).then(reply);
      return true;
    }
    const input = zUserInputMessage.safeParse(raw);
    if (input.success) void onUserInput(input.data.what, sender.tab.id);
    else void onRecordEvents(raw, sender);
    return false;
  }
  if (sender.id !== chrome.runtime.id || sender.tab || !sender.url?.startsWith(chrome.runtime.getURL("sidepanel.html")))
    return false;
  const msg = zPanelMessage.safeParse(raw);
  if (!msg.success) return false;
  void onPanel(msg.data).then(reply);
  return true;
});

/**
 * D-96 `status` and `pair` from the app page. The app made the code for its signed-in user, and only the app origin
 * can reach this listener, so the code proves what a typed code proves: the person at this browser is that user.
 * Already paired (and not idle): the code is not used and the device is kept.
 */
async function onAppPair(m: { t: "status" } | { t: "pair"; code: string }): Promise<StatusReply | PairReply> {
  const s = await getSession();
  const live = s.device !== undefined && !idleExpired(s);
  if (s.device && !live) await logout("idle");
  if (m.t === "status") {
    const version = chrome.runtime.getManifest().version;
    const ext = { protocol: PROTOCOL_VERSION, build: EXT_BUILD }; // A4: the app's dot compares the protocol
    return live && s.device ? { paired: true, version, device: s.device.label, ...ext } : { paired: false, version, ...ext };
  }
  if (live) return { ok: true, paired: true };
  const r = await pairDevice(m.code, browserLabel());
  return r.ok ? { ok: true, paired: true } : { ok: false, error: r.error === "not_seen" ? "network" : r.error };
}

// The app page starts a run (`start`, or the v2.1 `run`), starts / stops a Teach session, asks the pairing `status`
// or pairs this browser (`pair`). externally_connectable, app origin only. Not user activity. A run and a recording
// never overlap.
chrome.runtime.onMessageExternal.addListener((raw: unknown, sender, reply: (r: AppReply | StatusReply | PairReply | TallyTestReply | TallyExportReply | DownloadsReply) => void) => {
  if (sender.origin !== APP_ORIGIN) return false;
  const msg = zAppMessage.safeParse(raw);
  if (!msg.success) return false;
  const m = msg.data;
  if (m.t === "status" || m.t === "pair") {
    void onAppPair(m).then(reply);
    return true;
  }
  // C3a: Tally is on this computer, not on the server: no pairing needed (only the app origin reaches this listener).
  if (m.t === "tally_test") {
    void (async (): Promise<TallyTestReply> => ((await askTallyGrant()) ? tallyTest(fetch) : { ok: false, error: "no_permission" }))().then(reply);
    return true;
  }
  if (m.t === "tally_export") {
    void (async (): Promise<TallyExportReply> =>
      (await tallyGranted()) ? tallyExport(m, fetch, new Date().toISOString().slice(0, 10)) : { ok: false, error: "no_permission" })().then(reply);
    return true;
  }
  if (m.t === "downloads" || m.t === "downloads_status") {
    // D-158: a browser permission, not a run: no pairing needed. Off removes it; on opens the grant window.
    void downloadsReply(chrome.permissions, m.t === "downloads" ? m.on : undefined, askDownloads).then(reply);
    return true;
  }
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

// ── C3a TallyPrime (D-157): the optional host permission, asked only from the app's [connect] ─────────────────

const tallyGranted = () => chrome.permissions.contains({ origins: [...TALLY_ORIGINS] });
const TALLY_ASK_MS = 120_000;

/**
 * Granted, or ask now: permissions.request needs a click in an extension page, and an app message brings no click, so
 * a small FINORCH window (tally.html) shows ONE button, allow. Resolves when the grant arrives, the window closes, or
 * after 2 minutes. An export never asks: it answers `no_permission`.
 */
async function askTallyGrant(): Promise<boolean> {
  if (await tallyGranted()) return true;
  const win = await chrome.windows
    .create({ url: chrome.runtime.getURL("tally.html"), type: "popup", width: 420, height: 320, focused: true })
    .catch(() => undefined);
  if (win?.id === undefined) return false;
  return new Promise<boolean>((resolve) => {
    let over = false;
    // The app waits for this reply up to TALLY_ASK_MS: an extension API call every 20 s keeps the worker (and the
    // reply channel) alive meanwhile (MV3 idles a worker after ~30 s with no event), as the downloads grant does.
    const alive = setInterval(() => void chrome.runtime.getPlatformInfo().catch(() => undefined), 20_000);
    const done = (ok: boolean) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      clearInterval(alive);
      chrome.permissions.onAdded.removeListener(onAdded);
      chrome.windows.onRemoved.removeListener(onRemoved);
      resolve(ok);
    };
    const onAdded = () => void tallyGranted().then((ok) => ok && done(true));
    const onRemoved = (id: number) => {
      if (id === win.id) void tallyGranted().then(done);
    };
    const timer = setTimeout(() => {
      void chrome.windows.remove(win.id!).catch(() => undefined);
      done(false);
    }, TALLY_ASK_MS);
    chrome.permissions.onAdded.addListener(onAdded);
    chrome.windows.onRemoved.addListener(onRemoved);
  });
}

/** Make `runId` the active run with this view, connect, and ask for the capture grant. */
async function beginRun(runId: string, view: RunView): Promise<void> {
  const same = (await getSession()).runId === runId;
  if (!same) {
    resetEvidence();
    gateOpen = false;
    await clearGate();
    await chrome.storage.session.remove(STUCK_STEP_KEY);
  }
  // The app re-announcing the active run keeps its phase (gate, stuck step, pause): the server still has it.
  await updateRunView(runId, (cur) => (same && cur.runId === runId ? { ...cur, ...view, phase: cur.phase, stuck: cur.stuck } : view));
  await startRun(runId);
  void loadRunSheet(runId);
  void syncEvidence(); // run start: the side panel asks for the capture grant when it is missing
}

// ── FX5.3 start + OPEN ─────────────────────────────────────────────────────────────────────────────────────

type StartMsg = Extract<z.infer<typeof zAppMessage>, { t: "start" }>;
/** Never-stuck: when the owner last pressed pause / take over in the panel, and how long that press beats the server's "running". */
let ownerHeldAt = 0;
const OWNER_HOLD_GRACE_MS = 15_000;
/** Never-stuck: the version (factVersion) of the allow-list copy the last OPEN check used; sent with an open_not_allowed refusal. */
let refusedOnVer: string | undefined;
type UrlCheck = { ok: true; url: string } | { ok: false; failure: "open_bad_url" | "open_not_allowed" | "open_not_granted"; host?: string };

/**
 * OPEN / start_url guard: http(s) URL (http only for localhost), no credentials in it, not the app, host on the
 * fresh allow-list (confirmed site rule) AND, in site access `ask`, granted by the user in the side panel (the
 * browser would refuse to inject on a host without a grant; this check makes the refusal explicit and distinct).
 * In `all` (D-96) the install-time grant covers every https host, so the allow-list check above is the only limit.
 */
async function checkUrl(raw: string): Promise<UrlCheck> {
  if (!URL.canParse(raw)) return { ok: false, failure: "open_bad_url" };
  const u = new URL(raw);
  const local = u.hostname === "localhost";
  if ((u.protocol !== "https:" && !(local && u.protocol === "http:")) || u.username || u.password)
    return { ok: false, failure: "open_bad_url" };
  // Fix allow-loop: a miss drops the cache and fetches once more (a rule written mid-run is on the server, not in the cache).
  const seen = await allowedWithRefetch(u.href, loadAllowlist, () => { allowlist = null; }, isAllowedUrl);
  refusedOnVer = factVersion(seen.hosts); // never-stuck: the refusal says which copy of the list decided it
  if (!seen.ok) return { ok: false, failure: "open_not_allowed", host: u.hostname };
  if (!SITE_ACCESS_ALL && !(await chrome.permissions.contains({ origins: [originPattern(u.hostname)] })))
    return { ok: false, failure: "open_not_granted", host: u.hostname };
  return { ok: true, url: u.href };
}

/**
 * Navigate the run tab when it is still on an allowed site (its URL is visible). Else (owner 6 Dec 2026, "it never
 * typed"): a tab the user already has on the SAME site is used, not a second one. A site such as a chat web app keeps
 * one tab live and shows "Use here" in the other, so a new tab could act on a page the user does not look at. Opening
 * the site's home ("/") on a tab already on that site only brings it to the front (no reload, no lost state).
 */
async function openUrl(url: string, runTab: number | undefined, pinned = false, back = false): Promise<number | undefined> {
  const hosts = await loadAllowlist();
  const cur = runTab === undefined ? null : await chrome.tabs.get(runTab).catch(() => null);
  const to = new URL(url);
  try {
    // Run 4 (`back`): the run's own tab, on the outside page the run's link led it to, goes back to the allowed URL (checked above).
    if (cur?.id !== undefined && (back || isAllowedUrl(cur.url, hosts))) return (await chrome.tabs.update(cur.id, { url }))?.id;
    if (pinned) return undefined; // D-rev20 (review 2): a pinned run navigates only its own tab, never another one
    const same = (await chrome.tabs.query({ url: `${to.origin}/*` }))
      .filter((t) => t.id !== undefined && !t.discarded)
      .sort((a, b) => b.lastAccessed - a.lastAccessed)[0];
    if (same?.id !== undefined) {
      const home = to.pathname === "/" && !to.search && !to.hash;
      const tab = await chrome.tabs.update(same.id, home ? { active: true } : { url, active: true });
      if (same.windowId !== undefined) await chrome.windows.update(same.windowId, { focused: true }).catch(() => undefined);
      // No reload means no "complete" event: put the content script in now (content.ts guards a second injection).
      if (home && tab?.id !== undefined) await inject(tab.id);
      return tab?.id;
    }
    return (await chrome.tabs.create({ url, active: true }))?.id;
  } catch {
    return undefined;
  }
}

const START_ERROR: Record<Exclude<UrlCheck, { ok: true }>["failure"], StartError> = {
  open_bad_url: "bad_url",
  open_not_allowed: "not_allowed_url",
  open_not_granted: "not_granted",
};

async function startV3(m: StartMsg): Promise<AppReply> {
  if (teach) return m.mode === "demo" && teach.sessionId === m.run_id && !teach.stopping ? { ok: true } : { ok: false, error: "busy" };
  allowlist = null; // CARRY_OVER §2: read the allowed sites fresh at every start
  const hosts = await loadAllowlist();
  if (hosts.length === 0) return { ok: false, error: "no_hosts" };
  if (m.mode === "demo") {
    if ((await getSession()).runId) return { ok: false, error: "busy" };
    if (m.start_url) {
      const c = await checkUrl(m.start_url);
      if (!c.ok) return { ok: false, error: START_ERROR[c.failure], ...(c.host ? { detail: c.host } : {}) };
      const tabId = await openUrl(c.url, undefined);
      if (tabId === undefined) return { ok: false, error: "open_failed" };
      await waitLoaded(tabId);
    }
    return startTeach(m.run_id, teachPaths(m.run_id, true));
  }
  // CORE2-5 phase 2 [use this tab]: a run held for its closed tab (or after a browser restart: tab ids are new) re-pins
  // to the allowed tab in front. The server cleared runs.tab_id; the first snapshot pins this tab and ends the hold.
  if (m.use_tab) {
    const pick = useThisTab(await tabsSeen(), (u) => isAllowedUrl(u, hosts), m.tab_origin);
    if (!pick) return { ok: false, error: "no_tab", detail: hosts.join(", ").slice(0, 300) };
    runTabId = pick.tab;
    const view: RunView = { runId: m.run_id, mode: m.mode, phase: "running", tabId: pick.tab, pinned: true, pinOrigin: pick.origin };
    if (m.who) view.who = m.who;
    if (m.title) view.title = m.title;
    // D-rev21: a replay restarts from its start page (the server sends it): load it unless the tab shows it already.
    if (m.start_url && !(await onStartPage(pick.tab, m.start_url))) {
      const c = await checkUrl(m.start_url);
      if (!c.ok) return { ok: false, error: START_ERROR[c.failure], ...(c.host ? { detail: c.host } : {}) };
      if ((await openUrl(c.url, pick.tab)) === undefined) return { ok: false, error: "open_failed" };
    }
    await beginRun(m.run_id, view);
    await chrome.tabs.update(pick.tab, { active: true }).catch(() => undefined);
    await sendFresh(m.run_id).catch(() => undefined);
    return { ok: true };
  }
  // D-rev20 busy rule (tab-pin.ts startKind): another run's start always takes the browser; the server holds the old
  // run ("waiting for the browser") when its socket closes. The same run's start only reconnects (retry, second click).
  if (startKind((await getSession()).runId, m.run_id) === "same") {
    const pin = m.tab_id !== undefined ? { tabId: m.tab_id, pinned: true, ...(m.tab_origin ? { pinOrigin: m.tab_origin } : {}) } : {};
    await beginRun(m.run_id, { runId: m.run_id, mode: m.mode, phase: "running", ...pin });
    if (m.tab_id !== undefined) runTabId = m.tab_id;
    return { ok: true };
  }
  let tabId: number | undefined;
  // CORE2-5 A2 / A4: one hands-run per browser. Another run's start takes the hands (the old run keeps its server state
  // and reconnects on demand: the app sends its `start` again with its pin). A pinned run acts only in its pinned tab
  // (`tab_gone` when it is closed); a new run of a chat prefers the chat's kept tab over "the tab used last".
  const pinPick = m.tab_id !== undefined || m.tab_hint !== undefined
    ? startTab({ pin: m.tab_id, origin: m.tab_origin, hint: m.tab_hint, tabs: await tabsSeen(), allowed: (u) => isAllowedUrl(u, hosts), hasStartUrl: !!m.start_url })
    : null;
  if (pinPick && "gone" in pinPick) return { ok: false, error: "tab_gone" };
  // A4: this run's start page was opened before (a retry of the same run): its tab is used when one is open.
  const reuse = pinPick && "tab" in pinPick ? undefined : m.start_url && (await startOpened(m.run_id)) ? await pickTab(undefined) : undefined;
  if (pinPick && "tab" in pinPick) {
    tabId = pinPick.tab;
    if (pinPick.navigate && m.start_url && !(await onStartPage(tabId, m.start_url))) {
      const c = await checkUrl(m.start_url);
      if (!c.ok) return { ok: false, error: START_ERROR[c.failure], ...(c.host ? { detail: c.host } : {}) };
      await markStartOpened(m.run_id);
      tabId = await openUrl(c.url, tabId);
      if (tabId === undefined) return { ok: false, error: "open_failed" };
    } else await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
  } else if (reuse !== undefined) tabId = reuse;
  else if (m.start_url) {
    const c = await checkUrl(m.start_url);
    if (!c.ok) return { ok: false, error: START_ERROR[c.failure], ...(c.host ? { detail: c.host } : {}) };
    await markStartOpened(m.run_id);
    tabId = await openUrl(c.url, undefined);
    if (tabId === undefined) return { ok: false, error: "open_failed" };
  } else {
    tabId = await pickTab(undefined);
    // Training may start without a tab: the explorer's first act is OPEN on an allowed site.
    if (tabId === undefined && m.mode !== "training") return { ok: false, error: "no_tab", detail: hosts.join(", ").slice(0, 300) };
  }
  runTabId = tabId;
  const view: RunView = { runId: m.run_id, mode: m.mode, phase: "running" };
  if (m.who) view.who = m.who;
  if (m.title) view.title = m.title;
  if (m.dispatch) view.dispatch = m.dispatch;
  if (tabId !== undefined) view.tabId = tabId;
  if (m.tab_id !== undefined) view.pinned = true;
  if (m.tab_id !== undefined && m.tab_origin) view.pinOrigin = m.tab_origin;
  await beginRun(m.run_id, view);
  return { ok: true };
}

/** CORE2-5: the open tabs (id, URL or the URL it loads, last use) for the pure tab choice (tab-pin.ts). */
async function tabsSeen(): Promise<TabSeen[]> {
  return (await chrome.tabs.query({}))
    .filter((t) => t.id !== undefined && !t.discarded)
    .map((t) => ({ id: t.id!, url: t.pendingUrl ?? t.url, lastAccessed: t.lastAccessed ?? 0 }));
}

/**
 * True when the tab already shows the start page (same origin and path, tab-pin.ts needsNavigate): it is not loaded
 * again (a chat app keeps its state). CORE2-5 phase 2: a tab on another page of the same site goes to the start page.
 */
async function onStartPage(tabId: number, url: string): Promise<boolean> {
  const t = await chrome.tabs.get(tabId).catch(() => null);
  return !needsNavigate(t?.pendingUrl ?? t?.url, url);
}

/**
 * A4: the runs whose start page this browser already opened (storage.local: kept over a browser restart). The start
 * page opens once per run: a reconnect never opens it again (a closed tab stays closed; training OPENs by itself).
 */
const STARTED_KEY = "startOpened";
async function startOpened(runId: string): Promise<boolean> {
  const got = (await chrome.storage.local.get(STARTED_KEY))[STARTED_KEY];
  return Array.isArray(got) && got.includes(runId);
}
async function markStartOpened(runId: string): Promise<void> {
  const got = (await chrome.storage.local.get(STARTED_KEY))[STARTED_KEY];
  const list = Array.isArray(got) ? got.filter((x): x is string => typeof x === "string" && x !== runId) : [];
  await chrome.storage.local.set({ [STARTED_KEY]: [...list, runId].slice(-20) });
}

/** WebSocket `start` (on connect and every reconnect): mode and names; opens start_url only once per run, when it has no tab. */
async function onStartFrame(f: Extract<ServerFrame, { t: "start" }>): Promise<void> {
  await updateRunView(f.run_id, (v) => ({
    ...v,
    mode: f.mode,
    ...(f.who ? { who: f.who } : {}),
    ...(f.title ? { title: f.title } : {}),
    // CORE2-5 A4: the server's pin (runs.tab_id) wins over the tab this worker remembers.
    ...(f.tab_id !== undefined ? { tabId: f.tab_id, pinned: true, ...(f.tab_origin ? { pinOrigin: f.tab_origin } : {}) } : {}),
  }));
  if (f.tab_id !== undefined) runTabId = f.tab_id;
  // D-rev20 (review 2): a pinned run whose tab is gone never opens its start page in a new tab: the server holds it.
  if (f.tab_id !== undefined) {
    if ((await findRunTab()) === undefined && (await awayHost(await rememberedTab())) === undefined) send({ t: "result", ok: false, failure: "tab_gone" });
    return;
  }
  if (!f.start_url || (await findRunTab()) !== undefined) return;
  if (await startOpened(f.run_id)) return; // A4: opened once already (by the app's start or an earlier connect)
  if ((await awayHost(await rememberedTab())) !== undefined) return; // X13: the run tab is on a sign-in page: no second tab
  const c = await checkUrl(f.start_url);
  if (!c.ok) return void send({ t: "result", ok: false, failure: c.failure, ...(c.failure === "open_not_allowed" && refusedOnVer ? { ver: refusedOnVer } : {}) });
  await markStartOpened(f.run_id);
  const tabId = await openUrl(c.url, undefined);
  if (tabId === undefined) return void send({ t: "result", ok: false, failure: "no_page" });
  await setRunTab(f.run_id, tabId);
  await sendFresh(f.run_id);
}

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== "complete") return;
  void loadAllowlist().then(async (hosts) => {
    // Only the run tab and the demo / Teach tab, and only on an allowlisted host (D-96).
    if (!isAllowedUrl(tab.url, hosts) || !(await workTabs()).has(tabId)) return;
    await inject(tabId);
    if (teach?.tabId === tabId && !teach.stopping) await recordStart(teach); // a full load ended the old recorder
    const v = await getRunView();
    // FX5.5: a full load before the user acted ended the one-step recorder: start it again on the new page.
    if (v?.phase === "stuck" && v.tabId === tabId && !v.stuck?.seen) await startStuckRecorder(v.runId);
  });
});

// The user granted a host from the side panel: inject into its open tabs.
chrome.permissions.onAdded.addListener(() => {
  watchDownloads(); // D-158: the user may have just turned "keep downloaded files" on
  allowlist = null; // the user usually grants a site just after confirming it in the app: the cached list predates it
  void loadAllowlist().then(injectOpenTabs);
});

// ── B5.4 executor: server `do` frames (CONTRACT.md §4) ─────────────────────────────────────────────────────
// One act at a time, in arrival order. The value (TYPE/SELECT) and file bytes live only in locals of one
// runDo() call and the one tabs.sendMessage to the page; never stored, never logged (R2, docs/11 §2).

const VALUE_TTL_MS = 30_000;
const WAIT_DEFAULT_MS = 1000;
const FILE_MAX = 10 * 1024 * 1024;
const EXT: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/json": "json",
  "application/xml": "xml",
  "text/xml": "xml",
  "application/zip": "zip",
  "text/csv": "csv", // feature #8: stored downloads
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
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
  status: z.int().min(100).max(599).optional(),
  raw_doc: z.literal(true).optional().catch(undefined),
});

/** `prefer` when it is still an allowlisted tab, else the allowlisted tab used last (the active one). */
// shortcut: the run tab is the last-used allowlisted tab, kept in memory and re-picked after a worker restart — upgrade: the app names the tab with the run, or the side panel pins it
async function pickTab(prefer: number | undefined): Promise<number | undefined> {
  const hosts = await loadAllowlist();
  if (hosts.length === 0) return undefined;
  // The run's own tab while it still loads (a new tab's URL is empty until it commits; tabs.query by URL misses it):
  // keep it. Falling back to "the allowed tab used last" here moved a new run onto another site's tab.
  const own = prefer === undefined ? null : await chrome.tabs.get(prefer).catch(() => null);
  if (own && isAllowedUrl(own.pendingUrl ?? own.url, hosts)) return prefer;
  const tabs = (await chrome.tabs.query({ url: hosts.map(originPattern) })).filter(
    (t) => t.id !== undefined && isAllowedUrl(t.url, hosts),
  );
  return (tabs.find((t) => t.id === prefer) ?? tabs.sort((a, b) => b.lastAccessed - a.lastAccessed)[0])?.id;
}

/** Run tab: in memory, mirrored in the run view (storage.session) so a worker restart keeps the same tab. */
let runTabId: number | undefined;

/**
 * X13 (D-99): the run tab still exists but is on a host outside the allow-list (a sign-in or payment page the site
 * sent it to). Returns that host ("" when the browser hides the URL), or undefined when the tab is not away (on or
 * loading toward an allowed host, closed, or no run tab). Host only: never a path, query or page content.
 */
async function awayHost(tabId: number | undefined): Promise<string | undefined> {
  if (tabId === undefined) return undefined;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return undefined;
  const url = tab.pendingUrl ?? tab.url; // a tab still loading counts by where it goes
  if (url && URL.canParse(url) && (await allowedWithRefetch(url, loadAllowlist, () => { allowlist = null; }, isAllowedUrl)).ok) return undefined; // fix allow-loop: a miss refetches once
  if (!url || !URL.canParse(url)) return "";
  const u = new URL(url);
  if (u.origin === APP_ORIGIN) return undefined; // the app itself is never the run tab (pickTab drops it)
  const host = u.hostname.toLowerCase();
  return /^https?:$/.test(u.protocol) && /^[a-z0-9.-]{1,253}$/.test(host) ? host : "";
}

/** The run tab the run remembers (memory, else the run view), whether or not it is on an allowed host now. */
async function rememberedTab(): Promise<number | undefined> {
  const v = await getRunView();
  const s = await getSession();
  return runTabId ?? (v && v.runId === s.runId ? v.tabId : undefined);
}

async function findRunTab(): Promise<number | undefined> {
  const v = await getRunView();
  const s = await getSession();
  // CORE2-5 A4: a pinned run acts only in its pinned tab: closed, or away from the allowed sites = no tab (never re-picked).
  if (v?.pinned && v.runId === s.runId && v.tabId !== undefined) {
    if ((await awayHost(v.tabId)) !== undefined) return undefined;
    const tab = await chrome.tabs.get(v.tabId).catch(() => null);
    const hosts = await loadAllowlist();
    runTabId = pinnedTab(v.tabId, tab ? { id: tab.id, url: tab.pendingUrl ?? tab.url } : null, (u) => isAllowedUrl(u, hosts), v.pinOrigin);
    return runTabId;
  }
  const prefer = runTabId ?? (v && v.runId === s.runId ? v.tabId : undefined);
  // X13: the run tab left the allowed sites (sign-in, payment): keep it, never switch to another allowed tab.
  if ((await awayHost(prefer)) !== undefined) return undefined;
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
function route(tabId: number, act: RunAct, epoch: number | undefined): { frameId: number; act: RunAct; epoch: number | undefined } | undefined {
  const id = act.target_id;
  const part = id === undefined || page?.tabId !== tabId || page.epoch !== epoch
    ? undefined
    : page.parts.find((p) => id >= p.start && id < p.start + p.count);
  if (!part || id === undefined) return { frameId: 0, act, epoch };
  // Live run 4: a DRAG's drop place must be in the same frame as the item (one page's events): another frame is refused.
  if (act.to_id !== undefined && !(act.to_id >= part.start && act.to_id < part.start + part.count)) return undefined;
  return { frameId: part.frameId, act: { ...act, target_id: id - part.start, ...(act.to_id !== undefined ? { to_id: act.to_id - part.start } : {}) }, epoch: part.epoch };
}

const GUARDED_OPS = new Set<string>(["CLICK", "TYPE", "SELECT", "UPLOAD", "DRAG"]);

async function perform(tabId: number, runId: string, act: RunAct, x: DoExtra, deadline: number): Promise<ExecFailure | undefined> {
  if (act.op === "WAIT") return (await workerAbort.wait(x.wait_ms ?? WAIT_DEFAULT_MS)) === "aborted" ? "aborted" : undefined; // J6
  // R1 on the whole page: a frame's own scan cannot see a gate signal in another frame (an OTP box in an iframe
  // makes the top frame's "Verify" a gate control), so the worker checks the merged snapshot too.
  if (GUARDED_OPS.has(act.op) && act.target_id !== undefined && page?.tabId === tabId && page.epoch === x.epoch && page.scan.controls.has(act.target_id))
    return "gate";
  // Live run 4: nothing is dropped onto a gate control either (R1).
  if (act.op === "DRAG" && act.to_id !== undefined && page?.tabId === tabId && page.epoch === x.epoch && page.scan.controls.has(act.to_id)) return "gate";
  const to = route(tabId, act, x.epoch);
  if (!to) return "invalid_act";
  let file: ExecRequest["file"];
  if (act.op === "UPLOAD") {
    file = act.file ? await fetchFile(runId, act.file) : undefined;
    if (!file) return "file_unavailable";
  }
  // D-dialog1: a click / a search Enter is FINORCH's own act: a site box in the next seconds is its own. The debugger is
  // attached first (no input) so the box is heard even when the act goes by synthetic events.
  if (act.op === "CLICK" || (act.op === "TYPE" && act.submit)) {
    dialogs.acted(tabId);
    await cdp.watch(tabId, { held: false, isHeld: () => gateOpen || humanHeld() });
  }
  const req: ExecRequest = { type: "do", act: to.act, epoch: to.epoch, value: x.value, deadline, file };
  x.value = undefined;
  file = undefined;
  const before = await chrome.tabs.get(tabId).catch(() => null);
  try {
    const r = zExecReply.safeParse(await chrome.tabs.sendMessage(tabId, req, { frameId: to.frameId }));
    return !r.success ? "no_page" : r.data.ok ? undefined : (r.data.failure as ExecFailure);
  } catch (e) {
    // Live run 12 (article-open-l3): a search Enter navigated before the reply got out. The act landed: the snapshot decides.
    if (landedThenLeft(e, before, await chrome.tabs.get(tabId).catch(() => null))) return undefined;
    return "no_page"; // no content script in the tab (page loading, not injected)
  } finally {
    req.value = undefined;
    req.file = undefined;
  }
}

/** D-rev20: true when the run view of `runId` is pinned to a tab (the server's runs.tab_id). */
const pinnedNow = (view: RunView | null | undefined, runId: string) => !!view?.pinned && view.runId === runId;

/** FX5.3 OPEN: guard, then navigate the run tab (or open one). The snapshot after it is taken by runDo. */
async function performOpen(runId: string, act: RunAct, tabId: number | undefined, pinned = false, back = false): Promise<{ failure?: ExecFailure; tabId?: number }> {
  const c = await checkUrl(act.url ?? "");
  if (!c.ok) return { failure: c.failure, tabId };
  const opened = await openUrl(c.url, tabId, pinned, back);
  if (opened === undefined) return { failure: "no_page", tabId };
  await setRunTab(runId, opened);
  return { tabId: opened };
}

/** One frame's part of a merged snapshot: its ids are `start .. start + count - 1`, valid for its own `epoch`. */
interface Part { frameId: number; epoch: number; start: number; count: number }
interface Taken { snapshot: Snapshot; epoch: number; parts: Part[]; acted: number | undefined; status?: number; rawDoc?: true }
type FrameShot = { frameId: number; snapshot: Snapshot; epoch: number; acted?: number; status?: number; rawDoc?: true };

async function frameShot(tabId: number, frameId: number, staticSet: string[], pageSig: string | undefined): Promise<FrameShot | null> {
  try {
    const msg = { type: "snapshot", staticSet, page_sig: pageSig, settle: true };
    const r = zSnapshotReply.safeParse(await chrome.tabs.sendMessage(tabId, msg, { frameId }));
    return r.success ? { frameId, snapshot: r.data.snapshot as unknown as Snapshot, epoch: r.data.epoch, acted: r.data.acted_id, ...(r.data.status !== undefined ? { status: r.data.status } : {}), ...(r.data.raw_doc ? { rawDoc: true as const } : {}) } : null;
  } catch {
    return null; // a child frame that navigated away or never answered is left out
  }
}

/** B3: the tab's own events decide (tabs.onUpdated), not a 300 ms sleep + 200 ms polls; bounds in tab-ready.ts. */
function waitLoaded(tabId: number): Promise<chrome.tabs.Tab | null> {
  return waitTabReady<chrome.tabs.Tab>({
    get: () => chrome.tabs.get(tabId).catch(() => null),
    listen: (cb) => {
      const on = (id: number, info: { status?: string }) => { if (id === tabId) cb(info.status); };
      chrome.tabs.onUpdated.addListener(on);
      return () => chrome.tabs.onUpdated.removeListener(on);
    },
    timer: (fn, ms) => {
      const t = setTimeout(fn, ms);
      return () => clearTimeout(t);
    },
  });
}

/**
 * Wait for the tab to settle, (re)inject the content script and take a snapshot: one per frame, merged with
 * frame-scoped ids. null when not possible. `epoch` = the top frame's epoch (bumped on every snapshot).
 * Never during a gate (FX7.1): callers check first.
 */
async function snapshotTab(tabId: number, x: DoExtra | null): Promise<Taken | null> {
  // FAST-LEARN C9: the allow-list is read while the page loads (two independent waits at once).
  const [tab, hosts] = await Promise.all([waitLoaded(tabId), loadAllowlist()]);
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
  const status = shots[0]!.status; // the top frame (frames[0] is 0): the main document
  const rawDoc = shots[0]!.rawDoc; // live run 5: the top frame is a JSON / text document (nothing more will load)
return { snapshot: merged.snapshot, epoch: shots[0]!.epoch, parts, acted, ...(status !== undefined ? { status } : {}), ...(rawDoc ? { rawDoc } : {}) };
}

/** FX5.3 expect-check data from the before snapshot (the one the act ran on) and the after snapshot. Value-free. */
function expectCheck(before: Snapshot | undefined, beforeEpoch: number | undefined, act: RunAct | undefined, after: Taken): Check {
  const errs = (s: Snapshot | undefined) => (s?.els ?? []).filter((e) => e.role === "error");
  const was = new Set(errs(before).map((e) => e.label ?? ""));
  const now = errs(after.snapshot);
  const tb = before && act?.target_id !== undefined ? before.els[act.target_id] : undefined;
  const ta = after.acted === undefined ? undefined : after.snapshot.els[after.acted];
  const check: Check = {
    before_epoch: before && beforeEpoch !== undefined ? beforeEpoch : null,
    page_changed: !before || before.page_sig !== after.snapshot.page_sig,
    url_changed: !before || before.url_path !== after.snapshot.url_path,
    target_after: after.acted ?? null,
    errors_before: errs(before).length,
    errors_after: now.length,
    new_error: now.some((e) => !was.has(e.label ?? "")) || ta?.state === "error",
  };
  if (tb?.state) check.state_before = tb.state;
  if (ta?.state) check.state_after = ta.state;
  return check;
}

/** D-dialog1: the site boxes noted for `tabId` since the last result, as the frame's extra field (absent when none). */
function dialogsOf(tabId: number): { dialogs?: SiteDialog[] } {
  const list = dialogs.take(tabId);
  return list ? { dialogs: list } : {};
}

/** Why no act may run now (FX7.1 gate, FX5.5 human step, pause, take over), or undefined. */
async function heldBy(v: RunView | undefined): Promise<ExecFailure | undefined> {
  if (gateOpen || (await getGate()) !== undefined) return "gate"; // R1 (storage.session survives worker sleep)
  if (v?.phase === "stuck") return "human_step";
  if (v?.phase === "paused") return "paused";
  if (v?.phase === "taken_over") return "taken_over";
  return undefined;
}

/** Run one `do`, then send `result` (+ expect-check data) and, unless no snapshot may or can be taken, a fresh `snapshot`. */
async function runDo(frame: DoFrame, x: DoExtra | null, deadline: number): Promise<void> {
  const t0 = performance.now(); // B3 (monotonic: a wall-clock step must not give a negative ms): ms per act (act + wait for the page to be ready), sent with the result
  workerAbort.reset(); // M12 J6: an abort from before this act does not count
  const act = zRunAct.safeParse(frame.act);
  const view = await getRunView();
  const mode: RunMode | undefined = view?.runId === frame.run_id ? view.mode : undefined;
  // FX7.1: while a gate, a human step, a pause or a take over is open, nothing runs and NO snapshot is taken or sent.
  const held = await heldBy(view);
  if (held) {
    if (x) x.value = undefined;
    send({ t: "result", ok: false, failure: held });
    return;
  }
  let tabId = await findRunTab();
  if (teach && teach.tabId === tabId) tabId = undefined; // never act on a tab that is being recorded
  // R11 backstop (the server is the first line): a prepare run only snapshots. v2.1 start: mode from the sheet, unknown fails closed.
  const sheet = mode === undefined ? await loadRunSheet(frame.run_id) : null;
  const prepare = mode === "prepare" || mode === "demo" || (mode === undefined && (sheet === null || sheet.mode === PREPARE_CHECK));
  let failure: ExecFailure | undefined;
  const before = page?.tabId === tabId && page?.epoch === x?.epoch ? page?.snapshot : undefined;
  // Panel 6: after a hand back, only an act made on the fresh look runs (else `stale_target` + a fresh snapshot).
  const hb = await getHandBack();
  const look = actGate({ held: undefined, handBack: hb, runId: frame.run_id, act: act.success ? act.data : undefined, x });
  if (look.run && look.next !== hb) await setHandBack(look.next);
  if (!act.success || !x) failure = "invalid_act";
  else if (prepare && act.data.op !== "WAIT") failure = "invalid_act";
  else if (!look.run) failure = "stale_target";
  else if (tabId === undefined && (pinnedNow(view, frame.run_id) || act.data.op !== "OPEN" || x.back)) {
    // X13: the run tab is on an outside page: nothing runs and nothing is snapshotted there; the server waits.
    // D-rev20 (review 2): a pinned run with no tab never opens or picks another one: `tab_gone` (the server holds it).
    const had = await rememberedTab();
    const away = await awayHost(had);
    if (x) x.value = undefined;
    const why = noTabFailure({ pinned: pinnedNow(view, frame.run_id), away, open: act.data.op === "OPEN", hadTab: had !== undefined, back: x.back === true });
    if (why === "away") return void send({ t: "result", ok: false, failure: "away", ...(away ? { host: away } : {}) });
    if (why === "tab_gone") return void send({ t: "result", ok: false, failure: "tab_gone" });
    // Run 4: the server's OPEN `back`: the run's own act led its tab off the site; that same tab goes back (never another one).
    if (why === null && x.back && had !== undefined && act.data.op === "OPEN") ({ failure, tabId } = await performOpen(frame.run_id, act.data, had, true, true));
    else failure = "no_page";
  }
  else if (act.data.op === "OPEN") ({ failure, tabId } = await performOpen(frame.run_id, act.data, tabId, pinnedNow(view, frame.run_id)));
  else if (tabId !== undefined) {
    lastStep = x.step_id ?? lastStep;
    // D-dialog1: a site prompt (it asks for typed text) freezes the page, so the act cannot finish: the user answers it.
    const asked = dialogs.prompted(tabId);
    const done = await Promise.race([perform(tabId, frame.run_id, act.data, x, deadline).then((f) => ({ f })), asked.done]);
    asked.cancel();
    if (done === "prompt") {
      x.value = undefined;
      return void send({ t: "result", ok: false, failure: "dialog", ...dialogsOf(tabId) }); // no snapshot: the page is frozen
    }
    failure = done.f;
    // The executor refused a gate control and no gate is open (a fill-first page, or a guarded control on a page
    // without a gate): hand over now, before the result, so the server and the panel show the same gate (R1).
    // The gate kind is the refused control's own (a declaration page's Save is SUBMIT), else the page's first gate.
    if (failure === "gate") {
      const id = act.data.target_id;
      const kind = (id === undefined ? undefined : page?.scan.controls.get(id)) ?? page?.scan.gates[0]?.kind;
      // D-core3-a1-2: the worker's scan knows no gate behind this refusal: never invent a local BLOCKED gate (a
      // refusal on a content element once held the whole run). Report the refusal and let the server decide.
      if (kind === undefined) return void send({ t: "result", ok: false, failure });
      await openGate(frame.run_id, [kind], lastStep, true);
      send({ t: "result", ok: false, failure, gate_kind: kind }); // FX7.1: the gate is open, no snapshot
      return;
    }
  }
  if (x) x.value = undefined;
  // M12 J6: the user stopped this step: no snapshot; the server asks for a fresh look with the user's guidance.
  if (failure === "aborted") return void send({ t: "result", ok: false, failure });
  // An OPEN refused by the guard did not touch the page: no snapshot needed, the server sees the reason.
  if (failure?.startsWith("open_")) return void send({ t: "result", ok: false, failure, ...(failure === "open_not_allowed" && refusedOnVer ? { ver: refusedOnVer } : {}) });
  const snap = tabId === undefined ? null : await snapshotTab(tabId, x);
  if (!snap || tabId === undefined) {
    // X13: the act (an OPEN, a click on "sign in") sent the tab to a host outside the allow-list.
    const away = await awayHost(tabId ?? (await rememberedTab()));
    if (away !== undefined) return void send({ t: "result", ok: false, failure: "away", ...(away ? { host: away } : {}) });
    // Live run 10 (weather): with its time, so the server log shows a look that failed (it showed nothing before).
    send({ t: "result", ok: false, failure: tabId === undefined ? "no_page" : "snapshot_failed", ms: clampMs(performance.now() - t0) });
    return;
  }
  const check = expectCheck(before, x?.epoch, act.success ? act.data : undefined, snap);
  const ms = clampMs(performance.now() - t0);
  const dl = dialogsOf(tabId); // D-dialog1: the boxes this act opened (kind, who, length)
  send(failure ? { t: "result", ok: false, failure, check, ms, ...dl } : { t: "result", ok: true, check, ms, ...dl });
  await afterSnapshot(frame.run_id, tabId, snap, x, act.success && act.data.op === "WAIT" && !failure, sheet);
}

/** Send the snapshot, remember it, run the gate detector on it, and fire the receipt moment. */
async function afterSnapshot(runId: string, tabId: number, snap: Taken, x: DoExtra | null, polled: boolean, sheet: Sheet | null): Promise<void> {
  // Panel 5 / 6: this snapshot is a tab read: the checklist may tick after it, and it is the fresh look after a hand back.
  void updateBar((b) => onTabCheck(b, runId, Date.now()));
  const hb = await getHandBack();
  const armed = lookSent(hb, runId, snap.epoch, snap.snapshot.page_sig);
  if (armed !== hb) await setHandBack(armed);
  // X12: the top frame's host (the tab URL), so the server can spot a new site. A host only, never a path or query.
  const url = (await chrome.tabs.get(tabId).catch(() => null))?.url;
  const host = url && URL.canParse(url) ? new URL(url).host.toLowerCase() : undefined;
  // CORE2-5 A4: the tab id too: the server pins the run to the tab of its first snapshot (runs.tab_id).
  // Q6: a masked screenshot only when the server asked for this very page (quality mode).
  // Gate first (R4): the gate scan runs before any capture; a gate page or a fill-first page is never photographed.
  const scan = scanGates(snap.snapshot);
  // Live run 8: the screenshot has a time bound (SHOT_WAIT_MS); past it the snapshot goes alone and the mask is taken off.
  const shot = x?.shot_ids && x.shot_sig === snap.snapshot.page_sig && shotAllowed(scan)
    ? await inTime(visionShot(tabId, snap, x.shot_ids), SHOT_WAIT_MS, () => void maskAsk(tabId, { type: "mask", op: "off" }))
    : undefined;
  // M5: a frame over the server's WebSocket limit would close the socket (1009); the shot is dropped, the snapshot goes alone.
  send(withinFrameLimit({ t: "snapshot" as const, snapshot: { ...snap.snapshot }, epoch: snap.epoch, tab_id: tabId, ...(snap.status !== undefined ? { status: snap.status } : {}), ...(snap.rawDoc ? { raw_doc: true as const } : {}), ...(host && /^[a-z0-9.-]+(:[0-9]{1,5})?$/.test(host) ? { host } : {}), ...(shot ? { shot } : {}) }));
  const shown = snap.snapshot;
  // Gate rules over the merged snapshot (all frames): an OTP box in an iframe is a gate of the page.
  page = { tabId, snapshot: shown, epoch: snap.epoch, parts: snap.parts, scan };
  await notePortalWork(shown, polled);
  if (sheet?.mode === PREPARE_CHECK || (await getRunView())?.mode === "prepare") {
    const sh = sheet ?? (await loadRunSheet(runId));
    if (sh) await writeSheetState(runId, sh, shown);
  }
  // B5.5: a gate on the fresh page hands control to the human (R1). The snapshot comes from our own content script.
  // Not on a fill-first page (captcha + ordinary fields): code fills the other fields, the executor refuses the
  // captcha box and the form's buttons, and the gate opens on the server's `gate` frame or on such a refusal.
  const { fillFirst } = scan;
  // M12 J3 (D-cc2): in a training run a SUBMIT gate is the server's approve gate ("Click Submit on <site>?"): the
  // server opens it (or not, after "No, do this instead"). The executor still refuses every SUBMIT control (R4).
  const training = (await getRunView())?.mode === "training";
  const gates = training ? scan.gates.filter((g) => g.kind !== zHandoverKind.enum.SUBMIT) : scan.gates;
  if (gates[0] && !gateOpen && !fillFirst) await openGate(runId, gates.map((g) => g.kind), x?.step_id ?? lastStep, true);
  else if (!scan.gates[0] && receipt && !receiptTaken && shown.page_sig !== receipt.sig) {
    const step = receipt.step;
    receipt = undefined;
    receiptTaken = true;
    await capture(runId, zEvidenceKind.enum.receipt, step); // FX7.4: the receipt (result page / acknowledgement)
  }
}

/**
 * A fresh snapshot of the run tab with no act before it: after Continue (FX7.1), after a manual step (FX5.5), after
 * resume / skip, after a WebSocket start opened the tab. Nothing is sent while a gate / human step / pause is open.
 */
async function sendFresh(runId: string): Promise<void> {
  if ((await getSession()).runId !== runId || (await heldBy(await getRunView()))) return;
  const tabId = await findRunTab();
  const snap = tabId === undefined ? null : await snapshotTab(tabId, null);
  if (!snap || tabId === undefined) {
    const had = tabId ?? (await rememberedTab());
    const away = await awayHost(had);
    if (away !== undefined) return void send({ t: "result", ok: false, failure: "away", ...(away ? { host: away } : {}) });
    // D-rev23: no tab at all for a run that had one is a fact (`tab_gone`: the server holds it), not a slow page.
    if (tabId === undefined && had !== undefined) return void send({ t: "result", ok: false, failure: "tab_gone" });
    return void send({ t: "result", ok: false, failure: tabId === undefined ? "no_page" : "snapshot_failed" });
  }
  await afterSnapshot(runId, tabId, snap, null, false, null);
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
function handOver(kind: HandoverKind, snap: Snapshot, scan: GateScan): GateView["guard"] {
  if (scan.gates.some((g) => g.kind === kind)) return undefined;
  const ctl = snap.els.filter((e) => scan.controls.get(e.id) === kind);
  if (ctl.some((e) => e.role === "checkbox")) return "declaration";
  if (ctl.some((e) => e.role === "link" || e.role === "tab")) return "nav";
  return undefined;
}

/**
 * Open the gate (R1). FX7.4: when the page shows a final-submit gate, the one masked screenshot of the run is taken
 * first: never during a gate. A SUBMIT hand-over at a guarded control (declaration, "Proceed to Submit" link) is not
 * final submit: no screenshot, and Continue on it does not wait for a result page. `gateStep` = the recipe gate step
 * the server names on its `gate` frame: the receipt carries the final gate's step.
 */
async function openGate(runId: string, kinds: HandoverKind[], stepId: string | undefined, announce: boolean, gateStep?: string): Promise<void> {
  const kind = kinds[0]!;
  const p = page;
  if (p && kinds.some((k) => FINAL.has(k)) && p.scan.gates.some((g) => FINAL.has(g.kind))) {
    finalOpen = true;
    if (finalSig === undefined) {
      // FX7.4: one screenshot per run (the first final-submit page), not one per page.
      finalSig = p.snapshot.page_sig;
      finalStep = stepId;
      await capture(runId, zEvidenceKind.enum.screenshot, stepId);
    }
    if (gateStep) finalStep = gateStep;
  }
  gateOpen = true;
  void cdp.release(); // B1: a gate is held: no trusted input, and the bar goes
  if (announce) send({ t: "gate", gate: kind });
  await onGate(kind, p ? handOver(kind, p.snapshot, p.scan) : undefined);
  startAutoWatch(runId, kind); // M10 I5: LOGIN / OTP / CAPTCHA only; a no-op for other kinds
}

// ── Evidence (FX7.4, DECISIONS F-18): exactly two captures per run, uploaded and dropped ─────────────────────
// 1. Before final submit: the first SUBMIT/DSC/EVC gate of the run opens (detected or sent by the server); the
//    masked screenshot is captured just before it opens (kind `screenshot`).
// 2. The receipt: after Continue on that gate, the first snapshot without a gate whose page_sig differs (kind `receipt`).
// Never during a gate. Fail closed: no mask, no screenshot. The PNG lives only in locals until the POST ends.
// shortcut: evidence trigger state (screenshot taken, pending receipt) is worker memory, lost on a worker restart, so a restart can take a second screenshot — upgrade: keep the flags in storage.session
const FIELD_ROLES = new Set<string>(["textbox", "combobox", "file"]);
const FINAL = new Set<HandoverKind>([zHandoverKind.enum.SUBMIT, zHandoverKind.enum.DSC, zHandoverKind.enum.EVC]);
const zMaskReply = z.object({
  ok: z.boolean(),
  // Q6: the boxes drawn (viewport CSS px), the device pixel ratio, the snapshot ids covered, what has the focus.
  boxes: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).max(5000).optional(),
  dpr: z.number().optional(),
  ids: z.array(z.int().min(0)).optional(),
  focus: z.enum(["secret", "frame", "none"]).optional(),
  view: z.string().max(200).optional(),
});

/** Last snapshot sent to the server (all frames merged) with its frame parts and gate scan: acts are routed and
 * guarded by it, the mask covers its fields, checked against the page's epoch. */
let page: { tabId: number; snapshot: Snapshot; epoch: number; parts: Part[]; scan: GateScan } | undefined;
let lastStep: string | undefined;
let finalOpen = false;
let finalSig: string | undefined;
let finalStep: string | undefined;
let receipt: { sig: string; step: string | undefined } | undefined;
/** FX7.4: the receipt is captured once per run. */
let receiptTaken = false;
/** M13.2: saved step ids already offered for a thumbnail (taken or skipped): one try per step. */
// shortcut: the seen ids are worker memory, so a worker restart can try a step again (the server's one-per-step slot answers 409) — upgrade: keep them in storage.session
const thumbSeen = new Set<string>();

function resetEvidence(): void {
  thumbSeen.clear();
  lastFields = undefined;
  page = receipt = finalSig = finalStep = lastStep = undefined;
  receiptTaken = finalOpen = false;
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

async function mask(tabId: number, req: MaskRequest): Promise<boolean> {
  try {
    const r = zMaskReply.safeParse(await chrome.tabs.sendMessage(tabId, req, { frameId: 0 }));
    return r.success && r.data.ok;
  } catch {
    return false;
  }
}

const PNG_PREFIX = "data:image/png;base64,";
const JPEG_PREFIX = "data:image/jpeg;base64,";
/** Lean tab: JPEG quality of a model shot. */
const SHOT_JPEG_QUALITY = 60;

type MaskAnswer = z.infer<typeof zMaskReply>;
async function maskAsk(tabId: number, req: MaskRequest): Promise<MaskAnswer | null> {
  try {
    const r = zMaskReply.safeParse(await chrome.tabs.sendMessage(tabId, req, { frameId: 0 }));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/**
 * Q6 (D-vision): a masked screenshot for the server's models, only when the server asked (`shot_ids` on a look). Black
 * boxes over every input, frame, canvas and every element that holds a typed value (`ids`), no capture while a secret
 * field has the focus, boxes checked again after the capture (moved = capture again, then nothing), pixels checked black
 * in the image before it leaves. Any failure = no screenshot (the snapshot goes alone). The PNG lives in locals only.
 */
async function visionShot(tabId: number, snap: Taken, ids: number[]): Promise<Shot | undefined> {
  if (gateOpen || (await getGate()) !== undefined) return undefined;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.active || tab.status !== "complete" || !isAllowedUrl(tab.url, await loadAllowlist()) || !(await hasGrant(tab))) return undefined;
  let dpr = 1;
  let covered: number[] = [];
  let viewDrawn: string | null = null;
  let viewProbed: string | null = null;
  let drawnBoxes: Box[] = [];
  let bmp: ImageBitmap | undefined;
  let b64 = "";
  const io: VisionIo<ImageBitmap> = {
    focus: async () => (await maskAsk(tabId, { type: "mask", op: "focus" }))?.focus ?? "frame",
    draw: async () => {
      const r = await maskAsk(tabId, { type: "mask", op: "on", epoch: snap.epoch, ids, vision: true });
      if (!r?.ok || !r.boxes) return null;
      dpr = r.dpr ?? 1;
      covered = r.ids ?? [];
      viewDrawn = r.view ?? null;
      drawnBoxes = r.boxes as Box[];
      return r.boxes;
    },
    probe: async () => { const r = await maskAsk(tabId, { type: "mask", op: "probe", vision: true }); viewProbed = r?.view ?? null; return r?.ok ? r.boxes ?? null : null; },
    viewDrawn: () => viewDrawn,
    viewProbed: () => viewProbed,
    remove: async () => { await maskAsk(tabId, { type: "mask", op: "off" }); },
    capture: async () => {
      // Lean tab: a JPEG of the viewport (quality ~60, longest edge <= SHOT_JPEG_MAX_EDGE), not a full-size PNG: much less
      // to encode, hold and send. The bitmap that is checked black is decoded FROM the bytes that leave (after the last
      // encode), so what was verified is what is sent.
      const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: SHOT_JPEG_QUALITY }).catch(() => "");
      if (!url.startsWith(JPEG_PREFIX)) return null;
      const first = await createImageBitmap(await (await fetch(url)).blob()).catch(() => undefined);
      if (!first) return null;
      // L-a: a high-DPI window gives a big picture. Scale to the longest edge; the pixel ratio is scaled the same way, so the
      // boxes (CSS px) still land on the same pixels. The picture ALWAYS goes through the canvas: the mask boxes are painted
      // black on it (by construction), it is encoded once, and the bitmap that is checked is decoded from the encoded bytes.
      const sc = scaledShot(first.width, first.height, dpr, SHOT_JPEG_MAX_EDGE);
      let blob: Blob;
      let full: ImageBitmap;
      try {
        const c = new OffscreenCanvas(sc.w, sc.h);
        const g = c.getContext("2d");
        if (!g) throw new Error("canvas");
        g.imageSmoothingEnabled = true;
        g.drawImage(first, 0, 0, sc.w, sc.h);
        paintBoxes(g, drawnBoxes, sc.dpr);
        blob = await c.convertToBlob({ type: "image/jpeg", quality: SHOT_JPEG_QUALITY / 100 });
        full = await createImageBitmap(blob);
        dpr = sc.dpr;
      } catch {
        return null; // fail closed: no shot
      } finally {
        first.close();
      }
      b64 = toB64(await blob.arrayBuffer());
      if (b64.length > SHOT_JPEG_MAX_CHARS) { full.close(); b64 = ""; return null; } // over the cap: no shot
      bmp?.close(); // a retry after "moved": the first picture is dropped
      bmp = full;
      return bmp;
    },
    verify: async (img, boxes) => {
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext("2d");
      if (!g) return false;
      g.drawImage(img, 0, 0);
      return verifyBlack(g.getImageData(0, 0, img.width, img.height).data, img.width, img.height, boxes, dpr, JPEG_BLACK).ok;
    },
  };
  const r = await captureMasked(io).catch(() => ({ ok: false as const, reason: "capture_failed" as const }));
  const done = r.ok && bmp ? { w: bmp.width, h: bmp.height, rects: r.boxes.map((b) => [...b] as [number, number, number, number]) } : undefined;
  bmp?.close();
  if (!done) { b64 = ""; return undefined; }
  // A frame's elements are covered by the frame's own box: every id past the top frame counts as covered.
  const top = snap.parts.find((x) => x.frameId === 0)?.count ?? snap.snapshot.els.length;
  const all = new Set<number>(covered);
  for (let i = top; i < snap.snapshot.els.length; i++) all.add(i);
  const out: Shot = { png: b64, fmt: "jpeg", w: done.w, h: done.h, dpr, rects: done.rects, masked_ids: [...all], epoch: snap.epoch, page_sig: snap.snapshot.page_sig };
  b64 = "";
  return out;
}

/** Mask, wait for paint (the page does), capture, unmask, check nothing moved, upload, drop. `quiet` (a step
 * thumbnail, M13.2): a lost image is not counted or reported, there is just no thumbnail (still fail closed). */
async function capture(runId: string, kind: z.infer<typeof zEvidenceKind>, stepId: string | undefined, quiet = false): Promise<void> {
  const p = page;
  if (!p || gateOpen || (await getGate()) !== undefined) return;
  const lost = async (reason: EvidenceMissing["reason"]) => {
    if (!quiet) await noEvidence(runId, kind, stepId, reason);
  };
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

// ── D-158 (P5b): files the site downloads, kept as evidence (CONTRACT.md §10) ─────────────────────────────

/** Grant window for the optional `downloads` permission; resolves when the user closes it (or after 2 minutes). */
async function askDownloads(): Promise<"closed" | "no_window"> {
  const w = await chrome.windows.create({ url: chrome.runtime.getURL("grant.html"), type: "popup", width: 420, height: 300, focused: true }).catch(() => null);
  const id = w?.id;
  if (id === undefined) return "no_window";
  return new Promise((resolve) => {
    // The app waits for this reply: an extension API call every 20 s keeps the worker (and the reply channel) alive
    // past the 30 s idle stop while the user reads the browser's prompt.
    const alive = setInterval(() => void chrome.runtime.getPlatformInfo().catch(() => undefined), 20_000);
    const done = () => {
      chrome.windows.onRemoved.removeListener(onRemoved);
      clearTimeout(timer);
      clearInterval(alive);
      resolve("closed");
    };
    const onRemoved = (closed: number) => { if (closed === id) done(); };
    const timer = setTimeout(() => { void chrome.windows.remove(id).catch(() => undefined); done(); }, 120_000);
    chrome.windows.onRemoved.addListener(onRemoved);
  });
}

const downloadCreated = (item: chrome.downloads.DownloadItem) => void onDownloadCreated(item);
const downloadChanged = (delta: chrome.downloads.DownloadDelta) => void onDownloadChanged(delta);
/**
 * chrome.downloads exists only while the user has granted it. Called at the top level (a worker that wakes for a
 * download event must have its listeners added in the first turn) and again when a permission is added. The same
 * two functions are added at most once (hasListener): an off/on toggle must not handle each download twice.
 */
function watchDownloads(): void {
  if (!chrome.downloads) return;
  if (!chrome.downloads.onCreated.hasListener(downloadCreated)) chrome.downloads.onCreated.addListener(downloadCreated);
  if (!chrome.downloads.onChanged.hasListener(downloadChanged)) chrome.downloads.onChanged.addListener(downloadChanged);
}
watchDownloads();

/** One read-modify-write of the pending list at a time. */
const pendingLock = serial();
async function pendingDownloads(): Promise<Pending> {
  const got = (await chrome.storage.session.get(PENDING_KEY))[PENDING_KEY] as Pending | undefined;
  return got && typeof got === "object" ? got : {};
}

/** The run tab's top-frame URL while a run is active and the tab is on an allowed site; else undefined. */
async function runTabUrl(): Promise<{ tabId: number; url: URL } | undefined> {
  const s = await getSession();
  if (!s.runId) return undefined;
  const tabId = await rememberedTab();
  const tab = tabId === undefined ? null : await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.url || tabId === undefined || !isAllowedUrl(tab.url, await loadAllowlist())) return undefined;
  return { tabId, url: new URL(tab.url) };
}

/** The tab noted with a download, only while it is still on the same origin and an allowed site. */
async function notedTab(p: Pending[string]): Promise<{ tabId: number; url: URL } | undefined> {
  if (p.tabId === undefined || !p.origin) return undefined;
  const tab = await chrome.tabs.get(p.tabId).catch(() => null);
  if (!tab?.url || !isAllowedUrl(tab.url, await loadAllowlist())) return undefined;
  const url = new URL(tab.url);
  return url.origin === p.origin ? { tabId: p.tabId, url } : undefined;
}

/** A download started: note it with the run and the step in hand now, when it came from the run's site. */
async function onDownloadCreated(item: chrome.downloads.DownloadItem): Promise<void> {
  const s = await getSession();
  const tab = await runTabUrl();
  if (!s.runId || !tab || !belongsToRun(item, tab.url.hostname)) return;
  const runId = s.runId;
  const entry = { runId, tabId: tab.tabId, origin: tab.url.origin, ...(lastStep ? { stepId: lastStep } : {}) };
  await pendingLock(async () => {
    const pending = await pendingDownloads();
    pending[String(item.id)] = entry;
    await chrome.storage.session.set({ [PENDING_KEY]: pending });
  });
}

/**
 * A noted download finished (or failed): read it, check it and upload it, or note why it was skipped. Not tied to
 * the run still being active here: the receipt often lands just after the run is done; the server decides (2 min grace).
 */
async function onDownloadChanged(delta: chrome.downloads.DownloadDelta): Promise<void> {
  const state = delta.state?.current;
  if (state !== "complete" && state !== "interrupted") return;
  const p = await pendingLock(async () => {
    const pending = await pendingDownloads();
    const got = pending[String(delta.id)];
    if (!got) return undefined;
    delete pending[String(delta.id)];
    await chrome.storage.session.set({ [PENDING_KEY]: pending });
    return got;
  });
  if (!p || state !== "complete") return;
  const [item] = await chrome.downloads.search({ id: delta.id }).catch(() => [] as chrome.downloads.DownloadItem[]);
  if (!item) return;
  const tab = await notedTab(p);
  const plan = await planDownload(item as DownloadInfo, p.stepId, () => readDownload(item.finalUrl || item.url, tab));
  const route = `/api/extension/runs/${encodeURIComponent(p.runId)}`;
  const note = (reason: EvidenceMissing["reason"]) => {
    const body: EvidenceMissing = { kind: "download", reason, ...(p.stepId ? { step_id: p.stepId } : {}) };
    void authFetch(`${route}/evidence/missing`, "POST", { body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  };
  if (!plan.upload) return note(plan.skip);
  // shortcut: one upload attempt, no retry (as the screenshot) — upgrade: retry with backoff while the run is active
  const res = await authFetch(`${route}/evidence/download`, "POST", { body: plan.bytes, headers: plan.headers });
  plan.bytes.fill(0);
  if (!res?.ok && res?.status !== 409 && res?.status !== 410) note("upload_failed");
}

/**
 * Read the finished file again (an extension cannot open the Downloads folder): a data: URL is decoded; a URL of the
 * run tab's own origin (or a blob: the page made) is fetched inside the run tab's top frame with the page's cookies;
 * an https URL of another allowed site is fetched from the worker with cookies (never any other host, never the app).
 * At most DOWNLOAD_MAX_BYTES is held. null when it cannot be read.
 */
// shortcut: the file is fetched again by GET, so a download that only a POST gives (a form reply) is skipped as `file_unread` — upgrade: chrome.debugger Fetch.getResponseBody on the run tab, or a page hook on the form's response
async function readDownload(url: string, tab: { tabId: number; url: URL } | undefined): Promise<Uint8Array<ArrayBuffer> | null> {
  const hosts = await loadAllowlist();
  const way = readWay(url, tab?.url.origin, (u) => isAllowedUrl(u, hosts));
  if (way === "data") return decodeDataUrl(url);
  if (way === "worker") {
    const res = await fetch(url, { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(30_000) }).catch(() => null);
    return readCapped(res, DOWNLOAD_MAX_BYTES);
  }
  if (way !== "page" || !tab) return null;
  const [r] = await chrome.scripting.executeScript({
    target: { tabId: tab.tabId, frameIds: [0] },
    args: [url, DOWNLOAD_MAX_BYTES],
    func: async (u: string, max: number) => {
      try {
        const res = await fetch(u, { credentials: "include", cache: "no-store" });
        if (!res.ok || Number(res.headers.get("content-length")) > max) return null;
        const b = new Uint8Array(await res.arrayBuffer());
        if (b.length > max) return null;
        let bin = "";
        for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
        return btoa(bin);
      } catch {
        return null;
      }
    },
  }).catch(() => [] as chrome.scripting.InjectionResult<string | null>[]);
  return typeof r?.result === "string" ? fromB64(r.result) : null;
}

// ── server frames ──────────────────────────────────────────────────────────────────────────────────────────

let doQueue: Promise<void> = Promise.resolve();
/** Run `job` after the act in flight (one page action or snapshot at a time). */
function queued(job: () => Promise<void>): Promise<void> {
  doQueue = doQueue.then(job).catch(() => undefined).then(syncEvidence);
  return doQueue;
}

setFrameHandler((msg, raw) => {
  if (msg.t === "gate") {
    // Queued behind the act in flight, so a final-submit gate is captured (moment 2) before it opens.
    const { run_id, gate, step_id, gate_id, approve, draft } = msg;
    void queued(async () => {
      await stopStuckRecorder(); // a gate wins over a human step
      await updateRunView(run_id, (v) => (v.phase === "stuck" ? { ...v, phase: "running", stuck: undefined } : v));
      await openGate(run_id, [gate], step_id ?? lastStep, false, step_id);
      if (approve && gate_id) await setGateApprove(gate, gate_id); // D-core2-2d: the panel's button is [Yes]
      else if (draft) await setGateDraft(gate); // panel spec 4: the chat's draft card sends; the panel has no send button
    });
    return;
  }
  if (msg.t === "start") return void queued(() => onStartFrame(msg));
  // Fix allow-loop: the server confirmed a site rule during the run (free-mode auto-allow, a card): read the list again now.
  if (msg.t === "allowlist_changed") {
    allowlist = null;
    void loadAllowlist().catch(() => undefined); // loadAllowlist injects the open tabs itself
    return;
  }
  // Never-stuck: the server says a fact this worker keeps a copy of changed (or a refusal used an old copy). Queued, so
  // it is applied before the act the server sends after it.
  if (msg.t === "state_changed") {
    const { run_id, facts, phase } = msg;
    void queued(async () => {
      if (facts.includes("allowlist")) {
        allowlist = null;
        await loadAllowlist();
      }
      if (facts.includes("phase") && phase === "running") {
        const v = await getRunView();
        if (v?.runId !== run_id || v.phase === "running") return;
        // The owner's own pause / take over a moment ago wins: this "running" may have crossed it on the wire. If the
        // server did not take the pause, its next refusal check sends this again after the grace.
        if ((v.phase === "paused" || v.phase === "taken_over") && Date.now() - ownerHeldAt < OWNER_HOLD_GRACE_MS) return;
        if (v.phase === "stuck") {
          await stopStuckRecorder();
          await chrome.storage.session.remove(STUCK_STEP_KEY);
        }
        if (v.phase === "taken_over") await setHandBack(handBack(run_id)); // panel 6: handed back in the app
        await updateRunView(run_id, (r) => ({ ...r, phase: "running", stuck: undefined }));
      }
    });
    return;
  }
  // M12 J6: not queued: it must reach the act that is running now (the queue waits for it).
  if (msg.t === "abort_step") return void abortStep(msg.run_id);
  if (msg.t === "approve_click") return void queued(() => onApproveClick(msg));
  // Feature #7: data extraction (scan / read / next) in the run tab's top frame. Queued: one page action at a time.
  if (msg.t === "extract") {
    return void queued(() => relayExtract(msg, {
      findTab: findRunTab,
      // Panel 6: a next-page click is an act: refused while the user has control, as while a gate is open.
      gateOpen: async () => (await getGate()) !== undefined || (msg.op === "next" && !!controlRefusal(await getRunView(), msg.run_id, "extract_next")),
      ask: (tabId, m) => chrome.tabs.sendMessage(tabId, m, { frameId: 0 }),
      send: (frame) => void send(frame),
    }));
  }
  if (msg.t === "secret_fill") {
    // The value is a top-level extra (as in `do`): taken out of the raw frame at once, used once, dropped.
    const value = typeof raw.value === "string" && raw.value.length > 0 && raw.value.length <= 4096 ? raw.value : undefined;
    delete raw.value;
    const deadline = Date.now() + Math.min(msg.value_ttl_ms ?? VALUE_TTL_MS, VALUE_TTL_MS);
    const box = { value };
    void queued(() => onSecretFill(msg, box, deadline)).finally(() => { box.value = undefined; });
    return;
  }
  if (msg.t === "user_control") {
    if (msg.on) void abortStep(msg.run_id); // not queued: the act in flight stops now (the queue waits for it)
    return void queued(() => onUserControl(msg.run_id, msg.on));
  }
  if (msg.t === "progress") {
    const { run_id, saved, total, tokens, steps, thumb_step, plan } = msg;
    // Panel 5: the checklist; a new tick shows only after a tab read of ours since the frame before (progress.ts).
    if (plan) void updateBar((b) => onPlanFrame(b, run_id, plan));
    void updateRunView(run_id, (v) => ({
      ...v,
      progress: { saved, steps, ...(total !== undefined ? { total } : {}), ...(tokens !== undefined ? { tokens } : {}) },
    }));
    // M13.2: one masked thumbnail per saved learning step, the first time its id is seen. Queued behind the act in
    // flight, so it shows the page the step left. Not while the last row is a hold (the run waits for the user);
    // capture() itself refuses during a gate and drops the image when the mask fails.
    if (thumb_step && !thumbSeen.has(thumb_step)) {
      thumbSeen.add(thumb_step);
      if (steps.at(-1)?.state !== "next_gate") void queued(() => capture(run_id, zEvidenceKind.enum.screenshot, thumb_step, true));
    }
    return;
  }
  if (msg.t === "stuck") {
    const { run_id, intent, step_id, tries, load } = msg;
    void queued(async () => {
      // The same stuck step again (reconnect): keep what the recorder already saw.
      const cur = await getRunView();
      if (cur?.runId === run_id && cur.phase === "stuck" && cur.stuck?.intent === intent && cur.stuck.step_id === step_id) {
        if (!cur.stuck.seen) await startStuckRecorder(run_id);
        return;
      }
      await updateRunView(run_id, (v) => ({
        ...v,
        phase: "stuck",
        stuck: { intent, ...(step_id ? { step_id } : {}), ...(tries !== undefined ? { tries } : {}), ...(load ? { load: true } : {}) },
      }));
      void cdp.release(); // B1: a human step: no trusted input, and the bar goes
      await chrome.storage.session.remove(STUCK_STEP_KEY);
      await startStuckRecorder(run_id);
    });
    return;
  }
  if (msg.t === "gate_closed") {
    // The user pressed "continue" in the app, not in the panel: the server's gate is closed, so is ours.
    const { run_id } = msg;
    void queued(async () => {
      // D-119: a hint typed in the chat ended a stuck step (the run is running again): drop the panel's human step,
      // else every act is refused with "human_step".
      const v = await getRunView();
      if (v?.runId === run_id && v.phase === "stuck") {
        await stopStuckRecorder();
        await chrome.storage.session.remove(STUCK_STEP_KEY);
        await updateRunView(run_id, (r) => ({ ...r, phase: "running", stuck: undefined }));
      }
      // D-rev11: the ack of our auto continue: the server closed the gate, now the local one goes and the next page
      // is sent (as after the button). Without our auto continue this is the app's continue (no snapshot from here).
      const acked = autoSent === run_id;
      autoSent = undefined;
      if (!gateOpen && (await getGate()) === undefined) return;
      stopAutoWatch();
      await gateDoneLocal(run_id, acked);
      if (acked) void queued(() => sendFresh(run_id));
    });
    return;
  }
  if (msg.t === "focus_tab") {
    void findRunTab().then(async (tabId) => {
      if (tabId === undefined) return;
      const tab = await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
      if (tab) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
    });
    return;
  }
  // msg.t === "do"
  const deadline = Date.now() + Math.min(msg.value_ttl_ms ?? VALUE_TTL_MS, VALUE_TTL_MS); // by receive time: the frame has no issued time
  const extra = zDoExtra.safeParse(raw);
  delete raw.value; // the parsed copy in `extra` is now the only holder
  // shortcut: the WebSocket event's JSON string still holds the value until GC — upgrade: fetch the value as bytes over a one-shot HTTP route and zero the buffer after typing
  const x = extra.success ? extra.data : null;
  void queued(() => runDo(msg, x, deadline));
});

// ── M12 J3 / J4 / J6 (D-cc2, D-cc1, D-cc7) ────────────────────────────────────────────────────────────────────

/** J6: the worker's own wait (a `do WAIT`) of the act in flight. */
const workerAbort = stepAbort();

/** J6: cut the act in flight in the run tab (every frame) and the worker's WAIT; the act replies `aborted`. */
async function abortStep(runId: string): Promise<void> {
  if ((await getSession()).runId !== runId) return;
  workerAbort.abort();
  const tabId = await findRunTab();
  if (tabId !== undefined) await chrome.tabs.sendMessage(tabId, { type: "abort" }).catch(() => undefined);
}

/** A fresh LOCAL look at the run tab (never sent: a gate is open) and the frame part an element id belongs to. */
async function localLook(): Promise<{ tabId: number; snap: Taken; scan: GateScan } | null> {
  const tabId = await findRunTab();
  const snap = tabId === undefined ? null : await snapshotTab(tabId, null).catch(() => null);
  return tabId === undefined || !snap ? null : { tabId, snap, scan: scanGates(snap.snapshot) };
}
const partOf = (t: Taken, id: number) => t.parts.find((p) => id >= p.start && id < p.start + p.count);

/**
 * J3: the user said Yes in the app (server action): click exactly the recorded element. Only while our own SUBMIT
 * gate is open, only on the same page with one matching SUBMIT control (hands.ts). Then the run goes on as after the
 * user's own button (continue + fresh snapshot). Anything else: nothing is clicked, the server asks again.
 */
async function onApproveClick(f: Extract<ServerFrame, { t: "approve_click" }>): Promise<void> {
  const runId = f.run_id;
  const g = await getGate();
  // D-stop (login by code): `login` = code's own press of the Login button of the open LOGIN gate after the saved password was filled.
  const login = f.login === true;
  if (controlRefusal(await getRunView(), runId, "approve_click")) return void send({ t: "approved", ok: false, failure: "refused" }); // panel 6: the user has the tab
  if ((await getSession()).runId !== runId || !g || g.kind !== (login ? zHandoverKind.enum.LOGIN : zHandoverKind.enum.SUBMIT)) return void send({ t: "approved", ok: false, failure: "no_gate" });
  const look = await localLook();
  if (!look) return void send({ t: "approved", ok: false, failure: "no_page" });
  const m = login ? loginTargetIn(look.snap.snapshot, look.scan, f.target, f.page_sig) : approveTargetIn(look.snap.snapshot, look.scan, f.target, f.page_sig);
  const part = "id" in m ? partOf(look.snap, m.id) : undefined;
  if (!("id" in m) || !part) return void send({ t: "approved", ok: false, failure: "id" in m ? "not_found" : m.failure });
  if (login && part.frameId !== 0) return void send({ t: "approved", ok: false, failure: "refused" }); // the top frame only, as the fill
  let failure: string | undefined;
  dialogs.acted(look.tabId); // D-dialog1: the approved press is FINORCH's own act; the user's Yes covers its box
  const asked = dialogs.prompted(look.tabId);
  try {
    // D-cc2: only inside this call may CDP run while the SUBMIT gate is held; the flag is cleared and the bar goes after, even on a throw.
    const click = cdp.approvingClick(() => chrome.tabs.sendMessage(look.tabId, { type: "approved_click", target_id: m.id - part.start, epoch: part.epoch, ...(login ? { login: true } : {}) }, { frameId: part.frameId }));
    // D-dialog1: a site prompt after the press freezes the page: the press landed; the user answers the box.
    const raw = await Promise.race([click, asked.done]);
    const r = raw === "prompt" ? ({ success: true, data: { ok: true } } as const) : zExecReply.safeParse(raw);
    failure = !r.success ? "no_page" : r.data.ok ? undefined : r.data.failure;
  } catch {
    failure = "no_page";
  } finally {
    asked.cancel();
  }
  if (failure) return void send({ t: "approved", ok: false, failure, ...dialogsOf(look.tabId) });
  // D-rev24 (2): approved and the click's own continue (after_click) both durable; then a fresh snapshot.
  await clickDone(runId, {
    dialogs: dialogsOf(look.tabId).dialogs,
    sendDurable,
    gateDone: async (r) => {
      stopAutoWatch();
      autoSent = undefined;
      await gateDoneLocal(r);
    },
  });
  void queued(() => sendFresh(runId));
}

/**
 * J4: type the saved password into the login page's one password box while our LOGIN / CAPTCHA gate is open (the
 * user then types the captcha and presses Login). The value lives in `box` until this ends, never stored or logged.
 */
async function onSecretFill(f: Extract<ServerFrame, { t: "secret_fill" }>, box: { value: string | undefined }, deadline: number): Promise<void> {
  const g = await getGate();
  const kindOk = g?.kind === zHandoverKind.enum.LOGIN || g?.kind === zHandoverKind.enum.CAPTCHA;
  const mine = !controlRefusal(await getRunView(), f.run_id, "secret_fill"); // panel 6: never while the user has the tab
  const look = box.value && kindOk && mine && (await getSession()).runId === f.run_id ? await localLook() : null;
  const m = look ? secretBoxIn(look.snap.snapshot, look.scan, f.page_sig) : null;
  const part = look && m && "id" in m ? partOf(look.snap, m.id) : undefined;
  let ok = false;
  // D-rev12: the top frame only (part.frameId === 0): never a login form in a child iframe. The content script also
  // checks that its own location.hostname is the host the server named the secret by.
  if (look && m && "id" in m && part && part.frameId === 0) {
    const req = { type: "secret", host: f.host, target_id: m.id - part.start, epoch: part.epoch, value: box.value, deadline };
    box.value = undefined;
    try {
      const r = zExecReply.safeParse(await chrome.tabs.sendMessage(look.tabId, req, { frameId: part.frameId }));
      ok = r.success && r.data.ok;
    } catch {
      ok = false;
    } finally {
      req.value = undefined;
    }
  }
  box.value = undefined;
  send({ t: "secret_filled", ok });
}

// Every (re)open: an open gate is announced again so the server and the panel agree (the server may have restarted).
setOpenHandler((runId) => {
  void getGate().then((g) => {
    if (!g) return;
    // D-core3-a1-2: the stored gate is NOT announced again. The server keeps its gate rows; one it no longer has is
    // closed here by its `gate_closed` on open. Re-announcing a stale (local, BLOCKED) gate used to open it anew.
    if (autoWatch?.runId !== runId) startAutoWatch(runId, g.kind); // M10 I5: the watch is lost on a worker restart
  });
  void getRunView().then((v) => {
    if (v?.runId === runId && v.phase === "stuck" && !v.stuck?.seen) void startStuckRecorder(runId);
  });
});

// ── FX5.5 human step: the user does ONE step, the extension records it (CONTRACT.md §5e) ────────────────────
// The recorder is the B5.8 page recorder in `once` mode: one CLICK / TYPE / SELECT / UPLOAD (or the GATE it hit),
// value-blind. A typed value is hashed in the page against the run's session value hashes and dropped; only the
// matching value name, or `unmatched`, leaves the page. The recorded step waits in storage.session until the user
// presses "i did it, continue". Salt and hashes stay in memory (page + this call), never in storage.
const zStuckStep = z.object({ runId: z.string(), step: zManualStep });

async function getStuckStep(runId: string): Promise<ManualStep | undefined> {
  const got = zStuckStep.safeParse((await chrome.storage.session.get(STUCK_STEP_KEY))[STUCK_STEP_KEY]);
  return got.success && got.data.runId === runId ? got.data.step : undefined;
}

async function fetchBinds(path: string): Promise<TeachBinds | string> {
  const res = await authFetch(path);
  if (!res?.ok) return res ? `HTTP ${res.status}` : "no answer";
  const binds = zTeachBinds.safeParse(await res.json().catch(() => null));
  return binds.success ? binds.data : "unexpected answer";
}

/** Start (or restart) the one-step recorder on the run tab. Best effort: the panel says when it could not start. */
async function startStuckRecorder(runId: string): Promise<void> {
  const tabId = await findRunTab();
  if (tabId === undefined || (await getGate())) return;
  const binds = await fetchBinds(`/api/extension/runs/${encodeURIComponent(runId)}/binds`);
  // shortcut: without the session value hashes a typed value is always `unmatched` (the server asks the user to name it) — upgrade: retry the binds route with backoff
  const b: TeachBinds = typeof binds === "string" ? { salt: "0000000000000000", binds: [] } : binds;
  await inject(tabId);
  const msg = { type: "record_start", salt: b.salt, binds: b.binds, staticSet: [], once: true };
  await chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }).catch(() => undefined);
}

async function stopStuckRecorder(): Promise<void> {
  const v = await getRunView();
  if (v?.phase !== "stuck" || v.tabId === undefined) return;
  await chrome.tabs.sendMessage(v.tabId, { type: "record_stop" }, { frameId: 0 }).catch(() => undefined);
}

/** One recorded event of the stuck step -> a value-free manual step (or a gate when the user hit a gate control). */
async function onStuckEvent(v: RunView, e: TraceEvent): Promise<void> {
  if (e.type === "NAVIGATE") return;
  if (e.type === "GATE") {
    // The user's action was on a gate control: the human step becomes a gate (R1). Nothing of it is recorded.
    await updateRunView(v.runId, (r) => ({ ...r, phase: "running", stuck: undefined }));
    page = undefined; // the page moved on under the user: no stale guard or mask ids
    await openGate(v.runId, [e.kind], v.stuck?.step_id ?? lastStep, true);
    return;
  }
  const el = e.snapshot.els[e.target];
  const base = {
    target_id: e.target,
    target: { role: el?.role ?? "text", label: el?.label ? [el.label] : [] },
    page_sig: e.page_sig,
    snapshot: { ...e.snapshot, text_hashes: [] },
  };
  const step: unknown =
    e.type === "CLICK" ? { op: "CLICK", ...base }
    : e.type === "UPLOAD" ? { op: "UPLOAD", file_selected: true, ...base }
    : e.type === "SELECT" && e.option !== undefined ? { op: "SELECT", option: e.option, ...base }
    : { op: e.type, ...(typeof e.bind === "string" ? { value: e.bind } : { value: null, unmatched: true }), ...base };
  const parsed = zManualStep.safeParse(step);
  if (!parsed.success) return;
  await chrome.storage.session.set({ [STUCK_STEP_KEY]: { runId: v.runId, step: parsed.data } });
  const label = el?.label ?? el?.role ?? "";
  await updateRunView(v.runId, (r) => (r.stuck ? { ...r, stuck: { ...r.stuck, seen: { op: e.type, label: label.slice(0, 200) } } } : r));
}

// ── B5.7 Prepare + check (docs/01 §5, R11) ─────────────────────────────────────────────────────────────────
// The run mode comes with the run's sheet (labels and bind names, no values), fetched once per run start / wake
// and cached in memory + storage.session. After each snapshot of a prepare run the worker writes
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
  if (changes.runId.newValue === undefined) {
    void chrome.storage.session.remove([EVIDENCE_KEY, STUCK_STEP_KEY]); // a new run overwrites them
    runTabId = undefined;
  }
  // A view of another run (or of no run) is stale. beginRun writes the new run's view before it sets runId.
  void getRunView().then((v) => (v && v.runId !== changes.runId?.newValue ? chrome.storage.session.remove(RUN_KEY) : undefined));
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
  const binds = await fetchBinds(paths.binds);
  if (typeof binds === "string") return { ok: false, error: "binds_failed", detail: binds };
  if (teach || (await getSession()).runId) return { ok: false, error: "busy" }; // a run or session began meanwhile
  const t: Teach = {
    sessionId,
    paths,
    tabId,
    binds,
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

/**
 * `record_events` from a content script's top frame: the Teach / demo tab (buffer them; counts as user activity),
 * or the run tab during a human step (FX5.5: the one recorded action).
 */
async function onRecordEvents(raw: unknown, sender: chrome.runtime.MessageSender): Promise<void> {
  if (sender.frameId !== 0) return;
  const msg = zRecordEvents.safeParse(raw);
  if (!msg.success) return;
  const t = teach;
  if (t && sender.tab?.id === t.tabId) {
    // shortcut: events past TRACE_MAX (5000, the zTrace cap) are dropped — upgrade: stop the recording and tell the user at the cap
    t.events.push(...msg.data.events.slice(0, Math.max(0, TRACE_MAX - t.events.length)));
    void showTeach(t);
    void getSession().then((s) => (s.device && !idleExpired(s) ? setSession({ lastActivity: Date.now() }) : undefined));
    return;
  }
  const [s, v] = [await getSession(), await getRunView()];
  if (!v || v.runId !== s.runId || v.phase !== "stuck" || v.stuck?.seen || sender.tab?.id !== v.tabId) return;
  const first = msg.data.events.find((e) => e.type !== "NAVIGATE");
  if (first) await onStuckEvent(v, first);
}
