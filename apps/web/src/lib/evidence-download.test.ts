/**
 * D-158 (P5b): a kept download becomes one evidence row of kind `download` (fake database and store, no network);
 * the AI gets one line with the name and type only; the evidence page shows the file name.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DOWNLOADS_PER_RUN, type DownloadHeaders, type RunMode, type RunStatus } from "@orchesh/shared";
import {
  addFileNote, downloadBlobKey, downloadNameOf, evidenceRowView, FILE_NOTES_KEEP, filesNote, headerName, saveDownload, trainingSlot, type DownloadDeps,
} from "./evidence-download";
import { KIND_LABEL, MISSING_REASON_TEXT, zMissingReason } from "./evidence";

const USER = "0190a000-0000-7000-8000-000000000001";
const RUN = "0190a000-0000-7000-8000-000000000051";
const PDF = Buffer.from("%PDF-1.7 the receipt with PAN ABCDE1234F");
const h: DownloadHeaders = { contentType: "application/pdf", type: "pdf", name: "Challan ABCDE1234F.pdf", stepId: "s04", length: PDF.length };

function fake(run: { status: RunStatus; endedAt?: Date | null; mode?: RunMode } | null, count = 0, failInsert = false, slot: string | null = null) {
  const log = { blobs: new Map<string, { body: Buffer; mime: string }>(), rows: [] as Parameters<DownloadDeps["insert"]>[0][], audits: [] as string[], ai: [] as string[], files: [] as Parameters<DownloadDeps["insertFile"]>[0][] };
  const deps: DownloadDeps = {
    run: async () => run && { status: run.status, endedAt: run.endedAt ?? null, mode: run.mode ?? "training" },
    countDownloads: async () => count,
    put: async (key, body, mime) => { log.blobs.set(key, { body: Buffer.from(body), mime }); },
    remove: async (key) => { log.blobs.delete(key); },
    insert: async (row) => { if (failInsert) throw new Error("db down"); log.rows.push(row); return "ev-1"; },
    audit: async (id) => { log.audits.push(id); },
    slotFor: async () => slot,
    insertFile: async (row) => { if (failInsert) throw new Error("db down"); log.files.push(row); },
    noteForAi: async (line) => { log.ai.push(line); },
  };
  return { deps, log };
}

test("a kept file: blob under the user's run, one download row (not masked), audit, and a value-blind AI line", async () => {
  const { deps, log } = fake({ status: "running" });
  const r = await saveDownload(deps, { userId: USER, runId: RUN, h, body: PDF });
  assert.deepEqual(r, { status: 201, id: "ev-1" });
  assert.equal(log.rows.length, 1);
  const row = log.rows[0]!;
  assert.equal(row.kind, "download");
  assert.equal(row.stepId, "s04");
  assert.equal(row.masked, false);
  assert.match(row.s3Key, new RegExp(`^u/${USER}/r/${RUN}/d/[0-9a-f-]{36}/[A-Za-z0-9_-]+\\.pdf$`));
  assert.equal(log.blobs.get(row.s3Key)?.mime, "application/pdf");
  assert.match(row.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(log.audits, ["ev-1"]);
  assert.deepEqual(log.ai, ["Challan #.pdf (PDF) saved as evidence for step 4."]);
  assert.ok(!log.ai.join("").includes("ABCDE1234F") && !log.ai.join("").includes("receipt with"), "no value, no content");
});

test("a replay run keeps the file but writes no AI line", async () => {
  const { deps, log } = fake({ status: "running", mode: "replay" });
  assert.equal((await saveDownload(deps, { userId: USER, runId: RUN, h, body: PDF })).status, 201);
  assert.deepEqual(log.ai, []);
});

test("refusals: bytes not of the type, no run, finished run, too many files; nothing stored", async () => {
  const html = Buffer.from("<html>sign in</html>");
  for (const [run, count, body, status] of [
    [{ status: "running" }, 0, html, 415],
    [null, 0, PDF, 404],
    [{ status: "stopped" }, 0, PDF, 410],
    [{ status: "done", endedAt: new Date(Date.now() - 10 * 60_000) }, 0, PDF, 410],
    [{ status: "running" }, DOWNLOADS_PER_RUN, PDF, 409],
  ] as const) {
    const { deps, log } = fake(run, count);
    assert.equal((await saveDownload(deps, { userId: USER, runId: RUN, h, body })).status, status);
    assert.equal(log.blobs.size + log.rows.length + log.ai.length, 0);
  }
  const late = fake({ status: "done", endedAt: new Date(Date.now() - 30_000) });
  assert.equal((await saveDownload(late.deps, { userId: USER, runId: RUN, h, body: PDF })).status, 201, "a receipt just after done is kept");
});

test("a failed insert removes the blob it wrote", async () => {
  const { deps, log } = fake({ status: "running" }, 0, true);
  await assert.rejects(saveDownload(deps, { userId: USER, runId: RUN, h, body: PDF }), /db down/);
  assert.equal(log.blobs.size, 0);
});

test("the blob key keeps the file name (any letters) inside the store's key alphabet", () => {
  for (const name of ["receipt.pdf", "रसीद 2026.pdf", `${"x".repeat(96)}.zip`]) {
    const key = downloadBlobKey(USER, RUN, name, name.endsWith(".zip") ? "zip" : "pdf");
    assert.match(key, /^[A-Za-z0-9][A-Za-z0-9._/-]{0,511}$/);
    assert.equal(downloadNameOf(key), name);
  }
  assert.equal(downloadNameOf(`u/${USER}/r/${RUN}/0190a000-0000-7000-8000-00000000abcd.png`), null, "screenshot keys hold no name");
  assert.equal(headerName("receipt%201.pdf"), "receipt 1.pdf");
  assert.equal(headerName("%E0%A4"), null);
});

test("evidence page row: a download shows its name and opens through the files route", () => {
  const key = downloadBlobKey(USER, RUN, "receipt.pdf", "pdf");
  assert.deepEqual(evidenceRowView({ id: "e1", kind: "download", s3Key: key }, KIND_LABEL), { label: "Download", name: "receipt.pdf", href: "/api/files/evidence/e1" });
  assert.deepEqual(evidenceRowView({ id: "e2", kind: "receipt", s3Key: "u/x/r/y/z.png" }, KIND_LABEL), { label: "Receipt", name: null, href: "/api/evidence/e2" });
  assert.ok(zMissingReason.safeParse("file_type").success);
  assert.match(MISSING_REASON_TEXT.file_size, /10 MB/);
});

test("AI file notes: newest last, at most FILE_NOTES_KEEP, no repeats", () => {
  let files: string[] | undefined;
  for (let i = 1; i <= FILE_NOTES_KEEP + 2; i++) files = addFileNote(files, `f${i}`);
  assert.equal(files!.length, FILE_NOTES_KEEP);
  assert.equal(files!.at(-1), `f${FILE_NOTES_KEEP + 2}`);
  assert.deepEqual(addFileNote(["a", "b"], "a"), ["b", "a"]);
  assert.equal(filesNote(undefined), undefined);
  assert.match(filesNote(["x.pdf (PDF) saved as evidence for step 2."])!, /content never shown to you\):\nx\.pdf/);
});

test("feature #8: the same transaction also stores a file row with the slot, size, type, sha256 and evidence id; the AI line names the slot", async () => {
  const { deps, log } = fake({ status: "running" }, 0, false, "file.challan");
  await saveDownload(deps, { userId: USER, runId: RUN, h, body: PDF });
  assert.equal(log.files.length, 1);
  const f = log.files[0]!;
  assert.deepEqual([f.stepId, f.slot, f.name, f.size, f.mime, f.type, f.evidenceId], ["s04", "file.challan", h.name, PDF.length, "application/pdf", "pdf", "ev-1"]);
  assert.equal(f.sha256, log.rows[0]!.sha256);
  assert.equal(f.s3Key, log.rows[0]!.s3Key);
  assert.deepEqual(log.ai, ["Challan #.pdf (PDF) saved as file.challan for step 4."]);
  assert.ok(!log.ai.join("").includes("%PDF"));
});

test("trainingSlot: from a saved step's label, else the act in flight; no step = no slot", () => {
  const step = { id: "s02", op: "CLICK", target: { role: "button", label: ["Download GSTR-2B"] } };
  // fix3 M-B: the act in flight is `a<n>`; the extension sends the id the step WILL get, stepIdOf(nextNo) = s03.
  const tr = { steps: [step], nextNo: 3, inFlight: { id: "a3", op: "CLICK", reason: "x" }, seen: { target: { role: "button", label: "Get challan" } } } as never;
  assert.equal(trainingSlot(tr, "s02"), "file.download_gstr_2b", "H1: a form name with fewer than 3 digits (GSTR-2B) stays; identifiers (3+ digits) never do");
  assert.equal(trainingSlot(tr, "s03"), "file.get_challan");
  assert.equal(trainingSlot(tr, "s09"), null);
  assert.equal(trainingSlot({ ...(tr as object), inFlight: undefined } as never, "s03"), null, "nothing in flight: an unsaved step has no slot");
  assert.equal(trainingSlot(tr, "a3"), null, "the in-flight act's own id is not a step id");
  assert.equal(trainingSlot(tr, null), null);
});
