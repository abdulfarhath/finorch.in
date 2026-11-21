/**
 * Swap-in (B4.4, docs/02 §3, docs/03 §3, CONTRACT.md "Executor"). The AI and the resolver only ever name a bind
 * (`client.pan`); here code checks the bind against the step and the fieldmap, decrypts that one value and puts it
 * in the `do` frame's top-level `value` extra, never in `act` (A-31). TTL 30 s on the extension side.
 *
 * PRIVACY: the value is never logged, never stored, never returned in an error. Callers send the frame once with
 * sendToRun and then drop `extra.value`.
 */
import { and, clientFields, eq, pageSignatures, piiVault, type Tx } from "@orchesh/db";
import { FIELD_VALIDATORS, evalWhen, whenBinds, zActOp, type Act, type Fieldmap, type Recipe, type RecipeStep } from "@orchesh/shared";
import { textHash } from "@orchesh/snapshot";
import { decryptField, keyProviderFromEnv } from "@orchesh/vault";
import type { OutFrame } from "../ws/gateway";

export const VALUE_TTL_MS = 30_000;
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
  clientId: string;
  step?: RecipeStep;
  /** Epoch of the snapshot `act.target_id` was resolved on. */
  epoch?: number;
  /** Page the snapshot after this act is expected on (its static text set travels with the frame). */
  pageSig?: string;
}

/** One client field, decrypted (aad = vault token) or plain (non-PII). null when there is none. */
async function readValue(tx: Tx, clientId: string, bind: string): Promise<{ value: string; valid: boolean } | null> {
  const [r] = await tx.select({
    plain: clientFields.plainValue, token: clientFields.vaultToken, valid: clientFields.valid,
    ciphertext: piiVault.ciphertext, dataKeyId: piiVault.dataKeyId,
  }).from(clientFields)
    .leftJoin(piiVault, eq(piiVault.token, clientFields.vaultToken))
    .where(and(eq(clientFields.clientId, clientId), eq(clientFields.field, bind)));
  if (!r) return null;
  if (r.token) {
    if (!r.ciphertext || !r.dataKeyId) return null;
    const value = await decryptField(keyProviderFromEnv(), { ciphertext: r.ciphertext, dataKeyId: r.dataKeyId }, r.token);
    return { value, valid: r.valid };
  }
  return r.plain === null ? null : { value: r.plain, valid: r.valid };
}

/**
 * Step ids of this recipe that do not apply to the client: the steps of every branch whose `when` is false on the
 * client's profile (docs/04 §6). Code reads the few values the conditions name, here on the server; they never
 * leave it (R2, R3). Fail closed (evalWhen): a missing or invalid value switches the branch off, so the human sees
 * the field instead of code guessing.
 */
export async function inactiveSteps(tx: Tx, clientId: string, recipe: Pick<Recipe, "branches">): Promise<Set<string>> {
  const values = new Map<string, string>();
  for (const bind of whenBinds(recipe)) {
    const v = await readValue(tx, clientId, bind).catch(() => null);
    if (v?.valid) values.set(bind, v.value);
  }
  return new Set((recipe.branches ?? []).filter((b) => !evalWhen(b.when, (bind) => values.get(bind))).flatMap((b) => b.steps));
}

/** The value for a TYPE/SELECT act, after every check. Throws SwapInError. */
async function swapIn(tx: Tx, clientId: string, step: RecipeStep | undefined, act: Act, fieldmap: Fieldmap): Promise<string> {
  const bind = act.bind;
  // L5 + R2: the act's bind must be this step's bind and in the signed fieldmap.
  if (!bind || !step || bind !== step.bind || !Object.hasOwn(fieldmap, bind)) throw new SwapInError("bad_bind");
  const field = await readValue(tx, clientId, bind).catch(() => null);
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
  if (act.op === zActOp.enum.TYPE || act.op === zActOp.enum.SELECT) extra.value = await swapIn(tx, run.clientId, run.step, act, fieldmap);
  if (act.op === zActOp.enum.UPLOAD && (!run.step || act.file !== run.step.file)) throw new SwapInError("bad_bind");
  if (act.target_id !== undefined && run.epoch !== undefined) extra.epoch = run.epoch;
  let set: string[] | undefined;
  if (run.pageSig) {
    const [p] = await tx.select({ set: pageSignatures.staticTextSet }).from(pageSignatures).where(eq(pageSignatures.sig, run.pageSig));
    set = p?.set ?? [];
  }
  return { frame: { t: "do", act: clean, value_ttl_ms: VALUE_TTL_MS }, extra: withPage(extra, run.step, run.pageSig, set) };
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

/**
 * Hashes of the client's profile values (textHash, as the snapshot hashes free text), so a value echoed on a
 * portal page never enters the static text set (docs/03 §4). Values are dropped right after hashing.
 */
export async function clientValueHashes(tx: Tx, clientId: string): Promise<Set<string>> {
  const rows = await tx.select({ field: clientFields.field }).from(clientFields).where(eq(clientFields.clientId, clientId));
  const out = new Set<string>();
  for (const { field } of rows) {
    const r = await readValue(tx, clientId, field).catch(() => null);
    if (!r) continue;
    for (const v of [r.value, r.value.toLowerCase(), r.value.toUpperCase()]) out.add(textHash(v));
  }
  return out;
}
