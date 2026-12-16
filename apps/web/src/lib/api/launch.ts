/**
 * #15: who opens the browser for an API-started run, after the start commits. Default: the FINORCH browser (our
 * server's Chrome, D-srv, lib/browser/live.ts) for a run placed there (runs.where = server, D-startcard4); else the run waits (`browser: "waiting"`)
 * and the owner sees it in the app. The bench swaps the launcher for its fake extension (setApiLauncher).
 * The start message holds no value (a title, the start page, a palette): R2.
 */
import type { ExtStart } from "../tell-extension";
import type { Launcher } from "./runs";

// shortcut: no server browser = the API run waits; the owner's extension is not told — upgrade: a start inbox the extension polls (SHORTCUTS 322)
const serverLauncher: Launcher = async (userId, start, o) => {
  // D-startcard4: only a run placed in the live browser (runs.where = server, from Settings > Tasks) is started there; a run
  // placed in the owner's own Chrome waits for it, as a run does on a server with no live browser.
  if (o.where !== "server") return { ok: false };
  const { startLive } = await import("../browser/live");
  const r = await startLive(userId, { run_id: start.run_id, mode: start.mode, ...(start.start_url ? { start_url: start.start_url } : {}), ...(start.title ? { title: start.title } : {}), ...(start.who ? { who: start.who } : {}) });
  return { ok: r.ok };
};

const g = globalThis as unknown as { finorchApiLauncher?: Launcher };

export const apiLauncher = (): Launcher => g.finorchApiLauncher ?? serverLauncher;
/** Bench / tests: replace the launcher (null puts the default back). */
export const setApiLauncher = (fn: Launcher | null) => { g.finorchApiLauncher = fn ?? undefined; };
export type { ExtStart };
