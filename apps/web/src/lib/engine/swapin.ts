/**
 * Swap-in (B4.4, docs/02 §3, docs/03 §3, CONTRACT.md "Executor"). The AI and the resolver only ever name a bind
 * (`session.pan`); here code checks the bind against the step and the fieldmap, decrypts that one value and puts it
 * in the `do` frame's top-level `value` extra, never in `act` (A-31). TTL 30 s on the extension side.
 *
 * PRIVACY: the value is never logged, never stored, never returned in an error. Callers send the frame once with
 * sendToRun and then drop `extra.value`.
 */
import {
  eq, pageSignatures, readProfileValueForTyping, runValueRows, readRunValueForTyping, readValueForTyping as readSessionValue, runs, runValueHashes, workSessions, type Tx,
} from "@orchesh/db";
import { FIELD_VALIDATORS, evalWhen, isSecretName, secretNameFor, usernameNameFor, whenBinds, zActOp, type Act, type Fieldmap, type Recipe, type RecipeStep } from "@orchesh/shared";
import type { OutFrame } from "../ws/gateway";
import { REPEAT_COUNT_NAME } from "./extend-types";
import { repeatCountOf } from "./repeat";
import { freeMode } from "../policy";
import { PM_USERNAME_NAME, hasPmSource, loginUsername, type LoginCtx, type PmRunner } from "../pwmgr/source";

export const VALUE_TTL_MS = 30_000;

/**
 * Where a value is read from. CORE2-1: a run reads ITS values (run value, recipe default, profile value: V-3); only a
 * connector call made in plain chat (no run) reads the chat's work session.
 */
export type ValueScope = { runId: string; defaults?: ReadonlyMap<string, string> } | { sessionId: string };

/**
 * THE decrypt-at-typing-time read for the engine (FX1.3): the run's resolved value (or, with no run, the chat
 * session's). null when there is none.
 */
export async function readValueForTyping(tx: Tx, scope: ValueScope | null, name: string): Promise<{ value: string; valid: boolean } | null> {
  if (!scope) return null;
  if ("runId" in scope) return readRunValueForTyping(tx, scope.runId, name, scope.defaults ? { defaults: scope.defaults } : {});
  // No run (a connector send in plain chat): the chat session's value, else the user's profile value of that name.
  const v = await readSessionValue(tx, scope.sessionId, name);
  if (v && v.value !== "") return v;
  const [s] = await tx.select({ userId: workSessions.userId }).from(workSessions).where(eq(workSessions.id, scope.sessionId)).limit(1);
  return s ? readProfileValueForTyping(tx, s.userId, name) : null;
}

/**
 * Training (explorer acts name a value directly, no fieldmap yet): the value to type for `name`, or null when there is
 * none (an asked-but-empty value is missing too). PRIVACY: the caller puts it in one `do` frame and drops it; never
 * logged or stored.
 */
export async function valueToType(tx: Tx, scope: ValueScope, name: string): Promise<string | null> {
  // M12 J4: a secret is read here ONLY by training's login fill (secretNameFor names it; the explorer never can).
  const v = await readValueForTyping(tx, scope, name).catch(() => null);
  if (!v || !v.valid || v.value === "" || v.value.length > 4096) return null;
  return v.value;
}
const VALUE_MAX = 4096;

/**
 * #12 (D-cc1): the login context for a site when a password manager is connected (null = none connected: the vault
 * path exactly as before, nothing new is read). Decided by value NAMES only (runValueRows: no decrypt); the user name
 * and the site's password are decrypted only when that value is the one code types (pwmgr/source.ts).
 */
export async function loginCtxFor(run: PmRunner, scope: { runId: string; defaults?: ReadonlyMap<string, string> }, host: string, urlPath: string | undefined): Promise<LoginCtx | null> {
  if (!(await run((t) => hasPmSource(t)))) return null;
  const rows = await run((t) => runValueRows(t, scope.runId));
  const has = (n: string) => rows.find((r) => r.name === n && r.filled && r.valid);
  const u = has(PM_USERNAME_NAME);
  const site = has(usernameNameFor(host)); // D-stop: the user name saved for this site (Settings › Saved logins) comes first
  const pw = secretNameFor(host);
  return {
    runId: scope.runId, host, pageUrl: `https://${host}${urlPath?.startsWith("/") ? urlPath : "/"}`,
    hasPassword: !!has(pw), userScope: u?.scope === "run" ? "run" : site || u ? "other" : null,
    // A user name given for THIS run wins; else the one saved for this site; else the profile's one (as before).
    readUser: async () => (site && u?.scope !== "run" ? await run((t) => valueToType(t, scope, usernameNameFor(host))) : null) ?? run((t) => valueToType(t, scope, PM_USERNAME_NAME)),
    readPassword: () => run((t) => valueToType(t, scope, pw)),
  };
}

/** #12: a replay step that types `session.username`: the user name from the login source (undefined = no manager: as before). */
export async function loginUserToType(run: PmRunner, userId: string, scope: { runId: string; defaults?: ReadonlyMap<string, string> }, host: string, urlPath: string | undefined): Promise<string | null | undefined> {
  const c = await loginCtxFor(run, scope, host, urlPath);
  if (c) return loginUsername(run, userId, c);
  // D-stop: no password manager: the user name saved for this site (Settings › Saved logins), unless one was given for THIS run;
  // else undefined: the profile's one, as before.
  const rows = await run((t) => runValueRows(t, scope.runId));
  if (rows.some((r) => r.name === PM_USERNAME_NAME && r.filled && r.valid && r.scope === "run")) return undefined;
  if (!rows.some((r) => r.name === usernameNameFor(host) && r.filled && r.valid)) return undefined;
  return (await run((t) => valueToType(t, scope, usernameNameFor(host)))) ?? undefined;
}
const STEP_ID = /^[a-zA-Z0-9_.-]{1,64}$/;

