/**
 * EXT (lane Y): types shared by the engine (training.ts, finish.ts, loop.ts) and lane X (routing, the extend card, the
 * extend_result end card). Structure only: ids, counts and names, never a value (R2).
 *
 * An extend run = a training run that first plays a saved skill's own steps (the prefix, up to its first Send / Submit),
 * then hands over to the explorer for the extra part of the order, optionally with a loop ("send it N times").
 */
import type { RecipeStep } from "@orchesh/shared";
import type { Tx } from "@orchesh/db";

/** The most times one declared loop may run. Over it, or no valid count, FINORCH asks (never clamps). */
export const REPEAT_MAX = 20;

/** The name of the loop's count param (a `number` param of the recipe; the run holds it as a session value). */
export const REPEAT_COUNT_NAME = "session.repeat_count" as const;

/** `loopState.training.extend` of an extend run. */
export type ExtendState = {
  /** The saved subagent the run extends (the `skills` row id lane X routed to; `skillId` is the version used). */
  subagentId: string;
  skillId: string;
  /** Step ids of the saved skill that run first, as code acts (the steps before its first Send / Submit). */
  prefixSteps: string[];
  /** How many prefix steps are played so far (the prefix is done when played === prefixSteps.length). */
  played: number;
  /** A declared loop over the skill's own steps: `count` times (1..REPEAT_MAX), by code. */
  repeat?: { stepIds: string[]; countName: typeof REPEAT_COUNT_NAME; count: number };
};

/** What lane X passes to `startTrainingRun` to start an extend run (the order's values are filled as for any run). */
export type StartTrainingExtend = { extendOf: string; repeatCount?: number };

/** The owner's choice on the extend_result end card. */
export type FinishExtendChoice = "update" | "new" | "none";

/**
 * What `finishExtend` did. `none` writes nothing (`written: false`). `update` = the next version of the same subagent
 * (`version` = N + 1, the old version stays). `new` = a new subagent copied from the old one and extended (the old
 * subagent is unchanged).
 */
export type FinishExtendResult =
  | { choice: "none"; written: false }
  | { choice: "update" | "new"; written: true; subagentId: string; skillId: string; version: number };

/**
 * lane X's end-card handler calls this inside its own `withRequestUser` tx. Throws a RunError when the run is not an extend
 * run or its drafts are not ready (the run has not finished). Defined in `engine/finish.ts`.
 */
export type FinishExtend = (tx: Tx, runId: string, choice: FinishExtendChoice) => Promise<FinishExtendResult>;

/**
 * The prefix of a saved skill: its steps before the first Send / Submit step (a SUBMIT gate step, or a step whose kind or
 * postcondition says send / submit). Pure. A skill with no Send / Submit has its whole step list as prefix.
 */
export function prefixOf<S extends Pick<RecipeStep, "gate" | "kind" | "post">>(steps: readonly S[]): S[] {
  const i = steps.findIndex(isSendStep);
  return steps.slice(0, i < 0 ? steps.length : i);
}

/** A step that sends or submits (D-cc2): a SUBMIT gate, or kind / postcondition send or submit. */
export function isSendStep(s: Pick<RecipeStep, "gate" | "kind" | "post">): boolean {
  return s.gate === "SUBMIT" || s.kind === "send" || s.kind === "submit" || s.post?.kind === "send" || s.post?.kind === "submit";
}
