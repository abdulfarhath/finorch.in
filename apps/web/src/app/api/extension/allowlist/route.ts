/**
 * GET /api/extension/allowlist — hosts the extension may act on (CONTRACT.md, A-21).
 * Hosts = domains of the user's rules that are confirmed (approved_at set), not waiting for re-review,
 * and whose verdict is not `stop` (+ the unruled www / bare sibling, lib/allowlist-hosts.ts); plus `localhost` outside production (simulator).
 */
import { rules, withUser } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";
import { allowlistHosts } from "@/lib/allowlist-hosts";

export async function GET(req: Request) {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const rows = await withUser(appDb(), device.userId, (tx) =>
    tx.select({ domain: rules.domain, action: rules.action, verdict: rules.verdict, approvedAt: rules.approvedAt, reviewNeeded: rules.reviewNeeded }).from(rules),
  );
  const hosts = new Set(allowlistHosts(rows)); // D-core3-b5c: the www / bare sibling only when it has no rule of its own
  if (process.env.NODE_ENV !== "production") hosts.add("localhost");
  return jsonNoStore({ hosts: [...hosts].slice(0, 500) });
}
