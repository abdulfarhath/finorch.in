// zod validator of the v3 extension <-> server WebSocket frames: pre-cleanup-2026-12-06:archive/fix-kit-v3/prompts/schemas/ext-messages.schema.json
// plus the extension's documented additions to it (marked EXTENSION; X1–X12 in apps/extension/CONTRACT.md §11).
// The repo's prompts/schemas/ext-messages.schema.json documents the same shapes; this file is the runtime validator
// for both sides (the extension and the server gateway). The kit schema has no
// additionalProperties:false, so z.object (unknown keys stripped, read from the raw frame where needed, like `seq`)
// mirrors it.
import { ENUMS } from "./enums.ts";
import { zFieldState, zAgentPalette, zRunMode } from "./gen/enums.zod.ts";
import { zExtractionMap, zPageStructure, zReadResult } from "./extract.ts";
import { zHandoverKind } from "./legacy-enums.ts";
import { zPlanProgress } from "./run-progress.ts";
import { z } from "zod";

const zSeq = z.int().min(1);
/** Never-stuck: the facts the extension keeps a copy of that the server can tell it changed (`state_changed`). */
export const zStateFact = z.enum(["allowlist", "phase"]);
export type StateFact = z.infer<typeof zStateFact>;
/** Never-stuck: a fact version (8 hex, `factVersion`). */
export const zFactVer = z.string().regex(/^[0-9a-f]{8}$/);

/**
 * Never-stuck: the version of a list-shaped fact (the allow-list): FNV-1a 32 over the sorted, lower-cased entries.
 * Both sides compute it the same way, so a refusal can say which copy decided it. Not a security check.
 */
export function factVersion(list: readonly string[]): string {
  let h = 0x811c9dc5;
  for (const ch of [...new Set(list.map((x) => x.toLowerCase()))].sort().join("\n")) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
/**
 * D-rev24 (1): the extension's id of one user press (side panel continue / control / [Yes]), made once and kept with
 * the frame in its outbox: the server's event id, so a resend runs once and a new press after a reconnect is new.
 */
const zPressId = z.string().regex(/^[A-Za-z0-9-]{8,64}$/);
const zStepId = z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/);
const zHash = z.string().regex(/^[0-9a-f]{16}$/);
const obj = z.record(z.string(), z.unknown());

/** Value name (R2): `session.x` (kit act / explore-act). The v2.1 pattern (`client.pan`) is still accepted from older servers. */
const zValueName = z.string().max(120).regex(/^[a-z_]+(\.[a-z0-9_]+)+$/);
/** File name: `file.x` (kit) or the v2.1 `docs.x`. */
const zFileName = z.string().max(80).regex(/^(file|docs)\.[a-z0-9_]+$/);

// ── acts the executor receives inside `do.act` ─────────────────────────────────────────────────────────────

const exec = ["CLICK", "TYPE", "SELECT", "UPLOAD", "SCROLL", "WAIT", "OPEN", "DRAG"] as const;
/**
 * One act to execute: the executable subset of explore-act.schema.json (training) and act.schema.json (replay):
 * `value` (explore) and `bind` (act) are both a value name; `option` = a SELECT option label the AI saw in the
 * snapshot (static text, not a session value); `url` = OPEN target. ASK / GATE / DONE / STUCK / BLOCKED are server
 * decisions and never sent (→ `invalid_act`).
 */
export const zRunAct = z
  .strictObject({
    op: z.enum(exec),
    target_id: z.int().min(0).optional(),
    /** Live run 4: DRAG drops `target_id` (the item) onto `to_id` (the place), both ids of the same snapshot. No value. */
    to_id: z.int().min(0).optional(),
    value: zValueName.optional(),
    bind: zValueName.optional(),
    option: z.string().min(1).max(120).optional(),
    file: zFileName.optional(),
    url: z.string().min(1).max(500).optional(),
    /** CORE3-A2: TYPE into a search box, then Enter (the executor refuses it in message boxes, textareas and forms with a password). */
    submit: z.literal(true).optional(),
    reason: z.string().max(120),
  })
  .superRefine((a, ctx) => {
    const need = (ok: boolean, path: string, message: string) => ok || ctx.addIssue({ code: "custom", path: [path], message });
    if (a.op === "CLICK" || a.op === "TYPE" || a.op === "SELECT" || a.op === "UPLOAD" || a.op === "DRAG") need(a.target_id !== undefined, "target_id", `${a.op} needs target_id`);
    if (a.op === "DRAG") need(a.to_id !== undefined && a.to_id !== a.target_id, "to_id", "DRAG needs to_id, another element than target_id");
    if (a.op !== "DRAG") need(a.to_id === undefined, "to_id", "only DRAG has to_id");
    if (a.op === "TYPE") need((a.value ?? a.bind) !== undefined, "value", "TYPE needs value");
    if (a.op === "SELECT") need((a.value ?? a.bind ?? a.option) !== undefined, "value", "SELECT needs value or option");
    if (a.op === "UPLOAD") need(a.file !== undefined, "file", "UPLOAD needs file");
    if (a.op === "OPEN") need(a.url !== undefined, "url", "OPEN needs url");
    need(a.value === undefined || a.bind === undefined, "bind", "value and bind are the same field");
  });
