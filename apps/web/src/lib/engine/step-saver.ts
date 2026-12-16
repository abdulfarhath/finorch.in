/**
 * FX5.4 Step saver (TRAINING_LOOP §3): builds the saved step of one working act, by code.
 *
 * | field  | from |
 * | id     | s01, s02 ... (TrainingLoopState.nextNo) |
 * | intent | the explorer's `reason` (tidied at the end) |
 * | page   | page signature of the snapshot the act ran on (the extension's hash of URL pattern + static labels) |
 * | target | role + label variants of the snapshot element the AI chose; no CSS, no XPath |
 * | value  | the value NAME (`session.x`), never a value; `option` for a SELECT by visible option text |
 * | expect | from the before / after snapshots and the extension's `result.check` |
 * | by     | ai / you / gate |
 *
 * Pure: no DB, no network. Never reads or holds a value (R2).
 */
import type { Check, Fieldmap, Gates, GateKind, RecipeStep } from "@orchesh/shared";
import { ENUMS, isSessionFileName, isSessionValueName, labelOfName, validatorOfName } from "@orchesh/shared";
import { diffSnapshots, gateOfControl, type Role, type SnapEl, type Snapshot } from "@orchesh/snapshot";

export const stepIdOf = (n: number) => `s${String(n).padStart(2, "0")}`;

const clean = (t: string) => t.replace(/\s+/g, " ").trim();
const strip = (t: string) => clean(t.replace(/[*:]+\s*$/, ""));

/**
 * Label variants of an element (1–3): its own label (and the label without a trailing `*` / `:`), else the nearest
 * heading or static text before it (a field without its own label), else `#<key>`, else role + position.
 */
const POSITIONAL = new Set(["link", "button", "tab"]);

export function labelsOf(
  snap: Snapshot | undefined, el: Pick<SnapEl, "id" | "role" | "label" | "key" | "drag"> | undefined, given: string[] = [],
  drop?: (label: string) => boolean,
): string[] {
  const out: string[] = [];
  const add = (t: string | undefined) => {
    const c = t ? clean(t).slice(0, 200) : "";
    if (c && !out.includes(c) && out.length < 3 && !drop?.(c)) out.push(c);
  };
  for (const g of given) { add(g); add(strip(g)); }
  if (el?.label) { add(el.label); add(strip(el.label)); }
  // Live run 4: a draggable item with no label (two columns "A" and "B" share the heading before them): its own stable
  // id first, so the replay drags and drops the same two items.
  if (!out.length && el?.drag && el.key) out.push(`#${el.key}`);
  // A link / button / tab with no label of its own: the heading before it is shared by every sibling ("Dashboard" for
  // each link of a list), so replay found no match or several. Those get the positional label (the resolver's last rule).
  if (!out.length && snap && el && !POSITIONAL.has(el.role)) {
    const i = snap.els.findIndex((e) => e.id === el.id);
    for (let j = i - 1; j >= 0 && j >= i - 4; j--) {
      const e = snap.els[j]!;
      if ((e.role === "text" || e.role === "heading") && e.label) { add(e.label); break; }
    }
  }
  // A control with no label but a stable site-written id (SnapEl.key, value-guarded in the snapshot) is saved as
  // `#<key>`: it survives new elements added before it, which the positional label does not.
  if (!out.length && el?.key) out.push(`#${el.key}`);
  if (!out.length && el) {
    const n = snap ? snap.els.filter((e) => e.role === el.role && e.id <= el.id).length : 1;
    out.push(`${el.role} ${n}`); // shortcut: positional label for an unlabeled element — upgrade: keep a stable neighbour fingerprint
  }
  return out;
}

/**
 * R4 (6 Dec 2026): labels of a step the USER recorded while stuck (manual_step). Like labelsOf, but a label whose
 * text is a session value (`isValueText`, by textHash like the AI's steps in settleAct) is never kept: the chat row
 * "chinnu" found by searching the typed name. The step then keeps the other labels, a heading, `#<key>` or its
 * position. `echo` = a label was dropped (the intent then names no label: manualIntent).
 */
export function manualLabels(
  snap: Snapshot | undefined, el: Pick<SnapEl, "id" | "role" | "label" | "key"> | undefined, given: string[],
  isValueText: (text: string) => boolean,
): { labels: string[]; echo: boolean } {
  let echo = false;
  const labels = labelsOf(snap, el, given, (t) => {
    const hit = isValueText(t);
    if (hit) echo = true;
    return hit;
  });
  return { labels, echo };
}

