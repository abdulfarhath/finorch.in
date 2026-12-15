// M12 J3 / J4 (D-cc2, D-cc1): which element of a fresh LOCAL look an approved click or a secret fill goes to. Pure:
// no chrome.*, no DOM. The look is never sent (a gate is open). Both match by meaning, not by an old id: the page
// must be the one the server saw (`page_sig`) and exactly ONE element must fit, else nothing is done.
import type { ApproveTarget } from "@orchesh/shared";
import { findLoginControl, sendControlOk, type GateScan, type Snapshot } from "@orchesh/snapshot";

export type Match = { id: number } | { failure: "page_changed" | "not_found" | "refused" };

/**
 * J3: the element the user approved. Same page fingerprint; one element with the same role and label (or key, when
 * it has no label); it must be a SUBMIT control of this page (never a PAYMENT / OTP / LOGIN / signing control), or, for a
 * Send the owner's words named (Part A, send-word), a control `sendControlOk` accepts: no other gate kind, next to a filled box.
 */
export function approveTargetIn(snap: Snapshot, scan: GateScan, target: ApproveTarget, pageSig: string): Match {
  if (snap.page_sig !== pageSig) return { failure: "page_changed" };
  const hits = snap.els.filter((e) => e.role === target.role && (target.label !== undefined ? e.label === target.label : e.label === undefined && e.key === target.key));
  if (hits.length !== 1) return { failure: "not_found" };
  const el = hits[0]!;
  // D-rev12: a button or a link only (a declaration checkbox is never an approved click).
  if (el.secret || el.state === "disabled" || (el.role !== "button" && el.role !== "link") || (scan.controls.get(el.id) !== "SUBMIT" && !sendControlOk(snap, el, scan))) return { failure: "refused" };
  return { id: el.id };
}

/**
 * J4: the login form's ONE password box: a secret text box that is a LOGIN control (an OTP / captcha box is of its
 * own kind). Two password boxes (sign up: "confirm password") = no fill: the user types them.
 */
export function secretBoxIn(snap: Snapshot, scan: GateScan, pageSig: string): Match {
  if (snap.page_sig !== pageSig) return { failure: "page_changed" };
  const boxes = snap.els.filter((e) => e.secret && e.role === "textbox" && scan.controls.get(e.id) === "LOGIN");
  return boxes.length === 1 ? { id: boxes[0]!.id } : { failure: "not_found" };
}

/**
 * D-stop (login by code): the Login button code may press after it filled the saved password. Same page fingerprint; the page's
 * ONE password box (the page checks it is filled); the target (role + label or key) is exactly findLoginControl's button (a plain login page: no
 * captcha, OTP or other gate, the user name filled, one Login button right after the box). Anything else: nothing is pressed.
 */
export function loginTargetIn(snap: Snapshot, scan: GateScan, target: ApproveTarget, pageSig: string): Match {
  if (snap.page_sig !== pageSig) return { failure: "page_changed" };
  // The snapshot keeps no state of a password box (V6): the page checks it holds a value before it presses (loginFilledHere).
  if (!("id" in secretBoxIn(snap, scan, pageSig))) return { failure: "refused" };
  const el = findLoginControl(snap, scan);
  if (!el) return { failure: "not_found" };
  const same = el.role === target.role && (target.label !== undefined ? el.label === target.label : el.label === undefined && el.key === target.key);
  return same ? { id: el.id } : { failure: "refused" };
}
