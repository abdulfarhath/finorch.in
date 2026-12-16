/**
 * D-rev35/36: the value-blind proof that the user sent a message BY HAND at a SUBMIT gate with no `post` (the run has no
 * value of its own to look for). Facts only, from the value-blind snapshot, never a text (R2/R3): the box the last TYPE
 * step filled had text when the gate opened and is empty now, AND new items were added at the END of a list region and
 * the LAST item of that region sits on the right (`dir: "out"`, geometry). A count is not enough (an older own bubble
 * loaded at the top, a timestamp, a chat-list badge): the items before the new ones must be the ones seen at the gate.
 * Items are the text items of a region (`reg`); number-only shapes (times, badges, counts) are ignored.
 */
import { MESSAGE_APP_VERBS, type RecipeStep } from "@orchesh/shared";
import type { Snapshot } from "@orchesh/snapshot";
import { isSearchBox } from "./learn-v4";

/** What the page showed when the gate opened: the box flag and, per region, the item tokens (side + length; no text). */
export interface HandSeen {
  filled: boolean; regs: Record<string, string[]>;
  /** The message list: the region with the most sided items when the gate opened (none yet in an empty chat). */
  msg?: string;
}

/** Items kept per region (the end of the list is what the proof needs). */
const KEEP = 40;
/** The most new items one hand send may add at the end (the message, an incoming reply, a day mark). */
const NEW_MAX = 5;

const norm = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** The text items per region, in page order: `<side or ->:<length>`. Number-only shapes are ignored. */
export function regionItems(snap: Snapshot): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const e of snap.els) {
    if (e.role !== "text" || e.reg === undefined) continue;
    if (e.shape?.num && e.shape.len <= 12) continue; // a time, a badge, a count: only digits and number marks
    const r = out.get(e.reg) ?? [];
    r.push(`${e.dir ?? "-"}:${e.shape?.len ?? norm(e.label).length}`);
    out.set(e.reg, r);
  }
  return out;
}

/** Is the box (role + label of the last TYPE step) on the page, and is it filled? undefined: the box is not found. */
export function boxFilled(snap: Snapshot, box: { role: string; label: string }): boolean | undefined {
  const el = snap.els.find((e) => !e.secret && e.role === box.role && norm(e.label) === box.label);
  return el ? el.state === "filled" : undefined;
}

/** The box the last TYPE step wrote into (interface label only). */
export function typedBox(steps: readonly Pick<RecipeStep, "op" | "target">[]): { role: string; label: string } | undefined {
  const t = [...steps].reverse().find((s) => s.op === "TYPE" && s.target?.label[0]);
  return t?.target ? { role: t.target.role, label: norm(t.target.label[0]) } : undefined;
}

/** The facts to keep when a SUBMIT gate opens on `snap`. undefined: no TYPE box, or it is not on the page. */
export function handSeenOf(steps: readonly Pick<RecipeStep, "op" | "target">[], snap: Snapshot | undefined): HandSeen | undefined {
  const box = typedBox(steps);
  const filled = snap && box ? boxFilled(snap, box) : undefined;
  if (!snap || filled === undefined) return undefined;
  const regs: Record<string, string[]> = {};
  let msg: string | undefined;
  let most = 0;
  for (const [n, tokens] of regionItems(snap)) {
    regs[n] = tokens.slice(-KEEP);
    const sided = tokens.filter((t) => !t.startsWith("-")).length;
    if (sided > most) { most = sided; msg = n; }
  }
  return { filled, regs, ...(msg !== undefined ? { msg } : {}) };
}

/** The page now vs the gate: keep the first facts, but take the new ones while the box is filled (a re-asked gate). */
export function refreshSeen(old: HandSeen | undefined, now: HandSeen | undefined): HandSeen | undefined {
  return now?.filled ? now : old ?? now;
}

const sameTail = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((t, i) => t === b[i]);

/**
 * All hold: filled at the gate, empty now, and in the message region the items before the new ones are the ones seen
 * (so the new ones are at the END) and AT LEAST ONE new item is on the right (the other side may have replied since).
 */
export function handSent(steps: readonly Pick<RecipeStep, "op" | "target">[], seen: HandSeen | undefined, now: Snapshot): boolean {
  const box = typedBox(steps);
  if (!seen || !seen.filled || !box || boxFilled(now, box) !== false) return false;
  for (const [n, tokens] of regionItems(now)) {
    if (seen.msg !== undefined && n !== seen.msg) continue;
    const before = seen.regs[n] ?? [];
    for (let k = 1; k <= NEW_MAX && k <= tokens.length; k++) {
      const kept = tokens.slice(0, tokens.length - k).slice(-KEEP);
      if (!sameTail(kept, before.slice(-kept.length))) continue;
      if (kept.length !== before.length && before.length < KEEP) continue; // the old items are not all there
      if (tokens.slice(-k).some((t) => t.startsWith("out:"))) return true;
    }
  }
  return false;
}

/** Words that ask to send; an app's name used as a verb ("<app> him hi", D-sites: site-notes/words.ts) is one. */
const SEND_WORDS = new RegExp(`\\b(?:send|sends|message|msg|reply|text|${MESSAGE_APP_VERBS.join("|")}|post|submit|dm|email|mail|ping|wish)\\b`, "i");

/** The order asks to send something (a message, a reply, a form), and does not say "don't send / don't submit". */
export function asksToSend(goal: string): boolean {
  if (/\b(?:don'?t|do not|never|without|not)\s+(?:send|sending|submit|submitting|post|posting)\b/i.test(goal)) return false;
  return SEND_WORDS.test(goal);
}

/**
 * Chat app bug 2 (Dec 2026): the explorer said DONE right after typing the message, with the message still in the box and
 * Send never pressed. True when the order asks to send, the LAST saved step is a TYPE of a session value into a box that is
 * not a search box (and not a search-and-Enter step), and that box is still filled on the page now. Value-blind: role,
 * label and the box's filled flag only.
 */
export function messageLeftInBox(steps: readonly Pick<RecipeStep, "op" | "target" | "gate" | "value" | "submit" | "extract">[], snap: Snapshot, goal: string): boolean {
  if (!asksToSend(goal)) return false;
  const last = [...steps].reverse().find((s) => !s.extract);
  if (!last || last.gate || last.op !== "TYPE" || last.submit || !last.value?.startsWith("session.")) return false;
  const role = last.target?.role ?? "";
  if (isSearchBox(role, last.target?.name ?? last.target?.label[0])) return false;
  const box = typedBox([last]);
  return !!box && boxFilled(snap, box) === true;
}