/**
 * Intent of a user-recorded step: what the user did ("click New Registration"), not the AI's stuck reason, which
 * often describes a failure. A positional label ("button 3") gives the stuck reason instead. R4: when a label was a
 * session value (`echo`), a neutral text with the role only, so the value never reaches the recipe.
 */
export function manualIntent(m: { op: string; role: string; label: string[]; echo?: boolean }, stuckIntent?: string): string {
  const op = m.op.toLowerCase();
  if (m.echo) return `${op} the ${m.role} that shows a session value`.slice(0, 120);
  return m.label[0] && !/^[a-z]+ \d+$/.test(m.label[0]) ? `${op} ${m.label[0]}`.slice(0, 120) : (stuckIntent ?? op);
}

/**
 * What a click did to the page, from the snapshot it ran on and the snapshot after it:
 * - `changed`: something the snapshot can show is different (another page, new or gone elements, a state, a text);
 * - `none`: the page is the same in every respect the snapshot has: no proof the click did anything;
 * - `unsettled`: the address changed but the elements under it are the old page's. A single-page app changes its
 *   address first and draws the new page later (or goes back): this look came too early to judge.
 * The page signature is not used alone: it also changes with the address, which is no proof of a new page.
 */
// shortcut: "no effect" = the value-blind snapshot is the same before and after; a click whose effect the snapshot cannot show (a video starts, a canvas redraws) is counted as not working and goes to the user's step — upgrade: the extension reports a page-side effect signal (DOM mutation count, network request started) in `result.check`
type ClickEffect = "changed" | "none" | "unsettled";
export function clickEffect(before: Snapshot | undefined, after: Snapshot, check: Check | undefined, o: { search?: boolean } = {}): ClickEffect {
  if (!before) return "changed"; // nothing to compare with: no verdict against the click
  const d = diffSnapshots(before, after);
  if (before.url_path !== after.url_path) return d.fresh.size === 0 && d.gone === 0 ? "unsettled" : "changed";
  // CORE3-A2 (plan row 2): a search control counts as done only on real evidence: the address changed (above) or a
  // results list appeared (2 or more new links / rows). Closing the suggestion list changes the page but is not a search.
  if (o.search) return resultsAppeared(after, d.fresh) ? "changed" : "none";
  if (check && (check.target_after === null || check.state_before !== check.state_after)) return "changed";
  const view = (s: Snapshot) => JSON.stringify([s.page_sig, s.els.map((e) => ({ ...e, id: 0 })), s.text_hashes]);
  return view(before) === view(after) ? "none" : "changed";
}

/**
 * CORE3-A2: the element is the SUBMIT control of a search (the search flag on a button). A search text box or combobox is
 * not: clicking it only focuses it or opens its suggestions, which is a normal click (rule 15), never a "search that did not run".
 */
export const isSearchSubmit = (e: Pick<SnapEl, "role" | "search"> | undefined): boolean => e?.search === true && e.role === "button";

/**
 * Live run 6 (order-form-nosubmit): a radio or checkbox is a choice on the same page. A click on one whose label is a
 * value of this run ("Medium" for the Size the order gave) opens no item, so it gets no open_item postcondition: the
 * click's own check (the box's state changed) decides. Before, every such click "failed" its open_item check, was never
 * saved, and the run ended with only the typed name in its steps although the page showed both choices made.
 */
export const isChoiceControl = (role: string | undefined): boolean => role === "radio" || role === "checkbox";

/** CORE3-A2: two or more new links or list rows = a results region appeared (structure, no words). */
function resultsAppeared(after: Snapshot, fresh: ReadonlySet<number>): boolean {
  return after.els.filter((e) => fresh.has(e.id) && (e.role === "link" || e.row === true)).length >= 2;
}

/**
 * Does the act's result pass (CONTRACT §5.2 suggested rule)? `why` = a plain reason when it does not.
 * `effect` (CLICK, training): a click with no visible effect, or one looked at too early, is not proof that it worked.
 */
