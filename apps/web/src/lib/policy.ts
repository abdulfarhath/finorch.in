/**
 * D-free (8 Dec 2026): FREE MODE, the one place. One per-user switch (`users.settings.freeMode`, shown on /settings as
 * "Free mode: FINORCH does not ask before it sends"). Default ON for every user who has not turned it off.
 *
 * ON suspends, in code and not by deleting anything: the Send / Submit / File approve gates (D-cc2; NOT on a government
 * portal), the repeat loop's cover card and its cap (REPEAT_MAX 20 -> 1000), the new-site rule confirm (R5) and the memory
 * rules that ask ("ask before send"). OFF restores every one of them exactly.
 * NEVER affected by it (owner, 8 Dec: "Pay stays mine"): PAYMENT (Pay / Confirm order, even with a saved card), a government
 * portal's Submit / File gate and its switch (R12, ORCHESH_GOV_AUTOMATION), captcha / OTP / card number / PIN / DSC / EVC typing (the owner's), the login password rules,
 * RLS, skill signing (R8), ai_usage rows (R11), R2 value masking, the extension's refusal while a gate is held (R1).
 *
 * The default when a user has no stored choice: ON, unless the environment says `FINORCH_FREE_DEFAULT=off` (the bench
 * sets it, so every old scenario keeps testing the restrictions; a bench that tests free mode switches it ON per user).
 */
import { eq, rulesFor, sql, users, type MemoryRow, type Tx } from "@orchesh/db";
import { auditAs } from "./audit";
import { asksBeforeSend } from "./memory/memory";

/** The value of `FINORCH_FREE_DEFAULT`: "off" = a user with no stored choice is OFF. Anything else (unset too) = ON. */
export const freeDefault = (): boolean => (process.env.FINORCH_FREE_DEFAULT ?? "").trim().toLowerCase() !== "off";

/** Is free mode ON for this user? Call inside the user's transaction (RLS: the user's own row). */
export async function freeMode(tx: Tx, userId: string): Promise<boolean> {
  if (freeOverride !== null) return freeOverride;
  const [row] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  const v = (row?.settings as { freeMode?: unknown } | undefined)?.freeMode;
  return typeof v === "boolean" ? v : freeDefault();
}

/** Free mode of the transaction's own user (`app.user_id`, set by withUser): for code that has a tx and no user id at hand. */
export async function freeModeHere(tx: Tx): Promise<boolean> {
  const r = await tx.execute(sql`select current_setting('app.user_id', true) as id`);
  const id = ((r as unknown as { rows?: { id?: string }[] }).rows ?? (r as unknown as { id?: string }[]))[0]?.id;
  return id ? freeMode(tx, id) : freeDefault();
}

/**
 * The taught rules of a run (`rulesFor`), minus the ones that ask before a final send / submit / file when free mode is ON.
 * Nothing is deleted or changed: with free mode OFF every rule is returned as before.
 */
export async function rulesForUser(tx: Tx, userId: string, o: Parameters<typeof rulesFor>[1]): Promise<MemoryRow[]> {
  const all = await rulesFor(tx, o);
  return (await freeMode(tx, userId)) ? all.filter((r) => !asksBeforeSend(r.text)) : all;
}

/** The actor and words every free-mode auto-approval writes to the audit row. */
export const FREE_ACTOR = "code";
export const FREE_DETAIL = "auto (free mode)";

/** D-stop: the audit words of a Send / Submit / File that the fixed stop list let code press (lib/stop-policy.ts). */
export const STOP_DETAIL = "auto (stop list)";
/** D-stop (login by code): the audit words of a Login press code made after it filled the saved password (no captcha / OTP). */
export const LOGIN_DETAIL = "auto (saved login)";

/**
 * D-stop (15 Dec 2026): the owner's "Stop before final submit" (`users.settings.stopFinal`). Default ON. It controls ONLY the stop at
 * a SUBMIT on a government / bank site (lib/stop-policy.ts mustStop); PAYMENT, DSC and EVC stop whatever it says.
 */
export async function stopFinalOf(tx: Tx, userId: string): Promise<boolean> {
  const [row] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  const v = (row?.settings as { stopFinal?: unknown } | undefined)?.stopFinal;
  return typeof v === "boolean" ? v : true;
}

/** D-stop: saves "Stop before final submit": ONE atomic jsonb merge (the other settings kept) and one audit row. False = no such user. */
export async function setStopFinal(tx: Tx, userId: string, on: boolean): Promise<boolean> {
  const done = await tx.update(users).set({ settings: sql`coalesce(${users.settings}, '{}'::jsonb) || ${JSON.stringify({ stopFinal: on })}::jsonb` })
    .where(eq(users.id, userId)).returning({ id: users.id });
  if (done.length === 0) return false;
  await auditAs(tx, { userId, actor: "user" }, "settings.stop_final", userId, on ? "on" : "off");
  return true;
}