export type RunAct = z.infer<typeof zRunAct>;

/** `do` keys beside the schema's (CONTRACT.md "do extras"): read from the raw frame, never inside `act`. */
export const zDoExtra = z.object({
  epoch: z.int().min(0).optional(),
  value: z.string().max(4096).optional(),
  wait_ms: z.int().min(0).max(10_000).optional(),
  static_set: z.array(zHash).max(20000).optional(),
  page_sig: zHash.optional(),
  step_id: zStepId.optional(),
  /**
   * Q6 (quality mode): with a WAIT look: attach a masked screenshot to the snapshot that follows. `shot_ids` = snapshot ids
   * whose text holds a typed value (the server knows them from the value tags): the extension covers them too. `shot_sig` =
   * the page the server means; another page = no screenshot.
   */
  shot_ids: z.array(z.int().min(0)).max(20000).optional(),
  shot_sig: zHash.optional(),
  /**
   * Run 4: with an OPEN: the server takes the run's own tab back from an outside page that the run's own act led it to (a
   * link to another site). The worker navigates the run tab it remembers even though that tab is away (a pinned run too),
   * to the allowed URL of this OPEN only; never another tab, never a host off the allow-list.
   */
  back: z.literal(true).optional(),
});
export type DoExtra = z.infer<typeof zDoExtra>;

// ── server -> extension ────────────────────────────────────────────────────────────────────────────────────

/** EXTENSION: one row of the side panel's step list (`progress.steps`). Plain intent text, never a value. */
export const zProgressStep = z.strictObject({
  intent: z.string().trim().min(1).max(120),
  /** `working` = the AI is on it; `saved` = done and saved (training); `done` = done (replay); `next_gate` = the next step is yours. */
  state: z.enum(["working", "saved", "done", "failed", "next_gate", "you"]),
  /** How it was done (enums `stepMethod`): replay, cache, rule, ai, repair, human. */
  method: z.enum(["replay", "cache", "rule", "ai", "repair", "human"]).optional(),
  /** AI turns spent on this step so far (1–3). */
  turns: z.int().min(0).max(10).optional(),
});

/** M12 J3: the element an approved click goes to: role + label (static interface text) or the site-written key. */
const zApproveTarget = z
  .strictObject({ role: z.string().min(1).max(40), label: z.string().min(1).max(200).optional(), key: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional() })
  .refine((t) => t.label !== undefined || t.key !== undefined, "label or key");
export type ApproveTarget = z.infer<typeof zApproveTarget>;

/** Feature #7 request id: made by the server, echoed by `extract_reply`. */
const zReqId = z.string().regex(/^[A-Za-z0-9-]{8,64}$/);

