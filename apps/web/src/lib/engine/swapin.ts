/**
 * Swap-in (B4.4, docs/02 §3, docs/03 §3, CONTRACT.md "Executor"). The AI and the resolver only ever name a bind
 * (`session.pan`); here code checks the bind against the step and the fieldmap, decrypts that one value and puts it
 * in the `do` frame's top-level `value` extra, never in `act` (A-31). TTL 30 s on the extension side.
 *
 * PRIVACY: the value is never logged, never stored, never returned in an error. Callers send the frame once with
 * sendToRun and then drop `extra.value`.
 */
import { eq, pageSignatures, readValueForTyping, sessionValueHashes, type Tx } from "@orchesh/db";
import { FIELD_VALIDATORS, evalWhen, isSecretName, whenBinds, zActOp, type Act, type Fieldmap, type Recipe, type RecipeStep } from "@orchesh/shared";
import type { OutFrame } from "../ws/gateway";

export const VALUE_TTL_MS = 30_000;

/**
 * Training (explorer acts name a value directly, no fieldmap yet): the value to type for `name`, or null when there is
 * none (an asked-but-empty value is "" / invalid: missing too). PRIVACY: the caller puts it in one `do` frame and
 * drops it; never logged or stored.
 */
export async function valueToType(tx: Tx, sessionId: string, name: string): Promise<string | null> {
  // M12 J4: a secret is read here ONLY by training's login fill (secretNameFor names it; the explorer never can).
  const v = await readValueForTyping(tx, sessionId, name).catch(() => null);
  if (!v || !v.valid || v.value === "" || v.value.length > 4096) return null;
  return v.value;
}
const VALUE_MAX = 4096;
const STEP_ID = /^[a-zA-Z0-9_.-]{1,64}$/;

/** `bad_bind`: the act names a bind the step or fieldmap does not allow. `missing_data`: no valid value on file. */
export class SwapInError extends Error {
  constructor(readonly failure: "bad_bind" | "missing_data") {
    super(failure); // never the bind value
    this.name = "SwapInError";
  }
}

export type DoExtra = {
  value?: string;
  epoch?: number;
  wait_ms?: number;
  step_id?: string;
  static_set?: string[];
  page_sig?: string;
};

export interface DoContext {
  sessionId: string | null;
  step?: RecipeStep;
  /** Epoch of the snapshot `act.target_id` was resolved on. */
  epoch?: number;
  /** Page the snapshot after this act is expected on (its static text set travels with the frame). */
  pageSig?: string;
}

/** THE decrypt-at-typing-time function lives in @orchesh/db (work-sessions.ts); nothing else decrypts (FX1.3). */
export { readValueForTyping, sessionValueHashes };
const readValue = readValueForTyping;

/**
 * Step ids of this recipe that do not apply to this session: the steps of every branch whose `when` is false on the
 * session's values (docs/04 §6). Code reads the few values the conditions name, here on the server; they never
 * leave it (R2, R3). Fail closed (evalWhen): a missing or invalid value switches the branch off, so the human sees
 * the field instead of code guessing.
 */
export async function inactiveSteps(tx: Tx, sessionId: string | null, recipe: Pick<Recipe, "branches">): Promise<Set<string>> {
  const values = new Map<string, string>();
  for (const bind of whenBinds(recipe)) {
    const v = await readValue(tx, sessionId, bind).catch(() => null);
    if (v?.valid) values.set(bind, v.value);
  }
  return new Set((recipe.branches ?? []).filter((b) => !evalWhen(b.when, (bind) => values.get(bind))).flatMap((b) => b.steps));
}

/** The value for a TYPE/SELECT act, after every check. Throws SwapInError. */
async function swapIn(tx: Tx, sessionId: string | null, step: RecipeStep | undefined, act: Act, fieldmap: Fieldmap): Promise<string> {
  const bind = act.bind;
  // L5 + R2: the act's bind must be this step's bind and in the signed fieldmap.
  if (!bind || !step || bind !== step.value || !Object.hasOwn(fieldmap, bind)) throw new SwapInError("bad_bind");
  if (isSecretName(bind)) throw new SwapInError("bad_bind"); // M12 J4: a secret goes only into the secret_fill frame
  const field = await readValue(tx, sessionId, bind).catch(() => null);
  if (!field || !field.valid || field.value.length === 0 || field.value.length > VALUE_MAX) throw new SwapInError("missing_data");
  const validator = fieldmap[bind]!.validator;
  if (validator && !FIELD_VALIDATORS[validator].safeParse(field.value).success) throw new SwapInError("missing_data");
  return field.value;
}

/**
 * Builds the one `do` frame for `act`. TYPE/SELECT get the swapped-in value as an extra; UPLOAD keeps only the doc
 * key in `act.file` (the extension fetches the bytes from the files route). Runs inside the caller's withUser tx.
 */
export async function buildDo(tx: Tx, run: DoContext, act: Act, fieldmap: Fieldmap): Promise<{ frame: OutFrame; extra: DoExtra }> {
  // Clean copy: only act.schema keys, so nothing else can ride along in `act`.
  const clean: Act = { op: act.op, reason: act.reason };
  if (act.target_id !== undefined) clean.target_id = act.target_id;
  if (act.bind !== undefined) clean.bind = act.bind;
  if (act.file !== undefined) clean.file = act.file;

  const extra: DoExtra = {};
  // v3 saved step (FX6.1): a SELECT of a static option label (`option`, page text recorded in training, never a
  // session value) has no value name: nothing is decrypted, the label goes in `act.option`.
  const option = act.op === zActOp.enum.SELECT && act.bind === undefined && run.step?.value === undefined ? run.step?.option : undefined;
  if (act.op === zActOp.enum.TYPE || (act.op === zActOp.enum.SELECT && option === undefined)) extra.value = await swapIn(tx, run.sessionId, run.step, act, fieldmap);
  if (act.op === zActOp.enum.UPLOAD && (!run.step || act.file !== run.step.file)) throw new SwapInError("bad_bind");
  if (act.target_id !== undefined && run.epoch !== undefined) extra.epoch = run.epoch;
  let set: string[] | undefined;
  if (run.pageSig) {
    const [p] = await tx.select({ set: pageSignatures.staticTextSet }).from(pageSignatures).where(eq(pageSignatures.sig, run.pageSig));
    set = p?.set ?? [];
  }
  const frameAct = option === undefined ? clean : { ...clean, option: option.slice(0, 120) };
  return { frame: { t: "do", act: frameAct, value_ttl_ms: VALUE_TTL_MS }, extra: withPage(extra, run.step, run.pageSig, set) };
}

function withPage(extra: DoExtra, step: RecipeStep | undefined, pageSig: string | undefined, set: readonly string[] | undefined): DoExtra {
  if (step && STEP_ID.test(step.id)) extra.step_id = step.id;
  if (pageSig) {
    extra.page_sig = pageSig;
    extra.static_set = (set ?? []).slice(0, 20_000);
  }
  return extra;
}

/** `do` WAIT (no value, no DB read) so the caller can send it in the same tick it queues the reply. */
export function waitDo(step: RecipeStep | undefined, waitMs: number, pageSig?: string, set?: readonly string[]): { frame: OutFrame; extra: DoExtra } {
  const act: Act = { op: zActOp.enum.WAIT, reason: "snapshot" };
  const extra = withPage({ wait_ms: Math.max(0, Math.min(10_000, waitMs)) }, step, pageSig, set);
  return { frame: { t: "do", act, value_ttl_ms: VALUE_TTL_MS }, extra };
}
