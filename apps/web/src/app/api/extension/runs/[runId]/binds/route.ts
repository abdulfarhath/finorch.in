/**
 * GET /api/extension/runs/:runId/binds — salt + one hash per session value NAME of the run's work session, for the
 * extension's local match of a value the user typed in a human step (CONTRACT.md §2, §7) or in a demo recording (§9).
 * `hash = fnv64(salt + normalised value)`, taken when each value was written (FX1.3): nothing is decrypted here and
 * no value leaves the server. Asked values that are still empty have no hash and are left out.
 * Only a non-terminal run of this device's account. `no-store`. One audit row with the run id and a count.
 */
import { z } from "zod";
import { and, eq, isTerminal, runBindHashes, runs, withUser } from "@orchesh/db";
import { auditAs } from "@/lib/audit";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";

const zId = z.uuid();
const HASH = /^[0-9a-f]{16}$/;
const SALT = /^[0-9a-f]{16,64}$/;

export async function GET(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const id = zId.safeParse((await params).runId);
  if (!id.success) return jsonNoStore({ error: "not_found" }, 404);
  const userId = device.userId;
  try {
    const body = await withUser(appDb(), userId, async (tx) => {
      const [r] = await tx.select({ status: runs.status, sessionId: runs.sessionId }).from(runs)
        .where(and(eq(runs.id, id.data), eq(runs.userId, userId)));
      if (!r || isTerminal(r.status)) return null;
      const got = await runBindHashes(tx, id.data); // CORE2-1: this run's values (then the profile's), never another run's
      // shortcut: the salt is the user's value salt (profile work session), not a fresh one per run (a fresh salt would need every value decrypted) — upgrade: per-run salt with hashes taken in the extension from a server-sent HMAC key
      if (!got || !SALT.test(got.salt)) return { salt: "0".repeat(32), binds: [] };
      const binds = got.binds.filter((b) => HASH.test(b.hash)).slice(0, 1000);
      await auditAs(tx, { userId, actor: "extension" }, "run.binds", id.data, `${binds.length} binds`);
      return { salt: got.salt, binds };
    });
    if (!body) return jsonNoStore({ error: "not_found" }, 404);
    return jsonNoStore(body);
  } catch {
    return jsonNoStore({ error: "unavailable" }, 409);
  }
}
