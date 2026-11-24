// B5.3 snapshotter in the page (docs/03), one per frame. Builds the value-blind snapshot with @orchesh/snapshot and
// keeps the live element refs in memory for the executor (B5.4). Nothing here is stored or logged;
// field values never leave fromDom() (it reads only "filled?"), non-static text leaves only as a hash.
import type { GateKind } from "@orchesh/shared";
import { fromDom, scanGates, snapshot, type DomLike, type Snapshot } from "@orchesh/snapshot";
import { z } from "zod";
import { whenQuiet } from "./settle.ts";

const zHash = z.string().regex(/^[0-9a-f]{16}$/); // fnv64() output
export const zSnapshotRequest = z.object({
  type: z.literal("snapshot"),
  /** Page signature the static set belongs to. When given, the set is used only if this page has that signature. */
  page_sig: zHash.optional(),
  /** Static text set (A-18) from the server: hashes of text that may be shown as-is. */
  staticSet: z.array(zHash).max(20000),
  /** Wait for the DOM to go quiet first (short, capped): the page may still be drawing what the last act opened. */
  settle: z.boolean().optional(),
});
export type SnapshotRequest = z.infer<typeof zSnapshotRequest>;

export type SnapshotReply =
  | { ok: true; snapshot: Snapshot; epoch: number; acted_id?: number }
  | { ok: false; error: "bad_request" | "snapshot_failed" };

/** Freshness token: bumped on every snapshot. B5.4 acts only on refs from the epoch the server acted on. */
export let epoch = 0;
/** `refs[id]` = live element for snapshot element `id` of the current epoch. Content-script memory only. */
export let refs: readonly (Element | undefined)[] = [];
/** Element of the last executed act (FX5.3 expect check): the next snapshot reports its new id, then forgets it. */
let acted: Element | undefined;
export function markActed(el: Element): void {
  acted = el;
}

/** Gate controls of the current epoch (shared rules, R1): snapshot id -> gate kind. The executor refuses these. */
export let gated: ReadonlyMap<number, GateKind> = new Map();

/**
 * `true` = not rendered (display:none, closed <details>, content-visibility:hidden, detached): the whole subtree is
 * skipped. `"self"` = this element is not shown but a child may be: `visibility` is inherited and a child can set it
 * back to `visible` (Gmail's compose dock is a `visibility:hidden` wrapper around visible dialogs), and an element
 * without a box of its own can hold boxed children. Not opacity: styled checkboxes/radios are often opacity:0 inputs
 * under a visible label. aria-hidden and [hidden] are checked by the snapshot core itself.
 */
function isHidden(n: DomLike): boolean | "self" {
  if (!(n instanceof Element)) return false;
  const cs = getComputedStyle(n);
  if (cs.display === "contents") return false; // no box of its own; children are checked one by one
  if (cs.display === "none") return true;
  if (typeof n.checkVisibility === "function" && !n.checkVisibility()) return true; // in a subtree that is not rendered
  if (cs.visibility === "hidden" || cs.visibility === "collapse") return "self";
  if (n.getClientRects().length === 0) return n.childElementCount > 0 ? "self" : true;
  return false;
}

/**
 * Snapshot of this frame. The worker asks every frame it works in (top and same-origin child frames)
 * and merges them with frame-scoped ids (`mergeFrames`); each frame keeps its own refs and epoch.
 */
export function takeSnapshot(req: SnapshotRequest): SnapshotReply {
  const set = new Set(req.staticSet);
  try {
    const res = snapshot(fromDom(document.body, isHidden), {
      url: location.href,
      staticSet: (sig) => (req.page_sig === undefined || req.page_sig === sig ? set : undefined),
    });
    epoch += 1;
    refs = res.refs.map((r) => (r instanceof Element ? r : undefined));
    gated = scanGates(res.snapshot).controls;
    const id = acted ? refs.indexOf(acted) : -1;
    acted = undefined;
    return id >= 0 ? { ok: true, snapshot: res.snapshot, epoch, acted_id: id } : { ok: true, snapshot: res.snapshot, epoch };
  } catch {
    acted = undefined;
    refs = [];
    gated = new Map();
    epoch += 1;
    return { ok: false, error: "snapshot_failed" }; // no error text: it could quote page content
  }
}

/** Runtime message handler for `{type:"snapshot"}` from the service worker. Other messages are ignored. */
export function onSnapshotMessage(
  msg: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (r: SnapshotReply) => void,
): boolean {
  if (sender.id !== chrome.runtime.id || sender.tab) return false; // only our own service worker
  if ((msg as { type?: unknown } | null)?.type !== "snapshot") return false;
  const req = zSnapshotRequest.safeParse(msg);
  if (!req.success) return sendResponse({ ok: false, error: "bad_request" }), false;
  if (!req.data.settle) return sendResponse(takeSnapshot(req.data)), false;
  void whenQuiet().then(() => sendResponse(takeSnapshot(req.data)), () => sendResponse({ ok: false, error: "snapshot_failed" }));
  return true; // async reply
}