/**
 * CORE2-1 (V-3, step 2): the recipe's param defaults by value name. Recipe v2 (file format 4, CORE2-3) lists
 * `params: [{ name, default }]`; a format 3 recipe has none, so the map is empty and resolution goes run -> profile.
 */
export function recipeDefaults(recipe: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const params = (recipe as { params?: unknown } | null)?.params;
  if (!Array.isArray(params)) return out;
  for (const p of params as { name?: unknown; default?: unknown }[]) {
    if (typeof p?.name !== "string" || typeof p.default !== "string" || !p.default.trim()) continue;
    const name = p.name.startsWith("session.") ? p.name : `session.${p.name}`;
    if (/^session\.[a-z][a-z0-9_]{0,59}$/.test(name)) out.set(name, p.default.trim().slice(0, VALUE_MAX));
  }
  return out;
}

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

interface DoContext {
  /** CORE2-1: the run whose values are typed (V-3 resolution; `defaults` = the recipe's param defaults). */
  runId: string | null;
  defaults?: ReadonlyMap<string, string>;
  step?: RecipeStep;
  /** Epoch of the snapshot `act.target_id` was resolved on. */
  epoch?: number;
  /** Page the snapshot after this act is expected on (its static text set travels with the frame). */
  pageSig?: string;
  /** #12: the login user name code already read from the source that wins (loginValue); used only for `session.username`. */
  loginUser?: string | null;
}

/** EXT: the loop's count, read here (the one file that decrypts for replay) and for no other name: a whole number or a refusal (repeat.ts). */
export async function runRepeatCount(tx: Tx, runId: string, defaults?: ReadonlyMap<string, string>) {
  const v = await readValueForTyping(tx, { runId, ...(defaults ? { defaults } : {}) }, REPEAT_COUNT_NAME).catch(() => null);
  const [r] = await tx.select({ userId: runs.userId }).from(runs).where(eq(runs.id, runId)).limit(1);
  return repeatCountOf(v && v.valid ? v.value : null, r ? await freeMode(tx, r.userId) : false); // D-free: the cap is 1000 with free mode ON
}

/** THE decrypt-at-typing-time functions live in @orchesh/db (run-values.ts, work-sessions.ts); nothing else decrypts (FX1.3). */
export { runValueHashes };
const readValue = (tx: Tx, runId: string | null, name: string, defaults?: ReadonlyMap<string, string>) =>
  readValueForTyping(tx, runId ? { runId, ...(defaults ? { defaults } : {}) } : null, name);

/**
 * Step ids of this recipe that do not apply to this run: the steps of every branch whose `when` is false on the
 * run's values (docs/04 §6). Code reads the few values the conditions name, here on the server; they never
 * leave it (R2, R3). Fail closed (evalWhen): a missing or invalid value switches the branch off, so the human sees
 * the field instead of code guessing.
 */
export async function inactiveSteps(tx: Tx, runId: string | null, recipe: Pick<Recipe, "branches">): Promise<Set<string>> {
  const values = new Map<string, string>();
  for (const bind of whenBinds(recipe)) {
    const v = await readValue(tx, runId, bind).catch(() => null);
    if (v?.valid) values.set(bind, v.value);
  }
  return new Set((recipe.branches ?? []).filter((b) => !evalWhen(b.when, (bind) => values.get(bind))).flatMap((b) => b.steps));
}

/** The value for a TYPE/SELECT act, after every check. Throws SwapInError. */
async function swapIn(tx: Tx, run: DoContext, step: RecipeStep | undefined, act: Act, fieldmap: Fieldmap): Promise<string> {
  const bind = act.bind;
  // L5 + R2: the act's bind must be this step's bind and in the signed fieldmap.
  if (!bind || !step || bind !== step.value || !Object.hasOwn(fieldmap, bind)) throw new SwapInError("bad_bind");
  if (isSecretName(bind)) throw new SwapInError("bad_bind"); // M12 J4: a secret goes only into the secret_fill frame
  // #12 (review 3 LOW-3): a manager is connected but gave no one account (several, or none known): asked, never the
  // profile's one-for-every-site user name typed silently.
  if (bind === PM_USERNAME_NAME && run.loginUser === null) throw new SwapInError("missing_data");
  const field = bind === PM_USERNAME_NAME && typeof run.loginUser === "string"
    ? { value: run.loginUser, valid: true }
    : await readValue(tx, run.runId, bind, run.defaults).catch(() => null);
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
  // Live run 4: a DRAG's drop place (code found it from the signed step's `to`).
  if (act.op === zActOp.enum.DRAG && act.to_id !== undefined) clean.to_id = act.to_id;
  // CORE3-A2: a saved search step presses Enter after typing, as the learning run did (not a Send: no Yes). Only from the
  // signed step, never from the resolver's act.
  if (act.op === zActOp.enum.TYPE && run.step?.submit === true) clean.submit = true;

  const extra: DoExtra = {};
  // v3 saved step (FX6.1): a SELECT of a static option label (`option`, page text recorded in training, never a
  // session value) has no value name: nothing is decrypted, the label goes in `act.option`.
  const option = act.op === zActOp.enum.SELECT && act.bind === undefined && run.step?.value === undefined ? run.step?.option : undefined;
  if (act.op === zActOp.enum.TYPE || (act.op === zActOp.enum.SELECT && option === undefined)) extra.value = await swapIn(tx, run, run.step, act, fieldmap);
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
