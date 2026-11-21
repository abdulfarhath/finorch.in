/**
 * Government-portal switch (R11, A-01). With ORCHESH_GOV_AUTOMATION not exactly `on`, a run whose skill
 * touches a `*.gov.in` / `*.nic.in` host runs in Prepare + check: no automation, the human types (docs/01 §5).
 * Hosts come from the verified skill's recipe.json `domains` (zRecipe). Every doubt resolves to prepare_check.
 */
import { eq, loadVerifiedSkill, runs, type Tx } from "@orchesh/db";
import { zActOp, zAutonomy, zRunMode, type Act, type Autonomy, type RunMode } from "@orchesh/shared";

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

/** Automation on government portals only when the env is exactly `on` (default off, A-01). */
export const govAutomationOn = () => process.env.ORCHESH_GOV_AUTOMATION === "on";

/** prepare_check when any host is a government host (or not a clean hostname, or there are none) and automation is off. */
export function runModeFor(recipeHosts: string[]): RunMode {
  if (govAutomationOn()) return M.autofill;
  if (recipeHosts.length === 0) return M.prepare_check;
  const gov = recipeHosts.some((d) => {
    const h = bareHost(d);
    return h === null || isGovHost(h);
  });
  return gov ? M.prepare_check : M.autofill;
}

/** Sets the run's mode (runs.mode defaults to prepare_check). Call inside the run's transaction. */
export async function setRunMode(tx: Tx, runId: string, mode: RunMode) {
  await tx.update(runs).set({ mode }).where(eq(runs.id, runId));
}

/**
 * Decides and stores the mode of a new run from its verified skill. Fail closed: a skill that does not load
 * or verify leaves the run in prepare_check. A savepoint keeps a failed read from aborting the caller's transaction.
 * A run at autonomy `suggest` never acts (docs/06 §6), so it is Prepare + check from the start: the extension reads
 * the mode once at run start to show the sheet.
 */
export async function applyRunMode(tx: Tx, run: { id: string; skillId: string; autonomyLevel: Autonomy }): Promise<RunMode> {
  try {
    return await tx.transaction(async (sp) => {
      const { recipe } = await loadVerifiedSkill(sp, run.skillId);
      const mode = run.autonomyLevel === zAutonomy.enum.suggest ? M.prepare_check : runModeFor(recipe.domains);
      await setRunMode(sp, run.id, mode);
      return mode;
    });
  } catch {
    return M.prepare_check;
  }
}

export class ActNotAllowedError extends Error {}

/** Server-side R11 check for the run loop (B4.3), before any `do` is sent: in prepare_check only WAIT is allowed. */
export function assertActAllowed(run: { mode: RunMode }, act: Pick<Act, "op">) {
  if (run.mode !== M.autofill && act.op !== zActOp.enum.WAIT) {
    throw new ActNotAllowedError("Prepare + check run: only WAIT is allowed (R11).");
  }
}
