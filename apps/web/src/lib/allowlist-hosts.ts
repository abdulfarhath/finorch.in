/**
 * The hosts the extension may act on (GET /api/extension/allowlist): domains of the user's confirmed rules (approved, not
 * waiting for re-review, verdict not `stop`). D-core3-b5c: the www / bare sibling of such a host is added ONLY when the sibling
 * has no rule of its own (no stop, no re-review, no pending): the user's own decision for a host is never overridden. The
 * extension keeps matching exact hosts.
 */
export interface RuleRow { domain: string; action?: string; verdict: string; approvedAt: Date | null; reviewNeeded: boolean }

// Exact lowercase hostname: labels of a-z 0-9 -, at least one dot (localhost is added by the route).
export const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function allowlistHosts(rows: readonly RuleRow[]): string[] {
  // Same spelling rules for every row: trim, lowercase, no trailing dot (URL.hostname keeps one: "x.com.").
  const name = (r: RuleRow) => r.domain.trim().toLowerCase().replace(/\.+$/, "");
  const own = new Set(rows.map(name));
  // A stop rule for ALL actions ("*") keeps the host off the list, even when another row for it allows (the user's stop
  // wins, as the run's own site check treats it). A stop for one action only leaves the host usable for the others.
  const stopped = new Set(rows.filter((r) => r.verdict === "stop" && r.action === "*").map(name));
  const ok = rows
    .filter((r) => r.verdict !== "stop" && r.approvedAt && !r.reviewNeeded)
    .map(name)
    .filter((d) => HOST_RE.test(d) && !stopped.has(d));
  const out = new Set(ok);
  for (const h of ok) {
    const sibling = h.startsWith("www.") ? h.slice(4) : `www.${h}`;
    // Only a true www / bare pair: never derive a sibling that itself still starts with "www." from a "www.www." host.
    if (h.startsWith("www.www.")) continue;
    if (!own.has(sibling) && !stopped.has(sibling) && HOST_RE.test(sibling)) out.add(sibling);
  }
  return [...out].sort();
}
