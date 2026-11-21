/**
 * GET /api/extension/allowlist — hosts the extension may act on (CONTRACT.md, A-21).
 * Hosts = domains of the user's rules that are confirmed (approved_at set), not waiting for re-review,
 * and whose verdict is not `stop`; plus `localhost` outside production (simulator).
 */
import { and, eq, isNotNull, ne, rules, withUser } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";

// Exact lowercase hostname: labels of a-z 0-9 -, at least one dot (localhost is added separately).
const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export async function GET(req: Request) {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const rows = await withUser(appDb(), device.userId, (tx) =>
    tx
      .selectDistinct({ domain: rules.domain })
      .from(rules)
      .where(and(ne(rules.verdict, "stop"), isNotNull(rules.approvedAt), eq(rules.reviewNeeded, false))),
  );
  const hosts = new Set(rows.map((r) => r.domain.trim().toLowerCase()).filter((d) => HOST_RE.test(d)));
  if (process.env.NODE_ENV !== "production") hosts.add("localhost");
  return jsonNoStore({ hosts: [...hosts].slice(0, 500) });
}
