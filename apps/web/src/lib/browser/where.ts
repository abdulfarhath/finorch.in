/** D-srv: where a run happens. "local" = the user's own Chrome through the extension (the default); "server" = the FINORCH browser. Browser only. */
export type Where = "local" | "server";
const KEY = "finorch.where";

/**
 * The chat's start path (chat/actions.ts) does not call startServerRun yet: the hook is added at the merge. Until then the
 * "Where" select and the "run it here" button stay hidden, so a user cannot pick a mode nothing honours.
 */
export const SERVER_START_HOOK = false;

export function getWhere(): Where {
  try {
    return globalThis.localStorage?.getItem(KEY) === "server" ? "server" : "local";
  } catch {
    return "local";
  }
}

export function setWhere(w: Where): void {
  try {
    globalThis.localStorage?.setItem(KEY, w);
  } catch {
    /* private mode: the choice is for this page only */
  }
}

/** Ask the server to run this run in the FINORCH browser. The chat's start path calls this when `getWhere() === "server"`. */
export async function startServerRun(start: { run_id: string; mode: string; start_url?: string; title?: string; who?: string }): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await fetch("/api/browser/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(start) });
    const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return { ok: r.ok && j.ok === true, ...(j.error ? { error: j.error } : {}) };
  } catch {
    return { ok: false, error: "network" };
  }
}
