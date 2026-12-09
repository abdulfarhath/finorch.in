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
import { and, eq, isNull, loadVerifiedSkill, runs, type Tx } from "@orchesh/db";
import { zActOp, zRunMode, type Act, type RunMode } from "@orchesh/shared";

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
      const { recipe } = await loadVerifiedSkill(sp, skillId);
      const mode = runModeFor(recipe.domains);
      await setRunMode(sp, run.id, mode);
      if (anyGov(recipe.domains)) await markGovSubmitOwed(sp, run.id);
      return mode;
    });
  } catch {
    await markGovSubmitOwed(tx, run.id); // fail closed: a skill that does not verify may be a government one
    return M.prepare;
  }
}

/**
 * D-integ-api: this run is on a government portal, so its final Submit is the owner's own (R4, R12) and is OWED until the
 * owner does it: the public API and its webhooks report the run `needs_owner` (SUBMIT), never `done`, until
 * recordOwnerSubmit. Set when the mode is decided, and by the loop when a live page turns out to be a government host.
 */
export async function markGovSubmitOwed(tx: Tx, runId: string) {
  await tx.update(runs).set({ govSubmitOwed: true }).where(and(eq(runs.id, runId), eq(runs.govSubmitOwed, false)));
}

/** Gate kinds whose step, done by the owner, is the owner's own final act on a government portal (it files the return). */
export const OWNER_FINAL_GATES: ReadonlySet<string> = new Set(["SUBMIT", "PAYMENT", "DSC", "EVC"]);

/**
 * D-integ-api: the owner's own Submit (or Pay / DSC / EVC) step of a government run was confirmed (engine/loop.ts
 * confirmHuman). Only a run that owes it is marked: there free mode never approves in code (freeHostsOk refuses a
 * government host), so the confirmed step is the owner's own press or the owner's [Yes].
 */
export async function recordOwnerSubmit(tx: Tx, runId: string) {
  await tx.update(runs).set({ ownerSubmitAt: new Date() }).where(and(eq(runs.id, runId), eq(runs.govSubmitOwed, true), isNull(runs.ownerSubmitAt)));
}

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