export const zServerFrame = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("start"),
    run_id: z.string(),
    seq: zSeq,
    mode: zRunMode,
    start_url: z.string().max(500).optional(),
    /** EXTENSION: officer palette for the soldier avatar in the side panel. */
    who: zAgentPalette.optional(),
    /** EXTENSION: soldier / task name shown in the side panel ("Training: LUT renewal"). No value. */
    title: z.string().trim().max(80).optional(),
    /** CORE2-5 A4: the run's pinned tab (runs.tab_id). The run acts only there; never another tab. */
    tab_id: z.int().min(0).optional(),
    /** D-rev20: the host the run was pinned on (runs.tab_origin). Chrome reuses tab ids after a restart: same site only. */
    tab_origin: z.string().max(253).regex(/^[a-z0-9.-]+(:[0-9]{1,5})?$/).optional(),
  }),
  z.object({ t: z.literal("do"), run_id: z.string(), seq: zSeq, act: obj, value_ttl_ms: z.int().min(0).max(30000).optional() }),
  z.object({
    t: z.literal("gate"), run_id: z.string(), seq: zSeq, gate: zHandoverKind, step_id: zStepId.optional(),
    /**
     * D-core2-2d (D-cc2): the server's gate id when the chat shows "Click <label> on <site>?" [Yes] [No] for this
     * SUBMIT gate (`approve`). The side panel's main button is then the same [Yes]: it sends `approve` with this id.
     */
    gate_id: z.string().min(1).max(64).optional(),
    approve: z.literal(true).optional(),
    /**
     * Panel spec 4: this SUBMIT gate is a message to another person with a draft card in the chat. Only that card's Send sends it
     * (with the user's edits): the side panel shows no approve button, it points to the chat.
     */
    draft: z.literal(true).optional(),
  }),
  z.object({ t: z.literal("focus_tab"), run_id: z.string(), seq: zSeq }),
  /** Fix allow-loop: a site rule was confirmed during the run (free-mode auto-allow, a card): the extension reads its allow-list again. */
  z.object({ t: z.literal("allowlist_changed"), run_id: z.string(), seq: zSeq }),
  /**
   * Never-stuck (D-never-stuck): a fact the extension keeps a copy of changed on the server, or the extension refused an
   * act on a copy the server says is old. `allowlist`: read the allow-list again. `phase`: the run's phase on the server
   * is `phase` (only `running` is sent: a paused / taken over / human-step copy in the extension is dropped). Gates keep
   * their own frames (`gate`, `gate_closed`).
   */
  z.object({
    t: z.literal("state_changed"), run_id: z.string(), seq: zSeq,
    facts: z.array(zStateFact).min(1).max(4),
    phase: z.literal("running").optional(),
  }),
  /** EXTENSION: the gate was closed in the app (chat or run page "continue"): drop the panel's gate, the run goes on. */
  z.object({ t: z.literal("gate_closed"), run_id: z.string(), seq: zSeq }),
  /** EXTENSION: the AI is stuck (3 failed tries or STUCK): the user does ONE step, the extension records it. */
  z.object({
    t: z.literal("stuck"),
    run_id: z.string(),
    seq: zSeq,
    intent: z.string().trim().min(1).max(120),
    step_id: zStepId.optional(),
    tries: z.int().min(0).max(10).optional(),
    /** B1: the page did not load (nothing to record): "i did it, continue" just makes the AI look again. */
    load: z.boolean().optional(),
  }),
  /**
   * M12 J3 (D-cc2): the user said Yes to "Click <label> on <site>?" in the app (server action, signed in, RLS). The
   * extension clicks exactly the recorded element: a fresh LOCAL look must show the same page (`page_sig`) and ONE
   * element with this role + label (or key) that is a SUBMIT control. Else nothing is clicked (`approved` ok:false).
   */
  z.object({
    t: z.literal("approve_click"),
    run_id: z.string(),
    seq: zSeq,
    page_sig: zHash,
    target: zApproveTarget,
    /**
     * D-stop (login by code): the Login button of the open LOGIN gate, after code filled the saved password. The extension clicks
     * only in the top frame, on the same page, when the page has ONE filled password box and this is its one Login button
     * (findLoginControl: no captcha / OTP / other gate on the page). Never set by a user's [Yes].
     */
    login: z.literal(true).optional(),
  }),
  /**
   * M12 J4 (D-cc1): fill the login form's ONE password field with the saved secret. The value is the top-level
   * `value` extra (as in `do`), read from the raw frame and dropped after typing; never in this schema, never logged.
   */
  z.object({
    t: z.literal("secret_fill"), run_id: z.string(), seq: zSeq, page_sig: zHash,
    /** D-rev12: the login page's own hostname (no port): the content script types only in a top frame of this host. */
    host: z.string().min(1).max(253).regex(/^[a-z0-9.-]+$/),
    value_ttl_ms: z.int().min(0).max(30000).optional(),
  }),
  /** M12 J6: the user steered or said stop while a step runs: cancel the act in flight now (`result` failure `aborted`). */
  z.object({ t: z.literal("abort_step"), run_id: z.string(), seq: zSeq }),
  /**
   * Feature #7 (D-ext1): read the run tab's page for DATA EXTRACTION, in the content script (top frame). `scan` = the
   * value-blind structure (R3); `read` = the cell values of `map`'s source (code only, R2); `next` = click `map`'s
   * next-page control (never a gate control) and wait until the page settles. `map` is required for `read` and `next`.
   * Answered by `extract_reply` with the same `req_id`.
   */
  z.object({ t: z.literal("extract"), run_id: z.string(), seq: zSeq, req_id: zReqId, op: z.enum(["scan", "read", "next"]), map: zExtractionMap.optional() })
    .refine((f) => f.op === "scan" || f.map !== undefined, "map is required for read and next"),
  /** EXTENSION: side panel counters and the last few steps. Sent after each saved/done step and on reconnect. */
  z.object({
    t: z.literal("progress"),
    run_id: z.string(),
    seq: zSeq,
    saved: z.int().min(0).max(1000),
    total: z.int().min(0).max(1000).optional(),
    tokens: z.int().min(0).optional(),
    steps: z.array(zProgressStep).max(12),
    /** M13.2: id of the step just saved (an action step, never a gate step): the extension takes its one masked thumbnail. */
    thumb_step: zStepId.optional(),
    /**
     * Panel feature 5: the run's plan as a checklist. Items are ticked only up to the engine's `planDone` (tab checks);
     * the extension also shows a new tick only after its own tab read since the last frame. A bad value parses to absent.
     */
    plan: zPlanProgress.optional().catch(undefined),
  }),
  /**
   * Panel feature 6: the user took control of the run's tab in the app (`on`), or handed it back (`on: false`). While
   * on, the extension's executor refuses every click, type, select, upload and drag in that tab; after a hand back it
   * reads the tab again (a fresh snapshot) before any act runs.
   */
  z.object({ t: z.literal("user_control"), run_id: z.string(), seq: zSeq, on: z.boolean() }),
]);
export type ServerFrame = z.infer<typeof zServerFrame>;

