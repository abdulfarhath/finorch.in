/**
 * Government-portal switch (R12, DECISIONS F-16, FX7.2). Read ONLY here (`govMode`): nothing else
 * looks at `ORCHESH_GOV_AUTOMATION`.
 *   off  (default, also any unknown value): a run on a `*.gov.in` / `*.nic.in` host is `prepare` mode: copy buttons
 *        only, no automated act; the user types every field.
 *   fill (the old value `on` means the same): the AI / replay fills fields there; the user still does every gate and
 *        the final submit (gates are never automated, R4).
 * Non-government sites are never affected by the flag. Hosts come from the verified skill's recipe.json `domains`
 * (or the training start URL). Every doubt resolves to prepare (fail closed).
 */
import { and, audit, eq, gateEvents, inArray, isNull, loadVerifiedSkill, runs, skills, type Tx } from "@orchesh/db";
import { zActOp, zRunMode, type Act, type Gates, type Recipe, type RunMode } from "@orchesh/shared";

const M = zRunMode.enum;
const GOV_SUFFIXES = ["gov.in", "nic.in"] as const;

/** Bare lowercase hostname, or null when `d` is anything else (scheme, port, path, odd characters). */
const bareHost = (d: string): string | null => {
  const h = d.trim().toLowerCase().replace(/\.$/, "");
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/.test(h) ? h : null;
};

/** True for gov.in / nic.in and their subdomains. Suffix match on a label boundary: `gov.in.evil.com` is false. */
export const isGovHost = (host: string): boolean => {
  const h = host.trim().toLowerCase().replace(/\.$/, "");
  return GOV_SUFFIXES.some((s) => h === s || h.endsWith(`.${s}`));
};

type GovMode = "off" | "fill";

/** The one read of ORCHESH_GOV_AUTOMATION: `fill` (or the old `on`) = fill, anything else (unset included) = off. */
function govMode(): GovMode {
  const v = process.env.ORCHESH_GOV_AUTOMATION?.trim().toLowerCase();
  return v === "fill" || v === "on" ? "fill" : "off";
}

/** Automation on government portals only in `fill` mode (default off, A-01). */
export const govAutomationOn = () => govMode() === "fill";

/** True when any host is a government host, or is not a clean hostname (fail closed). */
const anyGov = (hosts: readonly string[]) => hosts.some((d) => {
  const h = bareHost(d);
  return h === null || isGovHost(h);
});

/**
 * The mode a run on these hosts may use: `wanted` (replay or training) unless a host is a government portal and the
 * switch is off, then prepare. No hosts at all: prepare (nothing to check against).
 */
export function modeForHosts(hosts: readonly string[], wanted: RunMode = M.replay): RunMode {
  if (hosts.length === 0) return M.prepare;
  if (!anyGov(hosts)) return wanted; // never affected by the flag
  return govAutomationOn() ? wanted : M.prepare;
}

/** Replay run: replay, or prepare on a government portal with the switch off. */
export const runModeFor = (recipeHosts: string[]): RunMode => modeForHosts(recipeHosts, M.replay);

/** Sets the run's mode (runs.mode defaults to prepare). Call inside the run's transaction. */
export async function setRunMode(tx: Tx, runId: string, mode: RunMode) {
  await tx.update(runs).set({ mode }).where(eq(runs.id, runId));
}

/**
 * Decides and stores the mode of a new run from its verified skill. Fail closed: a skill that does not load
 * or verify leaves the run in prepare. A savepoint keeps a failed read from aborting the caller's transaction.
 * No autonomy levels (F-09): a saved soldier replays at once unless the government switch says prepare.
 */
export async function applyRunMode(tx: Tx, run: { id: string; skillId: string | null }): Promise<RunMode> {
  if (!run.skillId) return M.prepare;
  const skillId = run.skillId;
  try {
    return await tx.transaction(async (sp) => {
      const { recipe, gates, skill } = await loadVerifiedSkill(sp, skillId);
      const mode = runModeFor(recipe.domains);
      await setRunMode(sp, run.id, mode);
      // D-integ-review1 (H1): only a government skill that holds the owner's final Submit owes it. A read-only one
      // (download GSTR-2B, check an ARN) ends done; the loop still marks a run whose live page opens such a gate (loop.ts handToHuman).
      // D-integ-review2 (MED-1): or a skill whose LEARNING met the owner's final Submit there (the owner pressed it by hand and the
      // saved steps stop before it): the replay ends on the unfiled page, so the Submit is still the owner's.
      if (anyGov(recipe.domains) && (recipeOwesSubmit(recipe, gates) || (await learnedWithOwnerSubmit(sp, skill.subagentId)))) await markGovSubmitOwed(sp, run.id);
      return mode;
    });
  } catch {
    await markGovSubmitOwed(tx, run.id); // fail closed: a skill that does not verify may be a government one
    return M.prepare;
  }
}

