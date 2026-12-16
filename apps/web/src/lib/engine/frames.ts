/**
 * Trust boundary for inbound frame payloads the loops use beyond zClientFrame (CONTRACT.md §5).
 * zClientFrame keeps `snapshot` as an open record and `failure` as any short string; these narrow both.
 */
import { z } from "zod";
import { zFieldState, zListKey, zShot, zTraceRole } from "@orchesh/shared";
import { looksLikeValue, SNAP_MAX_ELS, SNAP_MAX_HASHES, type Snapshot } from "@orchesh/snapshot";

const zHash = z.string().regex(/^[0-9a-f]{16}$/);
const zText = z.string().max(200);

const zEl = z.strictObject({
  id: z.int().min(0),
  role: zTraceRole,
  label: zText.optional(),
  shape: z.strictObject({ len: z.int().min(0), digits: z.boolean(), num: z.literal(true).optional() }).optional(),
  state: zFieldState.optional(),
  secret: z.literal(true).optional(),
  opts: z.int().min(0).optional(),
  options: z.array(zText).max(2000).optional(),
  selected: zText.optional(),
  layer: z.literal(true).optional(),
  icon: z.literal(true).optional(),
  /** D-rev35: a text item's side in a list / log (adapter geometry): out = right-aligned. Direction only. */
  dir: z.enum(["in", "out"]).optional(),
  reg: z.string().max(32).optional(),
  /**
   * A list / grid row shown as a button (@orchesh/snapshot `SnapEl.row`: a chat app's chat row). M3 C3: missing here,
   * every chat app snapshot with a chat row failed this strict schema and was dropped with no log (run …4642).
   */
  row: z.literal(true).optional(),
  /** D-choices: the options that are static page text (@orchesh/snapshot `SnapEl.shownOptions`); a subset of `options`. */
  shownOptions: z.array(z.string().max(200)).max(500).optional(),
  /** FAST-LEARN C6: wholly outside the viewport (@orchesh/snapshot `SnapEl.off`). */
  off: z.literal(true).optional(),
  /** CORE3-A2: a search box / search-form button by markup (@orchesh/snapshot `SnapEl.search`). Missing here = snapshots dropped (M3 C3). */
  search: z.literal(true).optional(),
  /** CORE3-B5: on a search box: Enter may be pressed here (@orchesh/snapshot `SnapEl.enter`, the shared `mayPressEnterOn`). */
  enter: z.literal(true).optional(),
  /** CORE3-B5: on a search box: the path its form sends to (@orchesh/snapshot `SnapEl.action`). */
  action: z.string().max(200).regex(/^\/[^?#]*$/).optional(),
  /** Stable site-written id of a control with no label (@orchesh/snapshot `SnapEl.key`, D-150). */
  key: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  /** Live run 4: a draggable item or inside one (@orchesh/snapshot `SnapEl.drag`, markup only). */
  drag: z.literal(true).optional(),
  /** Live run 7: a link to a playlist / Mix (@orchesh/snapshot `SnapEl.playlist`, markup only: a `list=` query). */
  playlist: z.literal(true).optional(),
  /** Replay-lists: the list (markup descriptor) and item place of a link / button in a repeated list (`SnapEl.list` / `item`). */
  list: zListKey.optional(),
  item: z.int().min(0).max(10_000).optional(),
}).transform((el) => {
  // Value guard again on the server (docs/03 V8): the snapshotter drops value-looking text, but the frame comes
  // from outside. Such text is stripped here, so it never reaches the resolver, the AI table or a log.
  if (el.label !== undefined && looksLikeValue(el.label)) delete el.label;
  if (el.selected !== undefined && looksLikeValue(el.selected)) delete el.selected;
  if (el.key !== undefined && looksLikeValue(el.key)) delete el.key;
  if (el.action !== undefined && looksLikeValue(el.action)) delete el.action;
  if (el.list !== undefined && looksLikeValue(el.list)) { delete el.list; delete el.item; }
  if ((el.list === undefined) !== (el.item === undefined)) { delete el.list; delete el.item; }
  if (el.options) el.options = el.options.filter((o) => !looksLikeValue(o));
  // D-choices: an option is listed by label only when it is one of the element's own (checked) options.
  if (el.shownOptions) { const own = new Set(el.options ?? []); el.shownOptions = el.shownOptions.filter((o) => own.has(o) && !looksLikeValue(o)); if (!el.shownOptions.length) delete el.shownOptions; }
  return el;
});

/** Mirror of `Snapshot` in @orchesh/snapshot (value-blind: labels, shapes, states; never values). */
export const zSnapshot: z.ZodType<Snapshot> = z.strictObject({
  page_sig: zHash,
  url_path: z.string().max(2048),
  els: z.array(zEl).max(SNAP_MAX_ELS), // the snapshotter cuts to this itself (core.ts capRaws)
  /** Server-only input for the static text counter; never passed to toTable() or the AI. */
  text_hashes: z.array(zHash).max(SNAP_MAX_HASHES),
});

/** Raw snapshot frame: the snapshot plus the extra top-level `epoch` (freshness token for the next `do`). */
export const zSnapshotFrame = z.object({
  snapshot: zSnapshot,
  epoch: z.int().min(0),
  /** X12: host of the run tab's top frame, port dropped (new-site checks, run page site). */
  host: z.string().max(253).regex(/^[a-z0-9.-]+(:[0-9]{1,5})?$/).transform((h) => h.replace(/:\d+$/, "")).optional(),
  /** CORE3-B5: HTTP status of the tab's main document, when the extension sent one (additive; a bad value parses to absent). */
  status: z.int().min(100).max(599).optional().catch(undefined),
  /** Live run 5: the tab shows a JSON / text document (a form echo service's answer): it has loaded, with no controls. Additive. */
  raw_doc: z.literal(true).optional().catch(undefined),
  /** Q6: the masked screenshot of this page (quality mode). Checked again by lib/ai/shot.ts before any model sees it; a bad value parses to absent. */
  shot: zShot.optional().catch(undefined),
});

/** `result.failure` values from the extension executor. */
export const zExecFailure = z.enum([
  "invalid_act", "stale_target", "occluded", "gate", "no_match", "value_expired",
  "file_unavailable", "exec_error", "no_page", "snapshot_failed",
  // v3 (CONTRACT.md §5.3, X6)
  "open_bad_url", "open_not_allowed", "open_not_granted", "human_step", "paused", "taken_over",
  // X13: the run tab is on a host outside the allow-list (sign-in, payment page); nothing ran, no snapshot.
  "away",
  // D-click2: a click whose page fingerprint did not change after every way (pointer, element, Enter key) was tried.
  "no_effect",
  // Owner 6 Dec 2026: the typed text is not in the box when the content script reads it back.
  "not_typed",
  // M12 J6: the user steered or said stop (abort_step): the act stopped; no snapshot follows.
  "aborted",
  // D-rev20: a pinned run's tab is gone; nothing ran, no snapshot. The gateway holds the run and hands it on as held.
  "tab_gone",
  // D-dialog1: the act opened the site's own prompt box (it asks for typed text): left for the user, the page is frozen, no snapshot.
  "dialog",
]);
export type ExecFailure = z.infer<typeof zExecFailure>;

/** v3: failures after which the extension sends NO snapshot (CONTRACT.md §5.3, §8 b). */
export const NO_SNAPSHOT: ReadonlySet<string> = new Set<ExecFailure>([
  "no_page", "snapshot_failed", "gate", "open_bad_url", "open_not_allowed", "open_not_granted", "human_step", "paused", "taken_over",
  "away", "aborted", "tab_gone", "dialog",
]);
/** v3: the extension holds the run (pause, take over, human step): the act did not run. The loop stops quietly. */
export const HELD: ReadonlySet<string> = new Set<ExecFailure>(["human_step", "paused", "taken_over"]);
