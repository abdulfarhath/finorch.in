/**
 * #15: who opens the browser for an API-started run, after the start commits. Default: the FINORCH browser (our
 * server's Chrome, D-srv) when this server has one (BROWSER_HOST_SECRET); else the run waits (`browser: "waiting"`)
 * and the owner sees it in the app. The bench swaps the launcher for its fake extension (setApiLauncher).
 * The start message holds no value (a title, the start page, a palette): R2.
 */
import { startRefusal } from "../browser/guards";
import { hostConfig, httpHostClient } from "../browser/host-client";
import { serverRuns } from "../browser/registry";
import { asDeviceUser } from "../session";
import { hasSocket } from "../ws/gateway";
import type { ExtStart } from "../tell-extension";
import type { Launcher } from "./runs";

// shortcut: no server browser = the API run waits; the owner's extension is not told — upgrade: a start inbox the extension polls (SHORTCUTS 322)
const serverLauncher: Launcher = async (userId, start) => {
  const cfg = hostConfig();
  if (!cfg) return { ok: false };
  if (startRefusal({ hasSocket: hasSocket(start.run_id), isServerRun: !!serverRuns.get(start.run_id, userId) })) return { ok: false };
  const host = httpHostClient(cfg);
  const msg = { t: "start", run_id: start.run_id, mode: start.mode, ...(start.start_url ? { start_url: start.start_url } : {}), ...(start.title ? { title: start.title } : {}), ...(start.who ? { who: start.who } : {}) };
  try {
    let r = await host.start({ userId, start: msg });
    if (!r.ok && r.error === "not_paired") {
      // The first run of this browser session: one pairing code for this user (the same path as /api/browser/start).
      const { autoPairCode } = await import("../../app/(app)/settings/actions");
      const made = await asDeviceUser(userId, () => autoPairCode());
      if ("error" in made) return { ok: false };
      r = await host.start({ userId, start: msg, pairCode: made.code });
    }
    if (r.ok) serverRuns.set(start.run_id, userId);
    return { ok: r.ok };
  } catch {
    return { ok: false };
  }
};

const g = globalThis as unknown as { finorchApiLauncher?: Launcher };

export const apiLauncher = (): Launcher => g.finorchApiLauncher ?? serverLauncher;
/** Bench / tests: replace the launcher (null puts the default back). */
export const setApiLauncher = (fn: Launcher | null) => { g.finorchApiLauncher = fn ?? undefined; };
export type { ExtStart };