/** Saves the switch: ONE atomic jsonb merge (the other settings are kept; no read-modify-write) and one audit row. False = no such user. */
export async function setFreeMode(tx: Tx, userId: string, on: boolean): Promise<boolean> {
  const done = await tx.update(users).set({ settings: sql`coalesce(${users.settings}, '{}'::jsonb) || ${JSON.stringify({ freeMode: on })}::jsonb` })
    .where(eq(users.id, userId)).returning({ id: users.id });
  if (done.length === 0) return false;
  await auditAs(tx, { userId, actor: "user" }, "settings.free_mode", userId, on ? "on" : "off");
  return true;
}

let freeOverride: boolean | null = null;
/** Tests only (quality gate rows): force free mode on / off for every user (null = each user's own switch again). */
export const setFreeModeForTest = (v: boolean | null): void => { freeOverride = v; };

/**
 * Quality first (owner decision 8 Dec 2026): the one switch for the quality layer: the model map (lib/ai/models.ts),
 * plan / check calls, the full page table, a confirm before each replay act, the repair upgrade and masked
 * screenshots. Default ON. Env QUALITY_FIRST=0 (or off / false / no) turns it OFF: then every path is exactly today's.
 * Read at each call, so a test can flip it. It never touches free mode, a gate, a Pay / gov rule (D-cc2, R4, R12).
 */
let qualityOverride: boolean | null = null;
export const qualityFirst = (): boolean => qualityOverride ?? !/^(0|off|false|no)$/i.test((process.env.QUALITY_FIRST ?? "").trim());
/** Tests: force the switch (null = follow the env again). */
export const setQualityFirst = (v: boolean | null): void => { qualityOverride = v; };

/**
 * Lean tab: screenshots for the explorer only after a failure or a doubt, and for the end-of-task check (engine/shot-policy.ts).
 * `QUALITY_SHOTS=every` brings back one masked screenshot before every explorer call (tests of the mask pipeline use it).
 */
let leanShotsOverride: boolean | null = null;
export const leanShots = (): boolean => leanShotsOverride ?? (process.env.QUALITY_SHOTS ?? "").trim().toLowerCase() !== "every";
/** Tests: force the switch (null = follow the env again). */
export const setLeanShots = (v: boolean | null): void => { leanShotsOverride = v; };

/**
 * D-fastA ("option A", the owner's fast and cost-effective choice): a learning step is ONE page-reading call that returns the
 * op and the element index together (the explorer's `act` list). With it ON (quality mode only; off quality nothing changes):
 *  - no per-step Opus effect check after a step that changed the page (the next explorer call reads the page and the
 *    "what the last act changed" line); the FINAL check before Done stays exactly as it is (false Done must not rise);
 *  - code checks the chosen index is a real, usable node of the table before it acts; a bad index is asked again ONCE
 *    (full table + a masked screenshot), a second bad index in a row goes to the owner;
 *  - the text to type that the order gives (order-values, looked up when a TYPE needs it) comes from the small model;
 *  - a screenshot goes with a page read only when the table is not enough (an icon-only / image-only page) or after a
 *    failure or a doubt (lean shots, unchanged).
 * Gates, value-blind tables, masks, the stop list and every other safety rule are untouched.
 * Env `FINORCH_STEP_CALLS=one` turns it on, `checked` keeps the per-step check; unset = STEP_CALLS_DEFAULT.
 */
export type StepCalls = "one" | "checked";
/** The shipped default when FINORCH_STEP_CALLS is unset (D-fastA: decided by the fast-a bench). */
export const STEP_CALLS_DEFAULT: StepCalls = "one";
let stepCallsOverride: StepCalls | null = null;
export const stepCalls = (): StepCalls => {
  if (stepCallsOverride) return stepCallsOverride;
  const e = (process.env.FINORCH_STEP_CALLS ?? "").trim().toLowerCase();
  return e === "one" || e === "checked" ? e : STEP_CALLS_DEFAULT;
};
/** Option A is on: quality mode and one call per step. */
export const oneCallSteps = (): boolean => qualityFirst() && stepCalls() === "one";
/** Tests: force the switch (null = follow the env again). */
export const setStepCalls = (v: StepCalls | null): void => { stepCallsOverride = v; };

/**
 * D-research1 (owner, 16 Dec 2026): web research before a learning run (lib/research): a short step plan from the site's
 * help pages and guides, given to the planner and the explorer as information (the live page wins). Env
 * FINORCH_RESEARCH=on|off (also 1/0, true/false); unset or anything else = RESEARCH_DEFAULT. Read at each run.
 */
export const RESEARCH_DEFAULT = true;
let researchOverride: boolean | null = null;
export const researchOn = (): boolean => {
  if (researchOverride !== null) return researchOverride;
  const e = (process.env.FINORCH_RESEARCH ?? "").trim().toLowerCase();
  return e === "off" || e === "0" || e === "false" ? false : e === "on" || e === "1" || e === "true" ? true : RESEARCH_DEFAULT;
};
/** Tests: force the switch (null = follow the env again). */
export const setResearch = (v: boolean | null): void => { researchOverride = v; };