export function expectPasses(op: string, ok: boolean, check: Check | undefined, failure?: string, effect?: ClickEffect): { pass: boolean; why?: string } {
  if (!ok && failure === "not_typed") return { pass: false, why: "the text did not show in the box (tried typing, pasting and an input event)" };
  // Live run 4 (article-edit): the page does not let anyone type there (a read-only or disabled box: an encyclopedia site shows "View source" when editing is blocked).
  if (!ok && failure === "no_match" && op === "TYPE") return { pass: false, why: "the box takes no typing (it is read-only or disabled on this page)" };
  if (!ok && failure === "no_effect") return { pass: false, why: "the page did not change after the click (tried a pointer click, a click on the element and the Enter key)" };
  if (!ok) return { pass: false, why: failure ? failure.replace(/_/g, " ") : "the action failed" };
  if (!check) return { pass: true };
  if (op === "TYPE" || op === "SELECT") {
    if (check.new_error) return { pass: false, why: "the page showed an error after it" };
    if (consumed(op, check)) return { pass: true };
    if (check.state_after !== undefined && check.state_after !== "filled") return { pass: false, why: `the field is ${check.state_after} after it` };
    return { pass: true };
  }
  if (op === "UPLOAD") return check.new_error ? { pass: false, why: "the page showed an error after the upload" } : { pass: true };
  if (op === "CLICK") {
    if (!check.page_changed && check.new_error) return { pass: false, why: "the page showed an error and did not move on" };
    if (effect === "none") return { pass: false, why: "the page did not change after the click" };
    if (effect === "unsettled") return { pass: false, why: "the address changed but the page under it stayed the same" };
    return { pass: true };
  }
  return { pass: true };
}

/**
 * A chip / tag input (a mail "To" box): the page took the typed text out of the field and drew it as a new element,
 * so the field is empty again but the page has changed. Not a failed TYPE.
 */
// shortcut: "empty after TYPE + the page's controls changed" counts as taken by the page — upgrade: the extension reports the chip it saw appear next to the field
const consumed = (op: string, check: Check | undefined) => op === "TYPE" && check?.state_after === "empty" && check.page_changed && !check.new_error;

/** `expect` of a saved step, from the before page and the after snapshot. */
export function expectOf(op: string, beforeSig: string, after: Snapshot, check: Check | undefined): NonNullable<RecipeStep["expect"]> {
  if (consumed(op, check)) return { no_field_error: true };
  if (op === "TYPE" || op === "SELECT" || op === "UPLOAD") return { state: "filled", no_field_error: true };
  const changed = check ? check.page_changed : after.page_sig !== beforeSig;
  if (changed) return { next_page: after.page_sig };
  return check && check.target_after !== null ? { no_field_error: true } : {};
}

/** One saved action step (by ai or you). */
export function actionStep(s: {
  id: string; intent: string; page: string; role: string; labels: string[]; op: "CLICK" | "TYPE" | "SELECT" | "UPLOAD" | "DRAG";
  value?: string; option?: string; file?: string; expect: NonNullable<RecipeStep["expect"]>; by: "ai" | "you";
  /** Live run 4: DRAG's drop place (role + labels, like the target). */
  to?: { role: string; labels: string[] };
}): RecipeStep {
  const step: RecipeStep = {
    id: s.id, intent: (clean(s.intent) || `${s.op.toLowerCase()} ${s.labels[0] ?? ""}`).slice(0, 80), page: s.page,
    target: { role: s.role.slice(0, 40), label: s.labels.slice(0, 3) }, op: s.op, expect: s.expect, gate: null, by: s.by,
  };
  if (s.value && (s.op === "TYPE" || s.op === "SELECT")) step.value = s.value;
  if (s.option !== undefined && s.op === "SELECT" && !s.value) step.option = s.option.slice(0, 120);
  if (s.file && s.op === "UPLOAD") step.file = s.file;
  if (s.op === "DRAG") step.to = { role: (s.to?.role ?? "text").slice(0, 40), label: (s.to?.labels.length ? s.to.labels : [s.to?.role ?? "text"]).slice(0, 3) };
  return step;
}

/**
 * Loop-guard key of an act: op + target (role, label; the id only for an unlabeled element) + value NAME / option /
 * file / url. Value-blind. The same key twice = the same action on the same target with no value difference.
 */
export function actKey(a: { op: string; value?: string; option?: string; file?: string; url?: string; target_id?: number }, el: Pick<SnapEl, "role" | "label"> | undefined): string {
  return [a.op, el?.role ?? "", el?.label ?? (a.target_id !== undefined ? `#${a.target_id}` : ""), a.value ?? a.option ?? a.file ?? a.url ?? ""].join("|");
}

