// B5.3 snapshotter in the page (docs/03), one per frame. Builds the value-blind snapshot with @orchesh/snapshot and
// keeps the live element refs in memory for the executor (B5.4). Nothing here is stored or logged;
// field values never leave fromDom() (it reads only "filled?"), non-static text leaves only as a hash.
import type { GateKind } from "@orchesh/shared";
import { dirOfRects, fromDom, bubbleBox, scanGates, snapshot, type DomLike, type Snapshot } from "@orchesh/snapshot";
import { z } from "zod";
import { whenQuiet } from "./settle.ts";

const zHash = z.string().regex(/^[0-9a-f]{16}$/); // fnv64() output
const zSnapshotRequest = z.object({
  type: z.literal("snapshot"),
  /** Page signature the static set belongs to. When given, the set is used only if this page has that signature. */
  page_sig: zHash.optional(),
  /** Static text set (A-18) from the server: hashes of text that may be shown as-is. */
  staticSet: z.array(zHash).max(20000),
  /** Wait for the DOM to go quiet first (short, capped): the page may still be drawing what the last act opened. */
  settle: z.boolean().optional(),
});
export type SnapshotRequest = z.infer<typeof zSnapshotRequest>;

type SnapshotReply =
  | { ok: true; snapshot: Snapshot; epoch: number; acted_id?: number; status?: number; raw_doc?: true }
  | { ok: false; error: "bad_request" | "snapshot_failed" };

/**
 * CORE3-B5: the HTTP status of this frame's main document (`responseStatus` of the navigation entry), or undefined when the
 * browser does not give one (older browsers, a page restored from cache, an in-page change). A number only, never content.
 */
export function navStatus(perf: Pick<Performance, "getEntriesByType"> = performance): number | undefined {
  try {
    const s = (perf.getEntriesByType("navigation")[0] as { responseStatus?: number } | undefined)?.responseStatus;
    return Number.isInteger(s) && s! >= 100 && s! <= 599 ? s : undefined;
  } catch { return undefined; }
}

/**
 * Live run 5 (a form echo service): true when the tab shows a document the browser draws itself (JSON, plain text, XML, an image),
 * not an HTML page. Such a page has no page script and no controls, and it never "loads" any further: the server must not
 * take its empty control list for a page that is still loading. The content type only, never content.
 */
export function rawDocument(doc: Pick<Document, "contentType"> = document): boolean {
  const t = (doc.contentType ?? "").toLowerCase();
  return !!t && t !== "text/html" && t !== "application/xhtml+xml";
}

/** Freshness token: bumped on every snapshot. B5.4 acts only on refs from the epoch the server acted on. */
export let epoch = 0;
/** `refs[id]` = live element for snapshot element `id` of the current epoch. Content-script memory only. */
export let refs: readonly (Element | undefined)[] = [];
/**
 * What the last snapshot decided about page text, for the screenshot mask (Q6): `dyn` = elements whose text the snapshot did
 * NOT keep (shape only), `kept` = elements whose text it kept as a label, `statics` = the static hashes it used. The mask
 * boxes every text that is none of the kept ones, so picture and snapshot agree on what static page text is (R3).
 */
export const maskView: { dyn: ReadonlySet<Element>; kept: ReadonlyMap<Element, string>; statics: ReadonlySet<string> } = { dyn: new Set(), kept: new Map(), statics: new Set() };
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
export function isHidden(n: DomLike): boolean | "self" {
  if (!(n instanceof Element)) return false;
  const cs = getComputedStyle(n);
  if (cs.display === "contents") return false; // no box of its own; children are checked one by one
  if (cs.display === "none") return true;
  if (typeof n.checkVisibility === "function" && !n.checkVisibility()) return true; // in a subtree that is not rendered
  // A child that inherits visibility:hidden is "self" too, so its own text and role never count: only a child whose
  // OWN computed visibility is "visible" is read (Gmail compose dialog in its hidden dock).
  if (cs.visibility === "hidden" || cs.visibility === "collapse") return "self";
  if (n.getClientRects().length === 0) return n.childElementCount > 0 ? "self" : true;
  if (reshown(n) && !onScreen(n, cs)) return true;
  return false;
}

/**
 * This element sets `cursor:pointer` itself (its parent does not: the cursor is inherited). A page script's click
 * handler is not visible to a content script; a site's own pointer cursor is the next best sign (SPEC-3 M12). fromDom
 * asks only for list / grid rows and cells.
 */
function isPointer(n: DomLike): boolean {
  if (!(n instanceof Element) || getComputedStyle(n).cursor !== "pointer") return false;
  const p = n.parentElement;
  return !p || getComputedStyle(p).cursor !== "pointer";
}

/**
 * D-rev35/36/37: the side of a text item in a list / log / feed / scrolling region, by geometry only (dirOfRects,
 * bubbleBox). The BUBBLE is judged: the highest ancestor below the region that is still narrower than 90% of it (sites
 * nest several full-width wrappers and rows around a bubble; a timestamp inside an incoming bubble is lower). A region
 * that reads right to left swaps the sides. `reg` names the region by its role and a coarse place (stable between
 * snapshots), so the server can look at the message list only. An item outside a region gets nothing. Direction and a
 * name: no text is read.
 */