// ── extension -> server ────────────────────────────────────────────────────────────────────────────────────

/** EXTENSION: data for the server's expect check (TRAINING_LOOP §2), computed from the before and after snapshots. */
export const zCheck = z.strictObject({
  /** Epoch of the snapshot the act ran on (the server's `before`); null when the act had none (OPEN, WAIT, page scroll). */
  before_epoch: z.int().min(0).nullable(),
  page_changed: z.boolean(),
  url_changed: z.boolean(),
  /** Id of the acted element in the `after` snapshot (same live element), null when it left the page. */
  target_after: z.int().min(0).nullable(),
  state_before: zFieldState.optional(),
  state_after: zFieldState.optional(),
  /** Elements with role `error` in each snapshot. */
  errors_before: z.int().min(0),
  errors_after: z.int().min(0),
  /** An error element appeared that was not in `before` (by label), or the target's state became `error`. */
  new_error: z.boolean(),
});
export type Check = z.infer<typeof zCheck>;

/**
 * D-dialog1 (owner 16 Dec 2026, "Finorca presses OK"): a native box the site opened right after FINORCH's own act in
 * the run tab. `by: "finorca"` = FINORCH pressed OK on it (alert, confirm, beforeunload); `by: "user"` = a prompt (it
 * asks for typed text): left open for the user. `len` = the length of the box's message: the text itself never leaves
 * the page (it may hold the user's values, R2/R3). Additive on `result` and `approved`: an older server ignores it.
 */
export const SITE_DIALOG_KINDS = ["alert", "confirm", "prompt", "beforeunload"] as const;
export type SiteDialogKind = (typeof SITE_DIALOG_KINDS)[number];
export const zSiteDialog = z.strictObject({
  kind: z.enum(SITE_DIALOG_KINDS),
  by: z.enum(["finorca", "user"]),
  len: z.int().min(0).max(100_000),
});
export type SiteDialog = z.infer<typeof zSiteDialog>;
/** The boxes of one act (at most 4). A bad value parses to absent: a note must never cost the frame. */
export const zSiteDialogs = z.array(zSiteDialog).min(1).max(4).optional().catch(undefined);

