// zod schemas for every message that crosses a boundary into the extension (docs/11 T3).
// Server frames use zServerFrame / zClientFrame from @orchesh/shared (ext-protocol.ts); these are the extension's own messages and HTTP bodies.
import { zAppDownloadsMessage, zBinds, zDispatchInput, zDownloadSkip, zEvidenceKind, zFieldState, zAgentPalette, zRunMode, zTallyExport, zTallyTest } from "@orchesh/shared";
import { z } from "zod";

/** One-time pairing code: 8 letters or digits, typed by the user (normalised to upper case, no spaces or dashes). */
const PAIR_CODE = /^[A-Z0-9]{8}$/;

// Side panel -> service worker (chrome.runtime.sendMessage).
export const zPanelMessage = z.discriminatedUnion("t", [
  z.strictObject({ t: z.literal("pair"), code: z.string().regex(PAIR_CODE), label: z.string().trim().min(1).max(60) }),
  z.strictObject({ t: z.literal("unpair") }),
  z.strictObject({ t: z.literal("activity") }), // panel opened or used: counts as user activity, reconnects a run
  z.strictObject({ t: z.literal("continue") }), // user pressed "i did it, continue": gate done, the run goes on
  z.strictObject({ t: z.literal("approve") }), // D-core2-2d: user pressed [Yes] at an approve gate: the server clicks
  z.strictObject({ t: z.literal("pause") }), // user pressed pause: hold the run after the current step
  z.strictObject({ t: z.literal("resume") }), // user pressed resume (after pause) or "hand back to the ai" (after take over)
  z.strictObject({ t: z.literal("take_over") }), // user takes over: the AI stops acting, the user works by hand
  z.strictObject({ t: z.literal("stuck_done") }), // FX5.5 "i did it, continue": send the recorded step
  z.strictObject({ t: z.literal("stuck_redo") }), // FX5.5 record the step again (the first try caught the wrong action)
  z.strictObject({ t: z.literal("skip") }), // FX5.5 "skip step"
  z.strictObject({ t: z.literal("stop") }), // user pressed stop (confirmed): end the run
]);
export type PanelMessage = z.infer<typeof zPanelMessage>;

/**
 * Content script -> service worker (D-rev11): the user's own input in a tab (isTrusted key / pointer press, typing into
 * a secret field, form submit) for auto-continue at a LOGIN / OTP / CAPTCHA gate. The kind only: no key, target or value.
 */
export const zUserInputMessage = z.strictObject({ t: z.literal("user_input"), what: z.enum(["press", "secret", "submit"]) });

/**
 * CORE3-B1 content script -> service worker: one trusted input (chrome.debugger) after the page's own checks. Coordinates
 * and a value for Input.insertText only; the worker repeats the held check and never stores or logs the text (R2).
 */
export const zCdpMessage = z.discriminatedUnion("op", [
  z.strictObject({ t: z.literal("cdp"), op: z.enum(["move", "press"]), x: z.number().finite().min(0).max(100000), y: z.number().finite().min(0).max(100000), approved: z.boolean().optional() }),
  z.strictObject({ t: z.literal("cdp"), op: z.literal("text"), text: z.string().min(1).max(4096) }),
  z.strictObject({ t: z.literal("cdp"), op: z.literal("enter") }),
]);

/** Pairing errors, plus `not_seen` = "i did it, continue" before the recorder saw an action (FX5.5). */
const zPairError = z.enum(["bad_code", "not_allowed", "too_old", "rate_limited", "network", "not_seen"]);
export type PairError = z.infer<typeof zPairError>;

// Service worker -> side panel (sendResponse).
export const zPanelReply = z.union([z.strictObject({ ok: z.literal(true) }), z.strictObject({ ok: z.literal(false), error: zPairError })]);
export type PanelReply = z.infer<typeof zPanelReply>;

