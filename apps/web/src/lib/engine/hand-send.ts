/**
 * D-rev35: the value-blind proof that the user sent a message BY HAND at a SUBMIT gate with no `post` (the run has no
 * value of its own to look for). Facts only, from the value-blind snapshot: the box the last TYPE step filled had text
 * when the gate opened, it is empty now, and the count of outgoing items (`dir: "out"`, from geometry) grew. Never a
 * text, never a comparison of text (R2/R3).
 */
import type { RecipeStep } from "@orchesh/shared";
import type { Snapshot } from "@orchesh/snapshot";

/** What the page showed when the gate opened (kept in loop state: flags and a count). */
export interface HandSeen { filled: boolean; out: number }

const norm = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** The outgoing items on the page: a count of text items placed on the right of their list. */
export const outCount = (snap: Snapshot): number => snap.els.filter((e) => e.role === "text" && e.dir === "out").length;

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
  return snap && filled !== undefined ? { filled, out: outCount(snap) } : undefined;
}

/** All three hold: filled at the gate, empty now, more outgoing items now. Anything unknown is "not proven". */
export function handSent(steps: readonly Pick<RecipeStep, "op" | "target">[], seen: HandSeen | undefined, now: Snapshot): boolean {
  const box = typedBox(steps);
  if (!seen || !seen.filled || !box) return false;
  return boxFilled(now, box) === false && outCount(now) > seen.out;
}
