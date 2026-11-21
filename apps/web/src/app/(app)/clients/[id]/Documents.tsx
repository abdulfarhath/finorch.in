"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/field";
import { DOC_KEYS, DOC_MAX_BYTES, DOC_MIME } from "@/lib/clients";
import { deleteDocument } from "../actions";

/** POST a multipart form to a client route; returns an error message or "". */
export async function postForm(url: string, body: FormData): Promise<string> {
  const res = await fetch(url, { method: "POST", body }).catch(() => null);
  if (!res) return "The server could not be reached. Try again.";
  if (res.ok && res.headers.get("content-type")?.includes("json")) return "";
  const data: unknown = await res.json().catch(() => null);
  const msg = data && typeof data === "object" && "error" in data ? String(data.error) : "";
  return msg || (res.redirected ? "Your session ended. Sign in again." : "Upload failed. Try again.");
}

/** Browser-side check for quick feedback; the server checks size and file content again. */
export function checkFile(file: File | null, required: boolean): string {
  if (!file || file.size === 0) return required ? "Choose a file." : "";
  if (file.size > DOC_MAX_BYTES) return "The file is larger than 10 MB.";
  if (!(DOC_MIME as readonly string[]).includes(file.type)) return "Only PDF, JPEG or PNG files are allowed.";
  return "";
}

export const FILE_ACCEPT = ".pdf,.jpg,.jpeg,.png," + DOC_MIME.join(",");

export function DocumentUpload({ clientId }: { clientId: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const bad = checkFile(fd.get("file") as File | null, true);
    setDone("");
    if (bad) return setError(bad);
    setError("");
    setPending(true);
    const msg = await postForm(`/api/clients/${clientId}/documents`, fd);
    setPending(false);
    if (msg) return setError(msg);
    form.reset();
    setDone("Document uploaded.");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3 border-t pt-3">
      <h3 className="text-sm font-medium">Upload a document</h3>
      <FormMessage error={error} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="doc-key" className="text-sm font-medium">Document</label>
          <select id="doc-key" name="key" className="h-9 rounded-lg border border-border-strong bg-bg px-2 text-sm">
            {Object.entries(DOC_KEYS).map(([k, label]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="doc-file" className="text-sm font-medium">File</label>
          <input
            id="doc-file"
            name="file"
            type="file"
            accept={FILE_ACCEPT}
            aria-describedby="doc-file-hint"
            className="text-sm file:mr-3 file:h-9 file:rounded-lg file:border file:border-border-strong file:bg-surface file:px-3 file:text-text"
          />
        </div>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Uploading…" : "Upload"}
        </Button>
      </div>
      <p id="doc-file-hint" className="text-xs text-text-dim">PDF, JPEG or PNG, up to 10 MB. Stored encrypted.</p>
      <p aria-live="polite" className="text-sm text-green">{done}</p>
    </form>
  );
}

export function DeleteDocumentButton({ clientId, documentId, label }: { clientId: string; documentId: string; label: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  return (
    <span className="inline-flex items-center gap-2">
      {error && <span role="alert" className="text-xs text-red">Error: {error}</span>}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={pending}
        onClick={() => {
          if (!window.confirm(`Delete ${label}? This cannot be undone.`)) return;
          start(async () => {
            const r = await deleteDocument({ clientId, documentId });
            setError(r.error ?? "");
          });
        }}
      >
        <Trash2 aria-hidden />
        {pending ? "Deleting…" : "Delete"}
        <span className="sr-only"> {label}</span>
      </Button>
    </span>
  );
}
