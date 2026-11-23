"use server";
/**
 * Session mutations (FX4.5). Server actions are public endpoints: every input is zod-checked here, every change
 * runs under RLS (`withRequestUser`) and writes an audit row. No action returns a value, except `revealSessionValue`:
 * the one audited, per-value look the Session design shows ("show values"); it goes through `readValueForTyping`,
 * the one decrypt function, and nothing else decrypts.
 */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SessionError, eq, getWorkSession, readValueForTyping, runs } from "@orchesh/db";
import { zSessionFileName, zSessionValueName } from "@orchesh/shared";
import { blobStoreFromEnv } from "@orchesh/vault";
import { auditAs } from "@/lib/audit";
import {
  SessionActionError, createSession, deleteSession, removeSessionFile, renameSession, saveMissingData,
  type MissingDataResult,
} from "@/lib/sessions";
import { withRequestUser } from "@/lib/session";
import { EngineNotBuiltError, valuesProvided } from "@/lib/engine/api";
import { missingDataSaved } from "@/lib/engine/loop";

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const zTitle = z.string().trim().max(200);
const zId = z.uuid();

/** Known errors become a plain message; anything else is rethrown (Next shows the error page). */
async function guard<T extends object>(fn: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof SessionActionError) return { ok: false, error: e.message };
    if (e instanceof SessionError) return { ok: false, error: e.code === "not_found" ? "Session not found." : e.message };
    throw e;
  }
}

const deleteBlobs = async (keys: string[]) => {
  const store = blobStoreFromEnv();
  for (const k of keys) await store.delete(k).catch(() => {}); // a failure is swept by the retention job
};

/** /sessions/new form: creates the session and lands on its page. */
export async function createSessionAction(_prev: unknown, form: FormData): Promise<Result> {
  const t = zTitle.safeParse(form.get("title") ?? "");
  if (!t.success) return { ok: false, error: "The name is too long." };
  const s = await withRequestUser((tx, user) => createSession(tx, user, { title: t.data }));
  revalidatePath("/sessions");
  redirect(`/sessions/${s.id}`);
}

export async function renameSessionAction(input: unknown): Promise<Result> {
  const p = z.strictObject({ sessionId: zId, title: zTitle.min(1, "Give the session a name.") }).safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Check the name." };
  return guard(async () => {
    await withRequestUser((tx, user) => renameSession(tx, user, p.data));
    revalidatePath(`/sessions/${p.data.sessionId}`);
    revalidatePath("/sessions");
    return { ok: true };
  });
}

/** Deletes the session's values and files (and the session when no run points at it). Asked to confirm in the page. */
export async function deleteSessionAction(input: unknown): Promise<Result<{ kept: boolean }>> {
  const p = z.strictObject({ sessionId: zId }).safeParse(input);
  if (!p.success) return { ok: false, error: "Session not found." };
  const r = await guard(async () => {
    const out = await withRequestUser((tx, user) => deleteSession(tx, user, p.data.sessionId));
    await deleteBlobs(out.keys);
    return { ok: true, kept: out.kept } as const;
  });
  revalidatePath("/sessions");
  revalidatePath(`/sessions/${p.data.sessionId}`);
  if (r.ok && !r.kept) redirect("/sessions");
  return r;
}

export async function removeSessionFileAction(input: unknown): Promise<Result> {
  const p = z.strictObject({ sessionId: zId, fileId: zId }).safeParse(input);
  if (!p.success) return { ok: false, error: "File not found." };
  return guard(async () => {
    const { key } = await withRequestUser((tx, user) => removeSessionFile(tx, user, p.data));
    await deleteBlobs([key]);
    revalidatePath(`/sessions/${p.data.sessionId}`);
    return { ok: true };
  });
}

/**
 * The one reveal (Session.html "show values"): one value, to its owner, audited with the value name.
 * Not cached, not logged; the page shows it until the user hides it or leaves.
 */
export async function revealSessionValue(input: unknown): Promise<Result<{ value: string }>> {
  const p = z.strictObject({ sessionId: zId, name: zSessionValueName }).safeParse(input);
  if (!p.success) return { ok: false, error: "Value not found." };
  return guard<{ value: string }>(async () => withRequestUser(async (tx, user): Promise<Result<{ value: string }>> => {
    await getWorkSession(tx, p.data.sessionId);
    const v = await readValueForTyping(tx, p.data.sessionId, p.data.name);
    if (!v || !v.value) return { ok: false, error: "This value is empty." };
    await auditAs(tx, { userId: user.id, actor: "user" }, "session.value.reveal", p.data.sessionId, p.data.name);
    return { ok: true, value: v.value };
  }));
}

/**
 * Server side of the template action `missing_data_submit` (components/templates/actions.ts) plus the session it
 * belongs to. Give `sessionId`, or a `runId` and the session is the run's. Each value is checked again here.
 */
const zMissingDataSubmit = z.strictObject({
  type: z.literal("missing_data_submit"),
  sessionId: zId.optional(),
  runId: zId.optional(),
  values: z.array(z.strictObject({ key: zSessionValueName, value: z.string().max(500) })).max(10),
  fileKeys: z.array(zSessionFileName).max(10),
});

export async function missingDataSubmit(input: unknown): Promise<Result<MissingDataResult>> {
  const p = zMissingDataSubmit.safeParse(input);
  if (!p.success) return { ok: false, error: "Check the values." };
  const { sessionId, runId, values, fileKeys } = p.data;
  if (!sessionId && !runId) return { ok: false, error: "Session not found." };
  return guard(async () => {
    const out = await withRequestUser(async (tx, user) => {
      let sid = sessionId;
      if (!sid) {
        const [r] = await tx.select({ sessionId: runs.sessionId }).from(runs).where(eq(runs.id, runId!)).limit(1);
        if (!r) throw new SessionActionError("Run not found.");
        sid = r.sessionId;
      }
      return { sid, userId: user.id, ...(await saveMissingData(tx, user, { sessionId: sid, runId, values, fileKeys })) };
    });
    if (runId && out.filled.length) {
      await missingDataSaved(out.userId, runId); // replay run waiting on a MISSING_DATA hold resumes (no-op otherwise)
      try {
        await withRequestUser((tx, user) => valuesProvided(tx, user, { runId, names: out.filled }));
      } catch (e) {
        if (!(e instanceof EngineNotBuiltError)) throw e; // training resume comes with the engine stream
      }
    }
    revalidatePath(`/sessions/${out.sid}`);
    return { ok: true, filled: out.filled, errors: out.errors };
  });
}
