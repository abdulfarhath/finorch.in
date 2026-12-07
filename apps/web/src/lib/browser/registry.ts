/**
 * D-srv: which runs happen in the server browser. In memory (per process, lost on restart).
 * shortcut: in-memory run -> where map — upgrade: a `runs.where` column ('local' | 'server') with a migration.
 */
export interface ServerRun {
  userId: string;
  startedAt: number;
}
const g = globalThis as unknown as { finorchServerRuns?: Map<string, ServerRun> };
const runs = (g.finorchServerRuns ??= new Map());

export const serverRuns = {
  set: (runId: string, userId: string): void => void runs.set(runId, { userId, startedAt: Date.now() }),
  /** Only the owner sees it: another user's run is "not a server run" to you. */
  get: (runId: string, userId: string): ServerRun | undefined => {
    const r = runs.get(runId);
    return r && r.userId === userId ? r : undefined;
  },
  delete: (runId: string): void => void runs.delete(runId),
  clear: (): void => runs.clear(),
};