const sameStep = (a: RecipeStep, b: RecipeStep) =>
  !a.gate && !b.gate && !a.extract && !b.extract && a.by === "ai" && b.by === "ai" && a.op === b.op && a.page === b.page && a.value === b.value && a.option === b.option && a.file === b.file
  && a.target?.role === b.target?.role && JSON.stringify(a.target?.label ?? []) === JSON.stringify(b.target?.label ?? [])
  && JSON.stringify(a.to ?? null) === JSON.stringify(b.to ?? null);

/**
 * Drops a step that repeats the AI step just before it on the same page (same op, target and value name): a click
 * the explorer repeated because it did not see the effect. One is kept. Gate steps and steps the user did are never
 * dropped; a repeat that moved to another page (`next_page` on the kept one) is a real second step and stays.
 */
export function collapseRepeats(steps: RecipeStep[], keep?: ReadonlySet<string>): RecipeStep[] {
  const out: RecipeStep[] = [];
  for (const s of steps) {
    const prev = out[out.length - 1];
    // EXT: the steps of a saved skill an extend run plays, and the iterations of a declared loop, are never folded.
    if (prev && !keep?.has(s.id) && !keep?.has(prev.id) && sameStep(prev, s) && !prev.expect?.next_page) continue;
    out.push(s);
  }
  return out;
}

export const isStepGate = (k: string): k is GateKind => (ENUMS.gateKind as readonly string[]).includes(k);

/** One saved gate step: the user does it (R4); on replay it is a your-turn stop. */
export const gateStep = (id: string, kind: GateKind, page: string): RecipeStep =>
  ({ id, intent: `you: ${kind.toLowerCase()}`, page, gate: kind, by: "gate" });

/** M12 J3 (D-rev12): only a button or a link is an approved click; anything else (a checkbox) is the user's. */
const APPROVE_ROLES = new Set(["button", "link"]);

/**
 * M12 J3 (D-rev12): the control a Yes clicks, from the element the AI or the detector named: role + label, or role +
 * site key when the label holds a session value (`isValueText`: R2, the label goes into cards, the saved step and the
 * signed script). Undefined (the your-turn card) for a password box, a role that is not a button or a link, or no
 * usable name.
 */
export function approveTargetFor(
  el: Pick<SnapEl, "role" | "label" | "key" | "secret">, isValueText: (text: string) => boolean,
): { role: string; label?: string; key?: string } | undefined {
  if (el.secret || !APPROVE_ROLES.has(el.role)) return undefined;
  const label = el.label?.slice(0, 200);
  if (label !== undefined && label.trim() && !isValueText(el.label!) && !isValueText(label)) return { role: el.role, label };
  return el.key !== undefined ? { role: el.role, key: el.key } : undefined;
}

/**
 * M12 J3 (D-cc2): a SUBMIT gate step that was an approve gate keeps the control it asked about (role + label, or
 * `#<key>`), so a replay asks "Click <label> on <site>?" again; a replay never clicks it without a Yes.
 */
export function approveStep(step: RecipeStep, g: { kind: string; target?: { role: string; label?: string; key?: string } }): RecipeStep {
  const t = g.target;
  const label = t?.label ?? (t?.key ? `#${t.key}` : undefined);
  if (g.kind !== "SUBMIT" || !t || !label || !APPROVE_ROLES.has(t.role)) return step;
  return { ...step, intent: `approve: click ${label}`.slice(0, 80), target: { role: t.role, label: [label.slice(0, 200)] } };
}

/** M12 J3: the control a saved approve step asks about (replay), or undefined for any other step. */
export function approveTargetOf(step: RecipeStep | undefined): { role: string; label?: string; key?: string } | undefined {
  const l = step?.gate === "SUBMIT" ? step.target?.label[0] : undefined;
  if (!step?.target || !l || !APPROVE_ROLES.has(step.target.role)) return undefined;
  return l.startsWith("#") ? { role: step.target.role, key: l.slice(1) } : { role: step.target.role, label: l };
}