/**
 * `manual_step.step` (kit: "one recorded user action: op, target (role+label), value name match or null; never the
 * typed value"). `snapshot` = the value-blind snapshot the action was recorded on (`text_hashes` empty), so
 * `target_id` and `page_sig` can be read against it.
 */
export const zManualStep = z
  .strictObject({
    op: z.enum(["CLICK", "TYPE", "SELECT", "UPLOAD"]),
    target_id: z.int().min(0),
    target: z.strictObject({ role: z.string().max(40), label: z.array(z.string().max(200)).max(3) }),
    /** TYPE / SELECT matched to one session value name; null with `unmatched: true` when it matched none (or two). */
    value: zValueName.nullable().optional(),
    unmatched: z.literal(true).optional(),
    /** SELECT of an option the snapshot shows as static text: the option label, no value name. */
    option: z.string().max(200).optional(),
    file_selected: z.literal(true).optional(),
    page_sig: zHash,
    snapshot: obj,
  })
  .refine((s) => {
    if (s.op === "CLICK" || s.op === "UPLOAD") return s.value === undefined && s.unmatched === undefined && s.option === undefined;
    if (s.option !== undefined) return s.op === "SELECT" && s.value === undefined && s.unmatched === undefined;
    return typeof s.value === "string" ? s.unmatched === undefined : s.value === null && s.unmatched === true;
  }, "value xor unmatched (SELECT: option xor value)");
export type ManualStep = z.infer<typeof zManualStep>;

/** EXTENSION: side panel controls. `skip` = skip the stuck step; `resume` = after pause or take over. */
const zControlAction = z.enum(["pause", "resume", "take_over", "skip", "stop"]);
export type ControlAction = z.infer<typeof zControlAction>;

/** B3: an act duration for the `result` frame, always inside the schema (a metric never loses the frame). */
export const clampMs = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.min(600_000, Math.round(n))) : 0);

/**
 * Q6 (D-vision): a masked screenshot of the snapshot's page, sent with the snapshot in quality mode. `png` = base64 PNG
 * of the visible tab AFTER the content script covered every input, textarea, select, contenteditable, password / OTP /
 * card field, iframe, canvas and every text that holds a typed value with an opaque black box (`rects`, CSS px, viewport),
 * and the worker checked those boxes are black in the image. `masked_ids` = snapshot ids the boxes cover. The server
 * checks all of it again before any model sees the image (lib/ai/shot.ts); a frame that fails is dropped, never kept.
 */
/**
 * M5: the server's WebSocket maxPayload (apps/web/server.ts) and the size an extension frame may reach (a margin under it:
 * above maxPayload the socket closes with 1009 and the extension reconnects forever). A shot that would push the frame past
 * WS_SAFE_FRAME_BYTES is dropped by the extension; the snapshot goes alone.
 */
export const WS_MAX_PAYLOAD = 8 * 1024 * 1024;
export const WS_SAFE_FRAME_BYTES = 6 * 1024 * 1024;
/** The longest base64 PNG the server's zShot accepts; the extension drops a longer one (it would be uploaded and then dropped silently). */
export const SHOT_PNG_MAX_CHARS = 3_000_000;
/** Lean tab: the longest base64 JPEG (the viewport at quality ~60, edge <= SHOT_JPEG_MAX_EDGE). Bigger = the extension sends no shot. */
export const SHOT_JPEG_MAX_CHARS = 400_000;
/** Lean tab: the longest edge of a JPEG shot, in px. */
export const SHOT_JPEG_MAX_EDGE = 1280;
/** The frame as sent, minus its `shot` when the serialized frame would be over WS_SAFE_FRAME_BYTES (pure, tested). */
export function withinFrameLimit<T extends { shot?: unknown }>(frame: T, limit: number = WS_SAFE_FRAME_BYTES): T {
  if (frame.shot === undefined) return frame;
  const sh = frame.shot as { png?: unknown; fmt?: unknown } | null;
  const png = sh?.png;
  const tooBig = typeof png === "string" && png.length > (sh?.fmt === "jpeg" ? SHOT_JPEG_MAX_CHARS : SHOT_PNG_MAX_CHARS);
  if (!tooBig && new TextEncoder().encode(JSON.stringify(frame)).length <= limit) return frame;
  const { shot: _dropped, ...rest } = frame;
  return rest as T;
}
export const zShot = z.object({
  /** The image, base64. The name is old: it is a JPEG when `fmt` is "jpeg" (lean tab), a PNG otherwise. */
  png: z.string().max(SHOT_PNG_MAX_CHARS).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  fmt: z.enum(["png", "jpeg"]).optional(),
  w: z.int().min(1).max(8000), h: z.int().min(1).max(8000),
  dpr: z.number().min(0.1).max(8), // a shot downscaled to 1568 px on a wide / zoomed-out screen has a ratio well under 0.5
  rects: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).max(5000),
  masked_ids: z.array(z.int().min(0)).max(20_000),
  epoch: z.int().min(0),
  page_sig: z.string().regex(/^[0-9a-f]{16}$/),
});
export type Shot = z.infer<typeof zShot>;
/** A shot as zShot accepts it, plus the size cap of its format (a JPEG is held to a lower one). */
export const shotWithinCap = (s: { png: string; fmt?: "png" | "jpeg" | undefined }): boolean => s.png.length <= (s.fmt === "jpeg" ? SHOT_JPEG_MAX_CHARS : SHOT_PNG_MAX_CHARS);

