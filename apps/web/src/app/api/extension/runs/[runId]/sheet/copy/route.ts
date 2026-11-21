/**
 * POST /api/extension/runs/:runId/sheet/copy — one value for the user's clipboard (CONTRACT.md, B5.7, R2, R11).
 * Only for a prepare_check run that has not ended, and only for a valid row of its sheet. Decrypts that one field
 * (aad = vault token). One audit row per copy with the bind name only; the value is never logged.
 */
import { and, clientFields, eq, isTerminal, piiVault, withUser } from "@orchesh/db";
import { zBindName, zRunMode } from "@orchesh/shared";
import { decryptField, keyProviderFromEnv } from "@orchesh/vault";
import { z } from "zod";
import { auditAs } from "@/lib/audit";
import { appDb } from "@/lib/db";
import { jsonNoStore, requireDevice } from "@/lib/device";
import { loadRunSheet, zRunId } from "../sheet";

const zCopy = z.strictObject({ bind: zBindName.max(120) });

class Refused extends Error {}

export async function POST(req: Request, { params }: { params: Promise<{ runId: string }> }) {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const id = zRunId.safeParse((await params).runId);
  if (!id.success) return jsonNoStore({ error: "not_found" }, 404);
  const body = zCopy.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonNoStore({ error: "bad_request" }, 400);
  const { bind } = body.data;

  try {
    const value = await withUser(appDb(), device.userId, async (tx) => {
      const sheet = await loadRunSheet(tx, device.userId, id.data);
      if (!sheet) return null;
      if (sheet.mode !== zRunMode.enum.prepare_check || isTerminal(sheet.status)) {
        throw new Refused("not_prepare_check");
      }
      if (!sheet.fields.some((f) => f.bind === bind && f.valid)) throw new Refused("not_a_valid_row");
      const [r] = await tx.select({
        plain: clientFields.plainValue, token: clientFields.vaultToken,
        ciphertext: piiVault.ciphertext, dataKeyId: piiVault.dataKeyId,
      }).from(clientFields)
        .leftJoin(piiVault, eq(piiVault.token, clientFields.vaultToken))
        .where(and(eq(clientFields.clientId, sheet.clientId), eq(clientFields.field, bind)));
      let v: string | null = r?.plain ?? null;
      if (r?.token) {
        if (!r.ciphertext || !r.dataKeyId) throw new Refused("no_value");
        v = await decryptField(keyProviderFromEnv(), { ciphertext: r.ciphertext, dataKeyId: r.dataKeyId }, r.token);
      }
      if (v === null || v.length > 4096) throw new Refused("no_value");
      await auditAs(tx, { userId: device.userId, actor: "extension" }, "run.sheet.copy", id.data, bind);
      return v;
    });
    if (value === null) return jsonNoStore({ error: "not_found" }, 404);
    return jsonNoStore({ value });
  } catch (e) {
    if (e instanceof Refused) return jsonNoStore({ error: e.message }, 409);
    // Skill failed verification or decrypt failed: refuse without detail (never echo a value).
    return jsonNoStore({ error: "unavailable" }, 409);
  }
}
