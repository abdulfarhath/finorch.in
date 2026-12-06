/**
 * M12 J3 / J4 (D-rev12): pure rules of the approve gate and the login password, so a test needs no database.
 * Relative imports only (node:test from the repo root has no "@/" alias).
 */

/** The bare hostname of a snapshot's `host` (lowercase, no port), or undefined. The login password is named by it. */
export const pageHost = (host: string | null | undefined): string | undefined => {
  const h = (host ?? "").toLowerCase().replace(/:\d+$/, "");
  return /^[a-z0-9.-]+$/.test(h) ? h : undefined;
};

/** Run statuses after which nothing is saved for the run. */
const ENDED = new Set(["done", "failed", "stopped"]);

/**
 * J4: may the missing_data card save the password `name` for this run? Only for a live TRAINING run that asked for
 * this very name (its login gate). Checked BEFORE the save: else a password could stay in the session for ever.
 */
export function secretSaveOk(run: { mode: string; status: string; asked?: string[] } | undefined, name: string): boolean {
  return !!run && run.mode === "training" && !ENDED.has(run.status) && (run.asked ?? []).includes(name);
}

/**
 * J4: the passwords to clear from the session when the run ends: every one asked for or given in this run, unless
 * the user ticked "save for next time" for it. So a password saved by any path for this run does not stay.
 */
export function secretsToForget(tr: { secretAsked?: string[]; dropSecrets?: string[]; keepSecrets?: string[] } | undefined): string[] {
  const keep = new Set(tr?.keepSecrets ?? []);
  return [...new Set([...(tr?.secretAsked ?? []), ...(tr?.dropSecrets ?? [])])].filter((n) => !keep.has(n));
}

/**
 * J3: may a Yes on the approve card click now? Only while the run runs or waits for the user. Never while it is
 * paused (also a run parked for a side task), taken over, queued, at review or ended.
 */
export const approveRunOk = (status: string, held: string | undefined): boolean =>
  (status === "running" || status === "waiting_human") && held === undefined;