/** fieldmap.json + gates.json for the saved steps (the same cross-file rules writeSkillVersion checks). */
export function skillFilesOf(steps: RecipeStep[], labels: Map<string, string>): { fieldmap: Fieldmap; gates: Gates } {
  const fieldmap: Fieldmap = {};
  const gates: Gates = [];
  for (const s of steps) {
    if (s.gate) { gates.push({ kind: s.gate, where: { step_id: s.id, page: s.page } }); continue; }
    if ((s.op === "TYPE" || s.op === "SELECT") && s.value && isSessionValueName(s.value)) {
      const validator = validatorOfName(s.value);
      fieldmap[s.value] = {
        label: (labels.get(s.value) ?? labelOfName(s.value)).slice(0, 120), role: (s.target?.role ?? "textbox").slice(0, 40), required: true,
        ...(validator ? { validator } : {}),
      };
    }
  }
  return { fieldmap, gates };
}

/** `session.<snake>` / `file.<snake>` from free words (an AI or manual-step name that is not a valid name yet). */
export function nameFrom(prefix: "session" | "file", words: string): string {
  let k = words.toLowerCase().replace(/^(session|file)\./, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 50);
  if (!/^[a-z]/.test(k)) k = `v_${k}`.replace(/_+$/, "");
  const name = `${prefix}.${k || "value"}`;
  return (prefix === "session" ? isSessionValueName(name) : isSessionFileName(name)) ? name : `${prefix}.value`;
}

const ROLES = new Set<string>(["textbox", "combobox", "checkbox", "radio", "file", "button", "tab", "link", "heading", "error", "text"]);
/** A target label the step saver made itself (`#<key>`, "button 3"): no words to read a gate from. */
const madeLabel = (role: string, l: string) => l.startsWith("#") || new RegExp(`^${role} \\d+$`).test(l.trim());

/**
 * P3d (D-145): code check of the saved steps after tidy, before the draft is written (no AI). Per action step:
 *   - it targets a gate control (gateOfControl on its role + labels: a password box, OTP, pay, final submit, a
 *     declaration): it becomes a gate step of that kind, so replay hands it to the user (R4) — never an act;
 *   - it has no `expect` (or an empty one): TYPE / SELECT get "filled, no field error", UPLOAD "no field error"; a
 *     CLICK is only noted (a default could fail a click that leaves the page);
 *   - it repeats the step just before it (same op, page, target, value name; no next_page on the first): the AI's
 *     repeat is dropped, the user's is only noted (a second "Next" on a list that keeps its signature is real).
 * Returns the steps and plain notes for the result card (counts only).
 */
export function checkSavedSteps(steps: readonly RecipeStep[]): { steps: RecipeStep[]; notes: string[] } {
  const out: RecipeStep[] = [];
  let gated = 0, filled = 0, noExpect = 0, dropped = 0, repeats = 0;
  for (const s0 of steps) {
    let s = s0;
    // A step the user did with no recorded target (human-done.ts, role "human") is not an action step.
    const action = !s.gate && !!s.op && !!s.target && ROLES.has(s.target.role);
    if (action) {
      const role = s.target!.role as Role;
      const hit = s.target!.label.filter((l) => !madeLabel(role, l)).map((l) => gateOfControl(role, l)).find(Boolean);
      if (hit) { gated++; out.push(gateStep(s.id, hit.kind, s.page)); continue; }
    }
    if (action && (!s.expect || Object.keys(s.expect).length === 0)) {
      if (s.op === "TYPE" || s.op === "SELECT") { s = { ...s, expect: { state: "filled", no_field_error: true } }; filled++; }
      else if (s.op === "UPLOAD") { s = { ...s, expect: { no_field_error: true } }; filled++; }
      else noExpect++;
    }
    const prev = out[out.length - 1];
    if (prev && action && !prev.expect?.next_page && sameTarget(prev, s)) {
      if (s.by === "ai") { dropped++; continue; }
      repeats++;
    }
    out.push(s);
  }
  const notes: string[] = [];
  if (gated) notes.push(`${gated} step(s) on a login, code, payment or submit control became your turn.`);
  if (filled) notes.push(`${filled} step(s) got a check that the field is filled.`);
  if (noExpect) notes.push(`${noExpect} click step(s) have no check of their result.`);
  if (dropped) notes.push(`${dropped} repeated step(s) were left out.`);
  if (repeats) notes.push(`${repeats} step(s) you did look like the step before them.`);
  return { steps: out, notes };
}

const sameTarget = (a: RecipeStep, b: RecipeStep) =>
  !a.gate && !b.gate && a.op === b.op && a.page === b.page && a.value === b.value && a.option === b.option && a.file === b.file
  && a.target?.role === b.target?.role && JSON.stringify(a.target?.label ?? []) === JSON.stringify(b.target?.label ?? []);
