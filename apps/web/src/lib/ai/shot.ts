/**
 * Q6 (D-vision: masked screenshots): the ONE gate between a screenshot from the extension and a model. `acceptShot`
 * returns a `VerifiedShot` only when every check passes; otherwise a reason code and NO image (fail closed). Nothing
 * here stores or logs the image: the caller keeps it in a local for one call.
 *
 *  1. quality mode is on (else the frame is dropped at once, unread);
 *  1b. the page is not a gate page (captcha, OTP, payment, login...: the same scanGates the engine and the extension use):
 *     a captcha image or a payment page is the user\'s (R4) and never reaches a model, however well it is masked;
 *  2. the frame matches the snapshot the model gets (page_sig, epoch when known);
 *  3. every field the snapshot lists (textbox, combobox, file, secret) was named covered (`masked_ids`);
 *  4. every element with DYNAMIC text (the snapshot kept only its shape, not its words: a sent bubble, a chat row, an
 *     echoed value) and every element whose text holds a value of the run was named covered;
 *  5. the PNG decodes and each rectangle the extension sent is black in the pixels (verifyBlack), checked HERE again.
 * What this gate does NOT know: where the boxes sit on the page. It trusts the geometry the extension sent (rects, dpr) and
 * the ids it names as covered; it checks that those rectangles are black and that no required id is missing. The extension
 * draws the boxes, re-checks them after the capture and drops the frame when they moved (page/mask.ts, page/vision.ts).
 * R2/R3: static page text may be seen; every input, every dynamic text and every echoed value is a black box.
 */
import { scanGates, verifyBlack, withoutSessionText, type PrefixTags, type Snapshot } from "@orchesh/snapshot";
import { shotWithinCap, zShot } from "@orchesh/shared";
import { qualityFirst } from "../policy";
import { decodePng } from "./png";
import { jpegSize } from "./jpeg";

export interface VerifiedShot {
  readonly png: string;
  /** Lean tab: the media type of `png` (the field name is old). */
  readonly mime: "image/png" | "image/jpeg";
  readonly w: number;
  readonly h: number;
  /** Image tokens as the API counts them (ceil(w/28) * ceil(h/28), platform.claude.com vision docs; an estimate before any downscale): for the log line and the bench; ai_usage has the real count (R11). */
  readonly tokens: number;
  readonly boxes: number;
  readonly __verified: true;
}
export type ShotVerdict = { ok: true; shot: VerifiedShot } | { ok: false; reason: ShotRefusal };
export type ShotRefusal = "off" | "malformed" | "other_page" | "field_not_covered" | "echo_not_covered" | "unreadable_png" | "size_mismatch" | "not_black" | "gate_page";

const FIELD_ROLES: ReadonlySet<string> = new Set(["textbox", "combobox", "file"]);

/** Ids of elements whose text the run's value tags change (an echoed value: "Hi chinnu", a sent bubble, a PAN on a receipt page). */
export function echoIds(snap: Snapshot, tags: { exact: ReadonlyMap<string, string>; prefix?: PrefixTags }): number[] {
  const masked = withoutSessionText(snap, tags.exact, tags.prefix);
  const out: number[] = [];
  snap.els.forEach((e, i) => {
    const m = masked.els[i]!;
    if (m.label !== e.label || m.selected !== e.selected || (e.options?.length ?? 0) !== (m.options?.length ?? 0)) out.push(e.id);
  });
  return out;
}

/** Elements whose text the snapshot did not keep (shape only, no label): dynamic page text. A model's picture must not show it (R3). */
export function dynamicIds(snap: Snapshot): number[] {
  return snap.els.filter((e) => e.shape !== undefined && e.label === undefined).map((e) => e.id);
}

/** Every id the extension must cover in a screenshot: dynamic text and echoed values (fields are covered by role and need no ask). */
export function shotIds(snap: Snapshot, tags: { exact: ReadonlyMap<string, string>; prefix?: PrefixTags }): number[] {
  return [...new Set([...dynamicIds(snap), ...echoIds(snap, tags)])].sort((a, b) => a - b);
}

/** True when the page shows a gate or is fill-first (captcha / login with ordinary fields): no screenshot of it goes to a model (R4). */
export function isGatePage(snap: Snapshot): boolean {
  const scan = scanGates(snap);
  return scan.gates.length > 0 || scan.fillFirst;
}

export function acceptShot(raw: unknown, snap: Snapshot, tags: { exact: ReadonlyMap<string, string>; prefix?: PrefixTags }, o: { epoch?: number } = {}): ShotVerdict {
  if (!qualityFirst()) return { ok: false, reason: "off" };
  if (isGatePage(snap)) return { ok: false, reason: "gate_page" };
  const p = zShot.safeParse(raw);
  if (!p.success) return { ok: false, reason: "malformed" };
  const s = p.data;
  if (s.page_sig !== snap.page_sig || (o.epoch !== undefined && s.epoch !== o.epoch)) return { ok: false, reason: "other_page" };
  const covered = new Set(s.masked_ids);
  if (snap.els.some((e) => (FIELD_ROLES.has(e.role) || e.secret) && !covered.has(e.id))) return { ok: false, reason: "field_not_covered" };
  if (shotIds(snap, tags).some((id) => !covered.has(id))) return { ok: false, reason: "echo_not_covered" };
  if (s.fmt === "jpeg") {
    // Lean tab: a JPEG. The server cannot read its pixels; the extension re-decoded the very bytes it sends and checked every
    // box black (page/vision.ts). Here: a real JPEG of the claimed size, not over the cap, and the same cover rules as above
    // (every field and echo named covered, rectangles present).
    if (!shotWithinCap(s)) return { ok: false, reason: "malformed" };
    const dim = jpegSize(Buffer.from(s.png, "base64"));
    if (!dim) return { ok: false, reason: "unreadable_png" };
    if (dim.w !== s.w || dim.h !== s.h) return { ok: false, reason: "size_mismatch" };
    if (s.masked_ids.length > 0 && s.rects.length === 0) return { ok: false, reason: "not_black" };
    return { ok: true, shot: { png: s.png, mime: "image/jpeg", w: s.w, h: s.h, tokens: Math.ceil(s.w / 28) * Math.ceil(s.h / 28), boxes: s.rects.length, __verified: true } };
  }
  const img = decodePng(Buffer.from(s.png, "base64"));
  if (!img) return { ok: false, reason: "unreadable_png" };
  if (img.w !== s.w || img.h !== s.h) return { ok: false, reason: "size_mismatch" };
  const v = verifyBlack(img.rgba, img.w, img.h, s.rects, s.dpr);
  // A page with covered elements but no rectangle in the picture at all was not masked by any box we can see.
  if (!v.ok || (s.masked_ids.length > 0 && s.rects.length === 0)) return { ok: false, reason: "not_black" };
  return { ok: true, shot: { png: s.png, mime: "image/png", w: s.w, h: s.h, tokens: Math.ceil(s.w / 28) * Math.ceil(s.h / 28), boxes: s.rects.length, __verified: true } };
}
