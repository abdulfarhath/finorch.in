/**
 * D-srv / D-cloudrun1 (G4): which runs happen in the FINORCH live browser: `runs."where"` (migration 0044), read under RLS.
 * Every web process sees the same answer, and a restart loses nothing (it replaced an in-memory map).
 * `run` is how a store gets a transaction as one user (the app wires `withUser(appDb(), userId, fn)`; tests a fake).
 */
import { runWhereOf, setRunWhere, type Tx } from "@orchesh/db";

export type AsUser = <T>(userId: string, fn: (tx: Tx) => Promise<T>) => Promise<T>;

export interface ServerRuns {
  /** Only the owner sees it: another user's run is "not a server run" to you (RLS). */
  isServer(runId: string, userId: string): Promise<boolean>;
  /** The run goes to the live browser (true) or back to the user's own Chrome (false). */
  mark(runId: string, userId: string, server: boolean): Promise<boolean>;
}

export function serverRunsOn(asUser: AsUser): ServerRuns {
  return {
    isServer: async (runId, userId) => (await asUser(userId, (tx) => runWhereOf(tx, runId)).catch(() => null)) === "server",
    mark: (runId, userId, server) => asUser(userId, (tx) => setRunWhere(tx, runId, server ? "server" : "local")),
  };
}

/** The app's store: the app role pool, RLS on the user. Lazy: no pool is opened until a call. */
export const serverRuns: ServerRuns = serverRunsOn(async (userId, fn) => {
  const [{ withUser }, { appDb }] = await Promise.all([import("@orchesh/db"), import("../db")]);
  return withUser(appDb(), userId, fn);
});
