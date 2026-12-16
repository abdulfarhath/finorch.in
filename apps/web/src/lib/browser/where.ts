/**
 * D-srv / D-cloudrun6: where a run happens. "local" = the user's own Chrome through the extension; "server" = the FINORCH live
 * browser. The account's choice (Settings › Tasks "Where tasks run": ask, the default; My Chrome; FINORCH live browser) is read
 * from /api/browser/where. With "ask", the run page's choice (WhereChoice) holds for this page, else My Chrome.
 * The old browser key `finorch.where` is moved into the account once and then removed. Browser only.
 */
export type Where = "local" | "server";
export type DefaultWhere = "ask" | Where;
const OLD_KEY = "finorch.where";

/** The chat's and the skill page's start paths honour "server" (lib/browser/start-run.ts): the Where select and the "run it here" button show. */
export const SERVER_START_HOOK = true;

let choice: Where | null = null;
let loaded: Promise<DefaultWhere> | null = null;

export interface WhereDeps {
  fetch: typeof fetch;
  storage: Pick<Storage, "getItem" | "removeItem"> | undefined;
}

const browserDeps = (): WhereDeps => ({ fetch: (...a) => fetch(...a), storage: (() => { try { return globalThis.localStorage; } catch { return undefined; } })() });

/** The account's choice (once per page). Moves the old browser key in when the account has none yet. */
export async function loadDefaultWhereWith(d: WhereDeps): Promise<DefaultWhere> {
  try {
    const r = await d.fetch("/api/browser/where", { cache: "no-store" });
    const j = (await r.json()) as { defaultWhere?: DefaultWhere; chosen?: boolean };
    const old = d.storage?.getItem(OLD_KEY);
    if (old === "local" || old === "server") {
      let now = j.defaultWhere ?? "ask";
      if (!j.chosen) {
        const m = await d.fetch("/api/browser/where", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ where: old, from: "browser" }) });
        if (m.ok) now = ((await m.json()) as { defaultWhere?: DefaultWhere }).defaultWhere ?? old;
      }
      if (j.chosen || now === old) d.storage?.removeItem(OLD_KEY);
      return now;
    }
    return j.defaultWhere === "local" || j.defaultWhere === "server" ? j.defaultWhere : "ask";
  } catch {
    return "ask";
  }
}

export function loadDefaultWhere(): Promise<DefaultWhere> {
  return (loaded ??= loadDefaultWhereWith(browserDeps()));
}

/** Where the next task of this page starts. */
export async function getWhere(): Promise<Where> {
  const d = await loadDefaultWhere();
  return choice ?? (d === "ask" ? "local" : d); // a choice made on this page wins for this page
}

/** This page's choice (with "Ask me every time"; the run page's select, or "Use my Chrome" after a live browser did not start). */
export function setWhere(w: Where): void {
  choice = w;
}

/** Ask the server to run this run in the FINORCH browser. The chat's start path calls this when `getWhere()` is "server". */
export async function startServerRun(start: { run_id: string; mode: string; start_url?: string; title?: string; who?: string }): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await fetch("/api/browser/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(start) });
    const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return { ok: r.ok && j.ok === true, ...(j.error ? { error: j.error } : {}) };
  } catch {
    return { ok: false, error: "network" };
  }
}