/**
 * D-integ-api: this run is on a government portal and holds the owner's own final Submit (R4, R12), so that Submit is OWED
 * until the owner does it: the public API and its webhooks report the run `needs_owner` (SUBMIT), never `done`, until
 * recordOwnerSubmit. D-integ-review1 (H1): set when the run's verified recipe holds an owner-final gate step on a government
 * portal (applyRunMode), when its skill does not verify (fail closed), and by the loop when a live government page opens an
 * owner-final gate (engine/loop.ts handToHuman) or the replay ends on a government page that still shows one (owedByLastPage: a
 * skill saved without its Submit step). A government page alone (a read-only skill, a login page passed) owes nothing.
 */
export async function markGovSubmitOwed(tx: Tx, runId: string) {
  await tx.update(runs).set({ govSubmitOwed: true }).where(and(eq(runs.id, runId), eq(runs.govSubmitOwed, false)));
}

/**
 * D-integ-review1 (L5): the gate kinds that are "the owner's Submit" of a government filing. SUBMIT always. DSC and EVC only
 * when no later step of the recipe is a SUBMIT, PAYMENT, DSC or EVC gate (then signing IS the filing, as on the GST portal's
 * "File with DSC / EVC"); a signature followed by a Submit is not the filing, the Submit is. PAYMENT never counts: paying a
 * challan files nothing (the return is filed after it). The same rule decides what is owed and what records it as done.
 */
export const OWNER_FINAL_GATES: ReadonlySet<string> = new Set(["SUBMIT"]);
const SIGN_GATES: ReadonlySet<string> = new Set(["DSC", "EVC"]);
const LATER_FINAL: ReadonlySet<string> = new Set(["SUBMIT", "PAYMENT", "DSC", "EVC"]);

/**
 * Is a gate of `kind` the owner's final act? `later` = the gate kinds of the recipe steps after it (undefined = no gate);
 * null = not known (no recipe step: a gate the page showed by itself), which counts a signature as final (fail closed).
 */
export function isOwnerFinalGate(kind: string | null | undefined, later: readonly (string | null | undefined)[] | null): boolean {
  if (!kind) return false;
  if (OWNER_FINAL_GATES.has(kind)) return true;
  if (!SIGN_GATES.has(kind)) return false;
  return later === null || !later.some((k) => !!k && LATER_FINAL.has(k));
}

/** The owner-final test for step `i` of `steps`, with `kindOf` the step's gate kind (recipe `gate` or gates.json). */
export const ownerFinalAt = <S>(steps: readonly S[], i: number, kindOf: (s: S) => string | null | undefined): boolean =>
  i < 0 ? false : isOwnerFinalGate(kindOf(steps[i]!), steps.slice(i + 1).map(kindOf));

/** True when the recipe holds a step whose gate (its own, or gates.json's for that step id) is the owner's final act. */
export function recipeOwesSubmit(recipe: Pick<Recipe, "steps">, gates: Gates): boolean {
  const by = new Map(gates.map((g) => [g.where.step_id, g.kind] as const));
  const kindOf = (s: Recipe["steps"][number]) => s.gate ?? by.get(s.id) ?? null;
  return recipe.steps.some((_, i) => ownerFinalAt(recipe.steps, i, kindOf));
}

/**
 * D-integ-review2 (MED-1): a learning run (mode training; its `skill_id` is the draft it saved) of any version of this skill met an
 * owner-final gate (SUBMIT, DSC, EVC). Facts from the owner's own learning, under RLS; no page words.
 */
export async function learnedWithOwnerSubmit(tx: Tx, subagentId: string): Promise<boolean> {
  const versions = tx.select({ id: skills.id }).from(skills).where(eq(skills.subagentId, subagentId));
  const learned = tx.select({ id: runs.id }).from(runs).where(and(eq(runs.mode, M.training), inArray(runs.skillId, versions)));
  const rows = await tx.select({ kind: gateEvents.kind }).from(gateEvents).where(inArray(gateEvents.runId, learned));
  return rows.some((g) => isOwnerFinalGate(g.kind, null));
}

