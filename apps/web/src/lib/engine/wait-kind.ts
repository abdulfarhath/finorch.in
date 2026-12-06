/**
 * CORE2-5 phase 2, SPEC-5 A1: the state of a run that cannot go on by itself, by cause. Pure (no `@/` imports).
 * - setup: the user fixes something outside the run (token cap / no API key, a site rule, a page FINORCH could not
 *   open): waiting_human with gate SETUP; the your-turn card's continue goes on.
 * - needs_repair: the portal changed the page (PAGE_CHANGED): the skill needs a repair.
 * - paused: anything else (user pause, take over and side task are paused elsewhere).
 */
export type PauseCode = "PAGE_CHANGED" | "LIMIT_REACHED" | "KEY_FAILED" | "RULE_STOP" | "OPEN_FAILED" | "UNKNOWN";

export function waitKind(code: PauseCode): "setup" | "needs_repair" | "paused" {
  if (code === "PAGE_CHANGED") return "needs_repair";
  if (code === "LIMIT_REACHED" || code === "KEY_FAILED" || code === "RULE_STOP" || code === "OPEN_FAILED") return "setup";
  return "paused";
}

/** The SETUP card's lines: the lead, then the reason in lines of at most 120 characters (split at spaces; max 6). */
export function setupLines(reason: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of reason.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length > 120 && cur) { out.push(cur); cur = w.slice(0, 120); } else cur = next.slice(0, 120);
  }
  if (cur) out.push(cur);
  return ["Waiting for you: fix this, then press the button here.", ...out].slice(0, 6);
}
