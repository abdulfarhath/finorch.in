"use client";

/**
 * Feature #8 (D-dl-ui-1): Download and Delete of one kept file. Download is a plain link to GET /api/stored-files/:id
 * (an attachment). Delete asks "Delete this file?" once, then DELETE (soft); the list refreshes. Never file bytes here.
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { STORED_FILES_TERMS as T } from "@orchesh/shared";

export async function deleteStoredFile(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/stored-files/${id}`, { method: "DELETE", credentials: "same-origin", redirect: "error" });
    return res.status === 204;
  } catch {
    return false;
  }
}

export function StoredFileActions({ id, name, onDeleted }: { id: string; name: string; onDeleted?: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [said, setSaid] = useState("");
  const del = () => {
    if (pending || !window.confirm(T.confirm)) return;
    setSaid("");
    start(async () => {
      if (!(await deleteStoredFile(id))) return setSaid(T.failed);
      onDeleted?.();
      router.refresh();
    });
  };
  return (
    <span className="stored-act">
      <a className="btn btn--secondary btn--sm" href={`/api/stored-files/${id}`} download aria-label={T.downloadAria(name)}>{T.download}</a>
      <button type="button" className="btn btn--ghost btn--sm" disabled={pending} onClick={del} aria-label={T.deleteAria(name)}>{T.del}</button>
      <span className="sr-only" role="status">{said}</span>
      {said ? <span className="stored-err" aria-hidden="true">{said}</span> : null}
    </span>
  );
}

/** PATCH the client label of one kept file (empty = no client). true = saved. */
export async function saveStoredFileClient(id: string, clientRef: string): Promise<boolean> {
  try {
    const v = clientRef.trim();
    const res = await fetch(`/api/stored-files/${id}`, {
      method: "PATCH", credentials: "same-origin", redirect: "error",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ clientRef: v ? v.slice(0, 80) : null }),
    });
    return res.status === 204;
  } catch {
    return false;
  }
}

/** The client label of one kept file, editable in place (D-dl-2: the owner's own label, 1..80 characters). */
export function StoredFileClient({ id, name, clientRef }: { id: string; name: string; clientRef: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [value, setValue] = useState(clientRef ?? "");
  const [said, setSaid] = useState("");
  const dirty = value.trim() !== (clientRef ?? "");
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (pending || !dirty) return;
    setSaid("");
    start(async () => {
      if (!(await saveStoredFileClient(id, value))) return setSaid(T.clientFailed);
      router.refresh();
    });
  };
  return (
    <form className="files-client-edit" onSubmit={save}>
      <input className="input input--sm" value={value} maxLength={80} placeholder={T.noClient} aria-label={T.clientAria(name)}
        onChange={(e) => setValue(e.target.value)} />
      {dirty ? <button type="submit" className="btn btn--secondary btn--sm" disabled={pending}>{T.clientSave}</button> : null}
      <span className="sr-only" role="status">{said}</span>
      {said ? <span className="stored-err" aria-hidden="true">{said}</span> : null}
    </form>
  );
}