// App page -> service worker (externally_connectable, sender origin = APP_ORIGIN): a run started for this account,
// or a Teach session (B5.8) starts / stops on the active allowlisted tab.
export const zAppMessage = z.discriminatedUnion("t", [
  /** FX5.3: the v3 start (same fields as the WebSocket `start` frame, without `seq`). */
  z.strictObject({
    t: z.literal("start"),
    run_id: z.uuid(),
    mode: zRunMode,
    start_url: z.string().max(500).optional(),
    who: zAgentPalette.optional(),
    title: z.string().trim().max(80).optional(),
    /** loop 7.3: the router's pick, drawn as the dispatch diagram in the panel. Ids and names only. */
    dispatch: zDispatchInput.optional(),
    /** CORE2-5 A4: the run's pinned tab (a reconnect on demand of an open run): that tab only, else `tab_gone`. */
    tab_id: z.int().min(0).optional(),
    /** D-rev20: the pin's host (runs.tab_origin): the pinned tab must still be on that site (tab ids are reused). */
    tab_origin: z.string().max(253).regex(/^[a-z0-9.-]+(:[0-9]{1,5})?$/).optional(),
    /** CORE2-5 A4: the chat's kept tab for its next run (chat_task_state.tab_id): preferred over "the tab used last". */
    tab_hint: z.int().min(0).optional(),
    /** CORE2-5 phase 2 [use this tab]: re-pin the held run to the allowed tab in front (the server cleared its pin). */
    use_tab: z.literal(true).optional(),
  }),
  /** v2.1 start (mode learned from the sheet route). Kept until the app sends `start`. */
  z.strictObject({ t: z.literal("run"), run_id: z.uuid() }),
  z.strictObject({ t: z.literal("teach"), session_id: z.uuid() }),
  z.strictObject({ t: z.literal("teach_stop"), session_id: z.uuid() }),
  /**
   * D-96 automatic pairing: a one-time code made by the signed-in app page for its user, exchanged exactly like a
   * code typed in the side panel. Only the app origin can send it (externally_connectable + sender.origin check).
   */
  z.strictObject({ t: z.literal("pair"), code: z.string().regex(PAIR_CODE) }),
  /** D-96: is this browser paired? Reply `StatusReply`. */
  z.strictObject({ t: z.literal("status") }),
  /** C3a (D-157): TallyPrime test (asks the permission first when it is missing). Reply `TallyTestReply`. */
  zTallyTest,
  /** C3a (D-157): one read-only TallyPrime export as CSV for the app page. Reply `TallyExportReply`. */
  zTallyExport,
  /** D-158: keep files the site downloads (`downloads {on}`) and its state (`downloads_status`). Reply `DownloadsReply`. */
  ...zAppDownloadsMessage.options,
]);
/** Reply to the app's `status`: no token, only whether a device is held and its label. */
export type StatusReply = { paired: boolean; version: string; device?: string; protocol?: number; build?: string };
/** Reply to the app's `pair`: paired, or the same pairing errors the side panel shows. */
export type PairReply = { ok: true; paired: true } | { ok: false; error: Exclude<PairError, "not_seen"> };
/**
 * Service worker -> app page. `busy` = a run and a Teach session cannot overlap. Teach start only: `no_hosts` = the
 * allowlist could not be read; `no_tab` = no open tab on an allowed host (`detail` = the hosts the worker sees);
 * `no_recorder` = the tab was found but the recorder did not start (`detail` = why, Chrome's message when there is
 * one); `binds_failed` = the binds route failed (`detail` = HTTP status). `detail` holds no page content or value.
 */
export type AppReply =
  | { ok: true }
  | { ok: false; error: "not_paired" | "busy" | "failed" }
  | { ok: false; error: StartError; detail?: string };
/**
 * Distinct start errors (CONTRACT.md §6). FX5.3 adds the `start_url` checks: `bad_url` (not https, or http off
 * localhost), `not_allowed_url` (host has no confirmed site rule; `detail` = host), `not_granted` (on the list but
 * the user has not pressed Allow in the side panel; `detail` = host), `open_failed` (the browser refused the tab).
 */
