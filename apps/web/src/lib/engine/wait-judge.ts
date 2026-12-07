/**
 * CORE2-4 (SPEC-5 §5.3): the pure part of the wait check (`wait-post.ts`): one wait's postcondition polled on the page
 * at 0, 100, 250, 500, 1000 … ms (POST_POLL_MS, within POST_TIMEOUT_MS). Value-blind: `{param}` by hash (R2).
 */
import { checkPost, POST_POLL_MS, POST_TIMEOUT_MS, type ParamHashes, type Post } from "@orchesh/resolver";
import type { RecipePage } from "@orchesh/shared";
import type { Snapshot } from "@orchesh/snapshot";

export type WaitCheck =
  | { state: "pass" }
  | { state: "fail"; reason: string }
  | { state: "unknown"; reason: string };

export interface WaitJudge {
  /** The wait's postcondition (templates only); undefined = nothing to prove (the engine's own check decides). */
  post: Post | undefined;
  /** The page now (read again on every poll). */
  page(): { snap?: Snapshot; host?: string };
  hashes: ParamHashes;
  pages?: Readonly<Record<string, RecipePage>>;
  /** Submit: the page moved off the gate's page (a new page is proof enough). */
  moved?(snap: Snapshot): boolean;
  /** A fresh look at the page after `ms` (the live run's socket); undefined = none came (then `page()` is read). */
  look?(ms: number): Promise<{ snap?: Snapshot; host?: string } | undefined>;
}

const nap = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

/**
 * Looks at the page now (a fresh look when the run is live: the held page may be from before the user's press), then
 * after each POST_POLL_MS wait (within POST_TIMEOUT_MS); the last reason on a fail.
 */
export async function judgeWait(j: WaitJudge, sleep: (ms: number) => Promise<void> = nap): Promise<WaitCheck> {
  if (!j.post) return { state: "pass" };
  const at = async (ms: number) => {
    // CORE2-2f: no fresh look came (the extension refuses a look while its gate is open, a closed socket): the held page
    // is from before the user's step, so it proves nothing. unknown (the engine checks the page after the gate closes).
    if (j.look) return (await j.look(ms)) ?? { stale: true as const };
    if (ms) await sleep(ms);
    return j.page();
  };
  let waited = 0;
  let reason = "the page was not seen";
  for (let i = 0; ; i++) {
    const seen = await at(i === 0 ? 0 : POST_POLL_MS[i - 1]!);
    if ("stale" in seen) return { state: "unknown", reason: "no fresh look at the page" };
    const { snap, host } = seen;
    if (!snap) return { state: "unknown", reason: "no page was seen for this run" };
    if (j.moved?.(snap)) return { state: "pass" };
    const v = checkPost(j.post, { snap, ...(host ? { host } : {}), hashes: j.hashes, ...(j.pages ? { pages: j.pages } : {}) });
    if (v.pass) return { state: "pass" };
    reason = v.reason;
    const next = POST_POLL_MS[i];
    if (next === undefined || waited + next > POST_TIMEOUT_MS) return { state: "fail", reason };
    waited += next;
  }
}
