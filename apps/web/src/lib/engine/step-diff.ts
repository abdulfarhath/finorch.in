/**
 * EXT (lane X): the diff an extend run shows on its end card, and the default button code picks from it. Pure: no DB, no
 * model, no words from the user. A row is an op, the label of the value it types and the label of its target: NEVER a
 * value (R2). `before` = the saved skill's own steps, `after` = the steps of the draft (the skill's kept steps byte for
 * byte, then the steps the run learned).
 *
 * Steps are lined up by what they do (op, target, value name, gate), not by id: the draft numbers its new steps after
 * the kept ones, so an id can name another step than in the old skill.
 */
import { EXTEND_TERMS, labelOfName, type RecipeStep } from "@orchesh/shared";
import { isSendStep } from "./extend-types";

type S = Pick<RecipeStep, "id" | "op" | "gate" | "target" | "value" | "kind" | "intent" | "post">;

/** What the card draws for one step: `act` = the op (or the gate kind), `value` = the label of the value name, `target` = the control's label. */
export type DiffStep = { act: string; value?: string; target?: string };
export type DiffRow = { op: "add" | "change" | "remove"; step: DiffStep; /** change: the step as it was. */ was?: DiffStep; /** add: after the last old step. */ atEnd?: boolean };
export type StepDiff = {
  /** Steps that did not change (a count, never listed). */
  kept: number;
  rows: DiffRow[];
  /** The draft declares a loop the old skill had not. */
  loop: boolean;
  /** The draft sends or submits more often than the old skill (a new outcome). */
  newOutcome: boolean;
};

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const word = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/**
 * The label of a step's target. Only a templated name ("{contact}") is shown, as the value's label. A name the page showed as it is
 * (a contact's own name, a message) may be a value: it is never shown, only the control's kind ("a button") from terms.ts (R2).
 */
function targetLabel(s: S): string | undefined {
  const raw = word(s.target?.name ?? s.target?.label?.[0]);
  if (!raw) return undefined;
  const t = /^\{([a-z0-9_]+)\}$/.exec(raw);
  return clip(t ? labelOfName(`session.${t[1]}`) : EXTEND_TERMS.control(s.target?.role ?? ""), 40);
}

/** One step as the card draws it. */
export function stepOf(s: S): DiffStep {
  const target = targetLabel(s);
  return {
    act: s.gate ? String(s.gate) : String(s.op ?? s.kind ?? "STEP"),
    ...(s.value?.startsWith("session.") ? { value: clip(labelOfName(s.value), 40) } : {}),
    ...(target ? { target } : {}),
  };
}

/** What makes two steps the same step: the op or gate, the control, the value name. */
const sig = (s: S): string => JSON.stringify([s.gate ?? null, s.op ?? null, s.kind ?? null, s.target?.role ?? null, word(s.target?.name ?? s.target?.label?.[0]), s.value ?? null]);

/**
 * Old steps against the draft's steps. The steps both begin with are `kept`. After them, each old step that is still there in
 * order is kept; one that sits at the same place with another control is `change`; one that is gone is `remove`. What is left of
 * the draft is `add` (`atEnd` while nothing old follows it).
 */
export function diffSteps(before: readonly S[], after: readonly S[], o: { loop?: boolean } = {}): StepDiff {
  let i = 0;
  while (i < before.length && i < after.length && sig(before[i]!) === sig(after[i]!)) i++;
  const oldRest = before.slice(i);
  const newRest = after.slice(i);
  const rows: DiffRow[] = [];
  let kept = i;
  let n = 0; // how far into newRest
  for (const old of oldRest) {
    const at = newRest.findIndex((x, k) => k >= n && sig(x) === sig(old));
    if (at >= 0) {
      for (let k = n; k < at; k++) rows.push({ op: "add", step: stepOf(newRest[k]!) });
      kept++;
      n = at + 1;
      continue;
    }
    const next = newRest[n];
    if (next && (next.op ?? next.gate) === (old.op ?? old.gate) && !oldRest.some((y) => y !== old && sig(y) === sig(next))) {
      rows.push({ op: "change", step: stepOf(next), was: stepOf(old) });
      n++;
    } else rows.push({ op: "remove", step: stepOf(old) });
  }
  for (let k = n; k < newRest.length; k++) rows.push({ op: "add", step: stepOf(newRest[k]!), atEnd: true });
  const sends = (xs: readonly S[]) => xs.filter((s) => isSendStep({ gate: s.gate, kind: s.kind, post: s.post })).length;
  return { kept, rows, loop: !!o.loop, newOutcome: sends(after) > sends(before) };
}

/**
 * The button code highlights. "update" only when steps are added at the end and none is changed or removed (nothing in the old
 * skill is touched). "new" when the draft has a loop, a new outcome (more sends), any old step changed or removed, or a step
 * added before an old one.
 */
export function pickDefault(diff: StepDiff): "update" | "new" {
  if (diff.loop || diff.newOutcome) return "new";
  if (diff.rows.some((r) => r.op === "change" || r.op === "remove")) return "new";
  if (diff.rows.some((r) => r.op === "add" && !r.atEnd)) return "new";
  return "update";
}