export type StartError =
  | "no_hosts"
  | "no_tab"
  | "no_recorder"
  | "binds_failed"
  | "bad_url"
  | "not_allowed_url"
  | "not_granted"
  | "open_failed"
  | "tab_gone";

/** `GET /api/extension/teach/:sessionId/binds`: per-session salt + bind hashes (hash = fnv64(salt + normalised value)). */
export const zSalt = z.string().regex(/^[0-9a-f]{16,64}$/);
export const zTeachBinds = z.object({ salt: zSalt, binds: zBinds });
export type TeachBinds = z.infer<typeof zTeachBinds>;

// HTTP response bodies from the app.
export const zPairResponse = z.object({ deviceToken: z.string().min(32).max(512).regex(/^[\x21-\x7e]+$/) });
export const zRunToken = z.object({ jwt: z.string().max(4096).regex(/^[\w-]+\.[\w-]+\.[\w-]+$/) });

/**
 * `POST /api/extension/runs/:runId/evidence/missing` request: an evidence moment (docs/03 §5) has no screenshot.
 * `no_grant` = Chrome's `activeTab` is not in force on the run tab; `not_visible` = the run tab was not the loaded,
 * allowed, front tab; `mask_failed` = the mask did not go up or did not hold; `capture_failed` = the browser gave
 * no image; `upload_failed` = the evidence POST failed. No page content.
 */
export const zEvidenceMissing = z.strictObject({
  kind: zEvidenceKind,
  /** D-158: kind `download` also uses `file_type`, `file_size`, `file_unread` (a downloaded file that was not kept). */
  reason: z.union([z.enum(["no_grant", "not_visible", "mask_failed", "capture_failed", "upload_failed"]), zDownloadSkip]),
  step_id: z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/).optional(),
});
export type EvidenceMissing = z.infer<typeof zEvidenceMissing>;

/** Every server -> extension frame carries a per-connection `seq` (1, 2, 3, ...), also on frames whose schema has none. */
export const zFrameSeq = z.object({ seq: z.int().min(1) });

// Prepare + check (B5.7): run mode `prepare` (enums.ts runMode). The server's sheet route names the mode.
export const PREPARE_CHECK = "prepare";
/** Same pattern as `act.bind` in @orchesh/shared (`client.pan`). */
const BIND = /^[a-z_]+(\.[a-z0-9_]+)+$/;
const zBind = z.string().max(120).regex(BIND);

/** `GET /api/extension/runs/:runId/sheet`. Strict rows: a row that carries a value (or any extra key) fails closed. */
export const zSheet = z.object({
  mode: z.string().max(40),
  fields: z
    .array(
      z.strictObject({
        bind: zBind,
        label: z.string().trim().min(1).max(200),
        /** Fieldmap role (`textbox`, `combobox`, ...): ticks match the page field on role + label like the resolver's T2 tier. */
        role: z.string().max(40).optional(),
        /** Recipe page signatures where the run types this field: the row ticks on those pages only (labels repeat across pages). */
        pages: z.array(z.string().max(64)).max(20).optional(),
        section: z.string().trim().max(200),
        valid: z.boolean(),
      }),
    )
    .max(500),
});
export type Sheet = z.infer<typeof zSheet>;

/** `POST /api/extension/runs/:runId/sheet/copy` request and response. The value is used once, never stored or logged. */
export const zSheetCopyRequest = z.strictObject({ bind: zBind });
export const zSheetCopy = z.object({ value: z.string().max(4096) });

/** chrome.storage.session `sheetState` (worker writes, side panel reads): field state per bind from the last snapshot. */
export const zSheetState = z.record(zBind, zFieldState);
export type SheetState = z.infer<typeof zSheetState>;
