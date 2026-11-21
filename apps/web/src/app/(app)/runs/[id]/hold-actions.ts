"use server";

/** Legal hold on one run: the run and its steps, gates and evidence are kept past their delete dates (A-58). */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ClientError, setLegalHold } from "@/lib/clients-server";
import { withRequestUser } from "@/lib/session";

const zInput = z.object({ runId: z.uuid(), hold: z.boolean() });

export async function setRunHold(runId: string, hold: boolean): Promise<{ error?: string }> {
  const p = zInput.safeParse({ runId, hold });
  if (!p.success) return { error: "Invalid request." };
  try {
    await withRequestUser((tx, user) => setLegalHold(tx, user.id, "run", p.data.runId, p.data.hold));
  } catch (e) {
    if (e instanceof ClientError) return { error: e.message };
    throw e;
  }
  revalidatePath(`/runs/${p.data.runId}`);
  return {};
}
