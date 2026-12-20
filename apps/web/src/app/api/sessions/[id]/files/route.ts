/**
 * POST /api/sessions/:id/files — attach one file to a work session (FX4.5 c). Multipart: `name` (`file.x`, the name
 * the AI sees) and `file`. A route handler, not a server action, for the 10 MB body. Signed-in user only (RLS).
 *
 * The bytes go to the BlobStore (local folder in dev, S3 with SSE-KMS in prod) under `u/<user>/s/<session>/<id>`.
 * A text PDF is read on the server for known values (regex + validators, no AI); they are saved encrypted with
 * source `upload`. The file content never goes to the AI. Same name again replaces the file. A CSV (C3a TallyPrime
 * export, D-157) is stored only: never read for values.
 *
 * CORE2-1b (D-core2-1b3): the values belong to the ORDER the file is given for: optional `runId` (a missing_data card
 * of that run; it must be a run of this session) or `chatId` (attached in a chat with no run open: the chat's next
 * run). Only a file given outside any order fills the profile, and only with profile facts.
 */
import { revalidate } from "@/lib/revalidate";
import { SessionError, putSessionFile, sessionFileKey, uuidv7 } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { createHash } from "node:crypto";
import { auditAs } from "@/lib/audit";
import { extractPdfText } from "@/lib/pdf-text";
import { SessionActionError, saveExtractedValues } from "@/lib/sessions";
import { FILE_MAX_BYTES, UploadError, XLSX_MIME, cleanFileName, formOpt, readUpload, zUploadForm, type UploadResult } from "@/lib/session-upload";
import { findValues } from "@/lib/value-extract";
import { sessionUser, withRequestUser } from "@/lib/session";
import { fetchBus } from "@/lib/fetch-flow/bus";
import { FLOW_ID_RE, uploadFlow } from "@/lib/fetch-flow/upload";

const noStore = { "cache-control": "no-store" };
const fail = (error: string, status = 400) => Response.json({ ok: false, error }, { status, headers: noStore });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > FILE_MAX_BYTES + 64 * 1024) return fail("The file is larger than 10 MB.", 413);
  const form = await req.formData().catch(() => null);
  const p = zUploadForm.safeParse({
    sessionId: (await params).id, name: form?.get("name"), file: form?.get("file"), runId: formOpt(form?.get("runId")), chatId: formOpt(form?.get("chatId")),
  });
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Invalid upload.");
  const { sessionId, name, file, runId, chatId } = p.data;
  // D-fetchflow1: the page's flow id (and the failed upload it tries again) puts this upload on the panel's "Your files" line.
  const flowId = formOpt(form?.get("flowId"));
  const retryOf = formOpt(form?.get("retryOf"));
  const me = flowId && FLOW_ID_RE.test(flowId) ? await sessionUser() : null;
  const flow = me && flowId ? uploadFlow((e) => fetchBus().emit(me.id, e), {
    id: flowId, chatId: chatId ?? null, fileName: cleanFileName(file.name), ...(retryOf && FLOW_ID_RE.test(retryOf) ? { retryOf } : {}),
  }) : null;
  flow?.start();

  let body: Buffer, mime: Awaited<ReturnType<typeof readUpload>>["mime"];
  try {
    ({ body, mime } = await readUpload(file));
  } catch (e) {
    flow?.error(e instanceof UploadError ? "file" : "failed");
    if (e instanceof UploadError) return fail(e.message);
    throw e;
  }
  // Text layer only, on this server; image files are not read (no OCR in v1, DATA_MODEL §4).
  const text = mime === "application/pdf" ? extractPdfText(body) : null;
  const found = text ? findValues(text) : [];
  const store = blobStoreFromEnv();
  const labels = found.map((f, i) => ({ key: `${f.base}#${i}`, label: f.label }));
  flow?.fields(labels, "reading");

  try {
    const out = await withRequestUser(async (tx, user) => {
      const s3Key = sessionFileKey(user.id, sessionId, uuidv7());
      // Blob before the row: a failed commit leaves an orphan blob, which the retention job sweeps (A-58).
      await store.put(s3Key, body, mime);
      try {
        const { replacedKey } = await putSessionFile(tx, {
          userId: user.id, sessionId, name, fileName: cleanFileName(file.name), s3Key,
          sha256: createHash("sha256").update(body).digest("hex"), size: body.length, mime,
        });
        await auditAs(tx, { userId: user.id, actor: "user" }, "session.file.add", sessionId, name);
        const values = await saveExtractedValues(tx, user, { sessionId, ...(runId ? { runId } : chatId ? { chatId } : {}), file: name, found });
        return { replacedKey, values };
      } catch (e) {
        await store.delete(s3Key).catch(() => {});
        throw e;
      }
    });
    // After the commit, so the old blob is never gone while its row still exists.
    if (out.replacedKey) await store.delete(out.replacedKey).catch(() => {});
    revalidate("/");
    flow?.fields(labels, "done");
    flow?.done();
    const extract = mime === "text/csv" || mime === XLSX_MIME ? "none" : mime !== "application/pdf" ? "image" : !text ? "no_text" : out.values.length ? "found" : "none";
    return Response.json({ ok: true, name, extract, values: out.values } satisfies UploadResult, { headers: noStore });
  } catch (e) {
    flow?.error("failed");
    if (e instanceof SessionError) return fail(e.code === "not_found" ? "Session not found." : e.message, e.code === "not_found" ? 404 : 400);
    if (e instanceof SessionActionError) return fail(e.message);
    throw e;
  }
}