/**
 * D-integ-api: the owner's own final step (see OWNER_FINAL_GATES) of a government run was confirmed (engine/loop.ts
 * confirmHuman), or (D-integ-review2) the page moved on after the owner's Continue at a Submit gate the recipe does not mark.
 * Only a run that owes it is marked: there free mode never approves in code (freeHostsOk refuses a government host), so the
 * confirmed step is the owner's own press or the owner's [Yes]. One audit row when it is recorded (ids and words of code only).
 */
export async function recordOwnerSubmit(tx: Tx, runId: string, by?: { userId: string; how: string }) {
  const done = await tx.update(runs).set({ ownerSubmitAt: new Date() })
    .where(and(eq(runs.id, runId), eq(runs.govSubmitOwed, true), isNull(runs.ownerSubmitAt))).returning({ id: runs.id });
  if (done.length && by) await audit(tx, { userId: by.userId, actor: "user", action: "run.owner_submit", target: runId, detail: by.how.slice(0, 200) });
}

/**
 * D-integ-review2 (closes SHORTCUTS 378): the owner's own word on an ended government run that still owes the Submit, from the
 * code-built card ([I submitted it] / [Nothing to submit]). Owner only (RLS: another user's run is not found), once: a second
 * press finds nothing (null). `submitted` writes owner_submit_at; "nothing" clears the owed mark. Audited either way.
 */
export async function ownerSubmitAnswer(tx: Tx, userId: string, runId: string, submitted: boolean): Promise<{ status: string } | null> {
  const owed = and(eq(runs.id, runId), eq(runs.userId, userId), eq(runs.govSubmitOwed, true), isNull(runs.ownerSubmitAt));
  const [r] = submitted
    ? await tx.update(runs).set({ ownerSubmitAt: new Date() }).where(owed).returning({ status: runs.status })
    : await tx.update(runs).set({ govSubmitOwed: false }).where(owed).returning({ status: runs.status });
  if (!r) return null;
  await audit(tx, { userId, actor: "user", action: submitted ? "run.owner_submit" : "run.owner_nothing_to_submit", target: runId, detail: "the owner's word on the run card" });
  return { status: r.status };
}

/** True when any host is a government host or not a clean hostname (fail closed), or there is none: a cover or a code approval is refused there. */
export const govOrUnknownHosts = (hosts: readonly (string | null | undefined)[]): boolean => {
  const hs = hosts.filter((h): h is string => !!h && h.trim() !== "").map((h) => h.replace(/:\d+$/, ""));
  return hs.length === 0 || anyGov(hs);
};

export class ActNotAllowedError extends Error {}

/**
 * Server-side R12 check for the run loop, before any `do` is sent: in prepare (and demo, where the user acts) only
 * WAIT is allowed. Replay and training may act; gates are refused elsewhere (resolver / extension, R4).
 */
export function assertActAllowed(run: { mode: RunMode }, act: Pick<Act, "op">) {
  if (run.mode !== M.replay && run.mode !== M.training && act.op !== zActOp.enum.WAIT) {
    throw new ActNotAllowedError("Prepare run: only WAIT is allowed (R12).");
  }
}

/** True when any host (a `host:port` too) is a government portal (gov.in / nic.in). */
export const anyGovHost = (hosts: readonly string[]): boolean => hosts.some((h) => isGovHost(h.replace(/:\d+$/, "")));

/** Payment / checkout hosts by host-name words (the one list: training's outside-page kind and free mode both read it). */
const PAY_HOST = /(^|[.-])(pay|payment|payments|checkout|razorpay|paytm|stripe|billdesk|payu|ccavenue|juspay|cashfree|phonepe|paypal)([.-]|$)/;
export const isPayHost = (host: string): boolean => PAY_HOST.test(host.trim().toLowerCase().replace(/:\d+$/, ""));

/**
 * D-free (8 Dec, "Pay stays mine"): may free mode approve a Send / Submit / File in code for a run on these hosts? Only with at
 * the live page host known, every host a clean hostname, and none a government portal (R12) or a payment host. Fails closed.
 */
export function freeHostsOk(page: string | null | undefined, more: readonly (string | null | undefined)[] = []): boolean {
  if (!page || page.trim() === "") return false; // the live page host is required: with none (even with known domains) it asks
  const hs = [page, ...more].filter((h): h is string => !!h && h.trim() !== "");
  return hs.every((h) => {
    const b = bareHost(h.replace(/:\d+$/, ""));
    return b !== null && !isGovHost(b) && !PAY_HOST.test(b);
  });
}