export const zClientFrame = z.discriminatedUnion("t", [
  /**
   * A4 (D-core3-a4-1): the first frame of every socket. Which wire protocol (shared ext-build.ts PROTOCOL_VERSION) and
   * which build (`<sha>[+dirty]@<MMDD-HHMMSS>`) this extension is. A different protocol = the server refuses the run.
   */
  z.object({ t: z.literal("hello"), run_id: z.string(), seq: zSeq, protocol: z.int().min(0).max(1000), build: z.string().max(80) }),
  z.object({
    t: z.literal("snapshot"), run_id: z.string(), seq: zSeq, snapshot: obj, epoch: z.int().min(0),
    /** EXTENSION X12: `location.host` of the run tab's top frame (lowercase, no port for 443), for new-site checks. */
    host: z.string().max(253).regex(/^[a-z0-9.-]+(:[0-9]{1,5})?$/).optional(),
    /** CORE2-5 A4: the browser tab the snapshot was taken in. The server pins the run to the first one (runs.tab_id). */
    tab_id: z.int().min(0).optional(),
    /** CORE3-B5: HTTP status of the tab's main document (`responseStatus`), when the browser gives one. Additive: absent = unknown. */
    status: z.int().min(100).max(599).optional(),
    /** Live run 5: the tab shows a JSON / text document the browser draws itself (no page script; nothing more loads). Additive. */
    raw_doc: z.literal(true).optional(),
    /** Q6: a masked, verified screenshot of this page (quality mode). Additive; a bad value parses to absent. */
    shot: zShot.optional().catch(undefined),
  }),
  z.object({
    t: z.literal("result"),
    run_id: z.string(),
    seq: zSeq,
    ok: z.boolean(),
    failure: z.string().regex(/^[a-z_]{1,40}$/).optional(),
    /** D-core3-a1-2: with failure `gate`: the gate kind the refused control matched (absent: none matched; the server decides). */
    gate_kind: zHandoverKind.optional(),
    check: zCheck.optional(),
    /** B3: ms the extension took for this act, the wait for the page to be ready included (the run log's speed metric). */
    // A metric must never cost the frame: a bad value (clock step, laptop sleep) parses to absent, not to a dropped result.
    ms: z.int().min(0).max(600_000).optional().catch(undefined),
    /**
     * EXTENSION X13: with failure `away` only: the host the run tab is on, outside the allow-list (sign-in or an
     * outside page). Host only, never a path, query or page content; absent when the browser hides it.
     */
    host: z.string().max(253).regex(/^[a-z0-9.-]+$/).optional(),
    /**
     * Never-stuck: with a refusal decided on a cached fact (`open_not_allowed`): the version of the copy that decided
     * (`factVersion` of the allow-list). The server compares it with its own: a different version = a stale copy, the
     * same = a real no. A bad value parses to absent (never costs the frame).
     */
    ver: zFactVer.optional().catch(undefined),
    /** D-dialog1: the site's native boxes this act opened (kind, who answered, message length). With failure `dialog`: a prompt waits for the user (no snapshot). */
    dialogs: zSiteDialogs,
  }),
  z.object({ t: z.literal("gate"), run_id: z.string(), seq: zSeq, gate: zHandoverKind }),
  z.object({
    t: z.literal("continue"), run_id: z.string(), seq: zSeq,
    /**
     * EXTENSION M10 I5: the extension saw a LOGIN / OTP / CAPTCHA gate finished on the page (its field gone, the page
     * moved, stable) and went on by itself. Absent: the user pressed the button. Never on SUBMIT / PAYMENT (D-108).
     */
    auto: z.literal(true).optional(),
    /** D-rev24 (2): the extension's own continue after an approved click (`approved` ok): never a panel press. */
    after_click: z.literal(true).optional(),
    press_id: zPressId.optional(),
  }),
  /**
   * D-core2-2d (D-cc2): the user pressed Yes in the side panel at an approve gate (`gate` frame with `approve`). The
   * server takes it as the chat's [Yes] for `gate_id` (the controller's `approve`): it sends `approve_click`, never
   * for another gate. The extension keeps its SUBMIT gate open (approve_click needs it).
   */
  z.object({ t: z.literal("approve"), run_id: z.string(), seq: zSeq, gate_id: z.string().min(1).max(64), press_id: zPressId.optional() }),
  z.object({ t: z.literal("manual_step"), run_id: z.string(), seq: zSeq, step: zManualStep }),
  /**
   * M12 J3: the answer to `approve_click`. ok: the element was clicked (a `continue` follows, as after the user's
   * button). Not ok: nothing was clicked (`page_changed`, `not_found`, `no_gate`, `refused`, ...): the server asks again.
   */
  z.object({
    t: z.literal("approved"), run_id: z.string(), seq: zSeq, ok: z.boolean(), failure: z.string().regex(/^[a-z_]{1,40}$/).optional(),
    /** D-dialog1: a box the approved press opened and FINORCH pressed OK on (the user's Yes covers it). */
    dialogs: zSiteDialogs,
  }),
  /** M12 J4: the answer to `secret_fill`: the password field was filled (ok) or not (no value, no single field). */
  z.object({ t: z.literal("secret_filled"), run_id: z.string(), seq: zSeq, ok: z.boolean() }),
  z.object({ t: z.literal("control"), run_id: z.string(), seq: zSeq, action: zControlAction, press_id: zPressId.optional() }),
  /**
   * Feature #7 (D-ext1): the answer to `extract`. `structure` (scan) carries labels and shapes only; `result` (read)
   * carries the cell values for CODE on the server (R2: never a prompt, a log or an audit row); `clicked` (next).
   * `error`: a short code (`no_page`, `bad_request`, `read_failed`, `refused`), never page text.
   */
  z.object({
    t: z.literal("extract_reply"),
    run_id: z.string(),
    seq: zSeq,
    req_id: zReqId,
    ok: z.boolean(),
    structure: zPageStructure.optional(),
    result: zReadResult.optional(),
    clicked: z.boolean().optional(),
    error: z.string().regex(/^[a-z_]{1,40}$/).optional(),
  }),
]);
export type ClientFrame = z.infer<typeof zClientFrame>;

