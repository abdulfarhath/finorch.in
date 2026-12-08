/**
 * Q6 (D-vision: masked screenshots): the ONE gate between a screenshot from the extension and a model. `acceptShot`
 * returns a `VerifiedShot` only when every check passes; otherwise a reason code and NO image (fail closed). Nothing
 * here stores or logs the image: the caller keeps it in a local for one call.
 *
 *  1. quality mode is on (else the frame is dropped at once, unread);
 *  2. the frame matches the snapshot the model gets (page_sig, epoch when known);
 *  3. every field the snapshot lists (textbox, combobox, file, secret) was covered (`masked_ids`);
 *  4. every element whose text holds a value of the run (the same tags the table uses: exact and starts-with) was covered;
 *  5. the PNG decodes and each covered rectangle is black in the pixels (verifyBlack), checked HERE again, not trusted.
 * R2: static page text is allowed (R3); every input and every echoed value is a black box.
 */
import { verifyBlack, withoutSessionText, type PrefixTags, type Snapshot } from "@orchesh/snapshot";
import { zShot } from "@orchesh/shared";
import { qualityFirst } from "../policy";
import { decodePng } from "./png";

export interface VerifiedShot {
  readonly png: string;
  readonly w: number;
  readonly h: number;
  /** Image tokens as the API counts them (ceil(w/28) * ceil(h/28), platform.claude.com vision docs; an estimate before any downscale): for the log line and the bench; ai_usage has the real count (R11). */
  readonly tokens: number;
  readonly boxes: number;
  readonly __verified: true;
}
export type ShotVerdict = { ok: true; shot: VerifiedShot } | { ok: false; reason: ShotRefusal };
export type ShotRefusal = "off" | "malformed" | "other_page" | "field_not_covered" | "echo_not_covered" | "unreadable_png" | "size_mismatch" | "not_black";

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

export function acceptShot(raw: unknown, snap: Snapshot, tags: { exact: ReadonlyMap<string, string>; prefix?: PrefixTags }, o: { epoch?: number } = {}): ShotVerdict {
  if (!qualityFirst()) return { ok: false, reason: "off" };
  const p = zShot.safeParse(raw);
  if (!p.success) return { ok: false, reason: "malformed" };
  const s = p.data;
  if (s.page_sig !== snap.page_sig || (o.epoch !== undefined && s.epoch !== o.epoch)) return { ok: false, reason: "other_page" };
  const covered = new Set(s.masked_ids);
  if (snap.els.some((e) => (FIELD_ROLES.has(e.role) || e.secret) && !covered.has(e.id))) return { ok: false, reason: "field_not_covered" };
  if (echoIds(snap, tags).some((id) => !covered.has(id))) return { ok: false, reason: "echo_not_covered" };
  const img = decodePng(Buffer.from(s.png, "base64"));
  if (!img) return { ok: false, reason: "unreadable_png" };
  if (img.w !== s.w || img.h !== s.h) return { ok: false, reason: "size_mismatch" };
  const v = verifyBlack(img.rgba, img.w, img.h, s.rects, s.dpr);
  // A page with covered elements but no rectangle in the picture at all was not masked by any box we can see.
  if (!v.ok || (s.masked_ids.length > 0 && s.rects.length === 0)) return { ok: false, reason: "not_black" };
  return { ok: true, shot: { png: s.png, w: s.w, h: s.h, tokens: Math.ceil(s.w / 28) * Math.ceil(s.h / 28), boxes: s.rects.length, __verified: true } };
}
