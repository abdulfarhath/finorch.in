/**
 * Government-portal switch (R11, A-01, FX7.2). ORCHESH_GOV_AUTOMATION is read ONLY here (`govMode`): `off` (default,
 * copy buttons only) or `fill` (the AI fills; the user does every gate and the submit); the old value `on` = `fill`.
 * With the switch off, a run whose skill
 * touches a `*.gov.in` / `*.nic.in` host runs in Prepare + check: no automation, the human types (docs/01 §5).
 * Hosts come from the verified skill's recipe.json `domains` (zRecipe). Every doubt resolves to prepare_check.
 */
import { eq, loadVerifiedSkill, runs, type Tx } from "@orchesh/db";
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

export type GovMode = "off" | "fill";

/** The one read of ORCHESH_GOV_AUTOMATION: `fill` (or the old `on`) = fill, anything else (unset included) = off. */
export function govMode(): GovMode {
  const v = process.env.ORCHESH_GOV_AUTOMATION?.trim().toLowerCase();
  return v === "fill" || v === "on" ? "fill" : "off";
}

/** Automation on government portals only in `fill` mode (default off, A-01). */
export const govAutomationOn = () => govMode() === "fill";

/** prepare_check when any host is a government host (or not a clean hostname, or there are none) and automation is off. */
export function runModeFor(recipeHosts: string[]): RunMode {
  if (govAutomationOn()) return M.replay;
  if (recipeHosts.length === 0) return M.prepare;
  const gov = recipeHosts.some((d) => {
    const h = bareHost(d);
    return h === null || isGovHost(h);
  });
  return gov ? M.prepare : M.replay;
}

/** Sets the run's mode (runs.mode defaults to prepare_check). Call inside the run's transaction. */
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
      return mode;
    });
  } catch {
    return M.prepare;
  }
}

export class ActNotAllowedError extends Error {}

/** Server-side R11 check for the run loop (B4.3), before any `do` is sent: in prepare_check only WAIT is allowed. */
export function assertActAllowed(run: { mode: RunMode }, act: Pick<Act, "op">) {
  if (run.mode !== M.replay && act.op !== zActOp.enum.WAIT) {
    throw new ActNotAllowedError("Prepare + check run: only WAIT is allowed (R11).");
  }
}