/**
 * M10 I5: the gate kinds the extension may end by itself when the page shows the step finished. SUBMIT, PAYMENT and
 * every signing kind are never ended by code: the user's own press is the signal there (D-108, R4).
 */
const AUTO_CONTINUE_GATES: readonly string[] = ["LOGIN", "OTP", "CAPTCHA"];
export const mayAutoContinue = (kind: string | null | undefined): boolean => !!kind && AUTO_CONTINUE_GATES.includes(kind);
/**
 * M12 J3 (D-cc2): gate kinds that become an approve gate ("Click Submit on <site>?" [Yes] [No, do this instead]; on
 * Yes the extension clicks). SUBMIT only: PAYMENT, OTP, CAPTCHA, DSC, EVC, AADHAAR, GSK and LOGIN stay the user's (R4).
 */
export const APPROVE_GATES: readonly string[] = ["SUBMIT"];
/**
 * D-stop (login by code): `login` = code's own press of a LOGIN gate's Login button after it filled the saved password (never a
 * card's [Yes]). Every other kind (PAYMENT, OTP, CAPTCHA, signing) is never approved.
 */
export const mayApprove = (kind: string | null | undefined, o: { login?: boolean } = {}): boolean =>
  !!kind && (APPROVE_GATES.includes(kind) || (o.login === true && kind === "LOGIN"));
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** A client frame before the socket adds `run_id` and `seq`. */
export type OutFrame = DistributiveOmit<ClientFrame, "run_id" | "seq">;