const REGION_ROLES = new Set(["log", "list", "feed"]);
let regionMemo = new WeakMap<Element, Element | null>();
let regionInfo = new Map<Element, { key: string; box: { left: number; right: number }; rtl: boolean }>();
let rectMemo = new WeakMap<Element, { left: number; right: number }>();
function regionOf(n: Element): Element | null {
  const memo = regionMemo.get(n);
  if (memo !== undefined) return memo;
  const p = n.parentElement;
  let r: Element | null = null;
  if (p && p !== document.body && p !== document.documentElement) {
    const role = (p.getAttribute("role") ?? "").trim().split(/\s+/)[0] ?? "";
    r = REGION_ROLES.has(role) || /auto|scroll|overlay/.test(getComputedStyle(p).overflowY) ? p : regionOf(p);
  }
  regionMemo.set(n, r);
  return r;
}
const rectOf = (e: Element) => {
  let r = rectMemo.get(e);
  if (!r) { const b = e.getBoundingClientRect(); r = { left: b.left, right: b.right }; rectMemo.set(e, r); }
  return r;
};
/** FAST-LEARN C6: the box has area and lies wholly above or below the viewport (geometry only). A 0x0 box is not "off". */
function isOff(n: DomLike): boolean {
  if (!(n instanceof Element)) return false;
  const r = n.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  const vh = window.innerHeight || document.documentElement.clientHeight;
  return r.bottom <= 0 || r.top >= vh;
}
function dirOf(n: DomLike): { dir?: "in" | "out"; reg: string } | undefined {
  if (!(n instanceof Element)) return undefined;
  const region = regionOf(n);
  if (!region) return undefined;
  let info = regionInfo.get(region);
  if (!info) {
    const c = rectOf(region);
    const role = (region.getAttribute("role") ?? "").trim().split(/\s+/)[0] || "scroll";
    info = { key: `${role}.${Math.round(c.left / 64)}.${Math.round((c.right - c.left) / 64)}`, box: c, rtl: getComputedStyle(region).direction === "rtl" };
    regionInfo.set(region, info);
  }
  const chain: { left: number; right: number }[] = [];
  for (let e: Element | null = n; e && e !== region && chain.length < 12; e = e.parentElement) chain.push(rectOf(e));
  const box = bubbleBox(chain, info.box);
  const dir = box ? dirOfRects(box, info.box, info.rtl) : undefined;
  return dir ? { dir, reg: info.key } : { reg: info.key };
}

// Per snapshot: is this element inside a part that a visibility:hidden wrapper shows again by its own style?
let reshownMemo = new WeakMap<Element, boolean>();
const isVisHidden = (v: string) => v === "hidden" || v === "collapse";
function reshown(n: Element): boolean {
  const got = reshownMemo.get(n);
  if (got !== undefined) return got;
  const p = n.parentElement;
  const r = !p ? false : isVisHidden(getComputedStyle(p).visibility) ? !isVisHidden(getComputedStyle(n).visibility) : reshown(p);
  reshownMemo.set(n, r);
  return r;
}

const LEAF_CONTROL = new Set(["a", "button", "input", "select", "textarea", "img"]);
/**
 * Really on screen, for an element inside a part that a hidden wrapper shows again: not transparent, not clipped away,
 * not parked outside the viewport, and a control has a box with area. Apps park menus, feedback forms and preloaded
 * dialogs inside hidden layers this way (offscreen at -10000px, opacity 0, clip rect(0 0 0 0), 0x0). A dialog the user
 * can see (Gmail compose) passes. A 0x0 container is kept: its children may overflow it, each is checked itself.
 */
function onScreen(n: Element, cs: CSSStyleDeclaration): boolean {
  if (Number(cs.opacity) === 0) return false;
  if (/rect\(\s*0(px)?[\s,]+0(px)?[\s,]+0(px)?[\s,]+0(px)?\s*\)/.test(cs.clip)) return false;
  const r = n.getBoundingClientRect();
  const area = r.width >= 1 && r.height >= 1;
  if (!area) return !(LEAF_CONTROL.has(n.tagName.toLowerCase()) || n.hasAttribute("role"));
  const vw = window.innerWidth || document.documentElement.clientWidth;
  const vh = window.innerHeight || document.documentElement.clientHeight;
  return r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh;
}

/**
 * Snapshot of this frame. The worker asks every frame it works in (top and same-origin child frames)
 * and merges them with frame-scoped ids (`mergeFrames`); each frame keeps its own refs and epoch.
 */
export function takeSnapshot(req: SnapshotRequest): SnapshotReply {
  const set = new Set(req.staticSet);
  try {
    reshownMemo = new WeakMap();
    regionMemo = new WeakMap();
    regionInfo = new Map();
    rectMemo = new WeakMap();
    const res = snapshot(fromDom(document.body, isHidden, isPointer, dirOf, isOff), {
      url: location.href,
      staticSet: (sig) => (req.page_sig === undefined || req.page_sig === sig ? set : undefined),
    });
    epoch += 1;
    refs = res.refs.map((r) => (r instanceof Element ? r : undefined));
    const dyn = new Set<Element>(), kept = new Map<Element, string>();
    res.snapshot.els.forEach((e, i) => {
      const r = refs[i];
      // kept: element -> the label the snapshot read (the only text of it the model may see). No label and no shape = no text at all: not owned.
      if (r) { if (e.label !== undefined) kept.set(r, e.label); else if (e.shape !== undefined) dyn.add(r); }
    });
    maskView.dyn = dyn; maskView.kept = kept; maskView.statics = set;
    gated = scanGates(res.snapshot).controls;
    const id = acted ? refs.indexOf(acted) : -1;
    acted = undefined;
    const status = navStatus();
    const raw = rawDocument();
    return { ok: true, snapshot: res.snapshot, epoch, ...(id >= 0 ? { acted_id: id } : {}), ...(status !== undefined ? { status } : {}), ...(raw ? { raw_doc: true as const } : {}) };
  } catch {
    acted = undefined;
    refs = [];
    maskView.dyn = new Set(); maskView.kept = new Map(); maskView.statics = new Set();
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
