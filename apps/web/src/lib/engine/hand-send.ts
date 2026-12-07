/**
 * D-rev35/36: the value-blind proof that the user sent a message BY HAND at a SUBMIT gate with no `post` (the run has no
 * value of its own to look for). Facts only, from the value-blind snapshot, never a text (R2/R3): the box the last TYPE
 * step filled had text when the gate opened and is empty now, AND new items were added at the END of a list region and
 * the LAST item of that region sits on the right (`dir: "out"`, geometry). A count is not enough (an older own bubble
 * loaded at the top, a timestamp, a chat-list badge): the items before the new ones must be the ones seen at the gate.
 * Items are the text items of a region (`reg`); digits-only shapes (times, badges, counts) are ignored.
 */
import type { RecipeStep } from "@orchesh/shared";
import type { Snapshot } from "@orchesh/snapshot";

/** What the page showed when the gate opened: the box flag and, per region, the item tokens (side + length; no text). */
export interface HandSeen {
  filled: boolean; regs: Record<string, string[]>;
  /** The message list: the region with the most sided items when the gate opened (none yet in an empty chat). */
  msg?: number;
}

/** Items kept per region (the end of the list is what the proof needs). */
const KEEP = 40;
/** The most new items one hand send may add at the end (the message, an incoming reply, a day mark). */
const NEW_MAX = 5;

const norm = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** The text items per region, in page order: `<side or ->:<length>`. Digits-only shapes are ignored. */
export function regionItems(snap: Snapshot): Map<number, { tokens: string[]; lastOut: boolean }> {
  const out = new Map<number, { tokens: string[]; lastOut: boolean }>();
  for (const e of snap.els) {
    if (e.role !== "text" || e.reg === undefined) continue;
    if (e.shape?.digits && e.shape.len <= 8) continue;
    const r = out.get(e.reg) ?? { tokens: [], lastOut: false };
    r.tokens.push(`${e.dir ?? "-"}:${e.shape?.len ?? norm(e.label).length}`);
    r.lastOut = e.dir === "out";
    out.set(e.reg, r);
  }
  return out;
}

/** Is the box (role + label of the last TYPE step) on the page, and is it filled? undefined: the box is not found. */
function boxFilled(snap: Snapshot, box: { role: string; label: string }): boolean | undefined {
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
  let msg: number | undefined;
  let most = 0;
  for (const [n, r] of regionItems(snap)) {
    regs[String(n)] = r.tokens.slice(-KEEP);
    const sided = r.tokens.filter((t) => !t.startsWith("-")).length;
    if (sided > most) { most = sided; msg = n; }
  }
  return { filled, regs, ...(msg !== undefined ? { msg } : {}) };
}

/** The page now vs the gate: keep the first facts, but take the new ones while the box is filled (a re-asked gate). */
export function refreshSeen(old: HandSeen | undefined, now: HandSeen | undefined): HandSeen | undefined {
  return now?.filled ? now : old ?? now;
}

const sameTail = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((t, i) => t === b[i]);

/** All hold: filled at the gate, empty now, new items at the END of a region whose LAST item is on the right. */
export function handSent(steps: readonly Pick<RecipeStep, "op" | "target">[], seen: HandSeen | undefined, now: Snapshot): boolean {
  const box = typedBox(steps);
  if (!seen || !seen.filled || !box || boxFilled(now, box) !== false) return false;
  for (const [n, r] of regionItems(now)) {
    if (!r.lastOut || (seen.msg !== undefined && n !== seen.msg)) continue;
    const before = seen.regs[String(n)] ?? [];
    for (let k = 1; k <= NEW_MAX && k <= r.tokens.length; k++) {
      const kept = r.tokens.slice(0, r.tokens.length - k).slice(-KEEP);
      if (sameTail(kept, before.slice(-kept.length))) {
        if (kept.length === before.length || before.length >= KEEP) return true;
      }
    }
  }
  return false;
}