/** Gates a training run saves as a gate step (v3: no BLOCKED / MISSING_DATA / PORTAL_DOWN). */
export const zStepGate = z.enum(ENUMS.gateKind);

// ── C3a TallyPrime (D-157): app page -> extension, read only ───────────────────────────────────────────────
// The extension reads TallyPrime on the user's own computer (http://127.0.0.1:9000, optional host permission asked
// when the user presses "connect"). Only three read requests exist (whitelist in apps/extension/src/tally.ts); no
// frame can carry a request body, so nothing can be written into Tally. R2/R3: the data goes into a CSV file of the
// work session; the AI and the chat learn only the file name, the row count and the column names.

export const TALLY_KINDS = ["companies", "ledgers", "daybook"] as const;
export const zTallyKind = z.enum(TALLY_KINDS);
export type TallyKind = z.infer<typeof zTallyKind>;

const zDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "a real date");
/** Longest day book range in one export (one year and a day: a leap year). */
export const TALLY_MAX_DAYS = 366;

/** `{t:"tally_test"}`: ask for the permission when it is missing (a small FINORCH window), then test the link. */
export const zTallyTest = z.strictObject({ t: z.literal("tally_test") });

/** `{t:"tally_export", kind, from?, to?}`: one read; `daybook` needs `from` and `to` (dates, at most 366 days). */
export const zTallyExport = z
  .strictObject({ t: z.literal("tally_export"), kind: zTallyKind, from: zDay.optional(), to: zDay.optional() })
  .superRefine((m, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: "custom", path: ["from"], message });
    if (m.kind !== "daybook") {
      if (m.from !== undefined || m.to !== undefined) bad("dates are for the day book only");
      return;
    }
    if (m.from === undefined || m.to === undefined) return bad("the day book needs from and to");
    const days = (Date.parse(m.to) - Date.parse(m.from)) / 86_400_000;
    if (days < 0) bad("from is after to");
    else if (days >= TALLY_MAX_DAYS) bad(`at most ${TALLY_MAX_DAYS} days`);
  });
export type TallyExport = z.infer<typeof zTallyExport>;

/**
 * Why a Tally request did not work (words: TALLY_TERMS in connectors.ts). `no_permission` = the user did not allow
 * it; `not_reachable` = nothing answers on port 9000 (Tally closed, or its HTTP server is off: the two look the same);
 * `no_company` = Tally answers but no company is open.
 */
export const zTallyError = z.enum(["no_permission", "not_reachable", "timeout", "too_big", "no_company", "bad_reply", "tally_error"]);
export type TallyError = z.infer<typeof zTallyError>;

export const zTallyTestReply = z.union([
  z.strictObject({ ok: z.literal(true), companies: z.int().min(1).max(1000) }),
  z.strictObject({ ok: z.literal(false), error: zTallyError }),
]);
export type TallyTestReply = z.infer<typeof zTallyTestReply>;

/** Largest CSV the extension hands to the app page (the session file cap is 10 MB). */
export const TALLY_CSV_MAX = 10 * 1024 * 1024;
const zColumn = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
/**
 * One export as a CSV file. `csv` holds real values: it goes only to the user's own app page, which uploads it to
 * the work session's files (POST /api/sessions/:id/files). Only `name`, `rows` and `columns` may reach the AI.
 */
export const zTallyFile = z.strictObject({
  name: z.string().regex(/^file\.tally_[a-z]+$/),
  file_name: z.string().regex(/^tally-[a-z]+(-\d{4}-\d{2}-\d{2}){0,2}\.csv$/),
  csv: z.string().max(TALLY_CSV_MAX),
  rows: z.int().min(0),
  columns: z.array(zColumn).min(1).max(20),
});
export type TallyFile = z.infer<typeof zTallyFile>;

export const zTallyExportReply = z.union([
  z.strictObject({ ok: z.literal(true), file: zTallyFile }),
  z.strictObject({ ok: z.literal(false), error: zTallyError }),
]);
export type TallyExportReply = z.infer<typeof zTallyExportReply>;

/** The value name of an export's file (the only name the AI sees): `file.tally_ledgers`. */
export const tallyFileName = (kind: TallyKind) => `file.tally_${kind}`;
