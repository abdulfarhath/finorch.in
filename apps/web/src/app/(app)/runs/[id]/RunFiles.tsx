"use client";

/**
 * Feature #8 (D-dl-ui-1): the files this run kept (downloads, e.g. GSTR-2B or a challan), under the run card.
 * Name, type, size, step, time; Download and Delete. Shows nothing when there are none. Polls the list route while
 * the run is live. Metadata only: the bytes come from the download link (R2).
 */
import { useEffect, useState } from "react";
import { STORED_FILES_TERMS as T } from "@orchesh/shared";
import { StoredFileActions } from "@/components/lists/StoredFileActions";
import { fmtSize, fmtWhen, iso } from "@/lib/list-format";
import type { StoredFileItem } from "@/lib/stored-file-view";

const POLL_MS = 5000;

export function RunFiles({ runId, initial, live }: { runId: string; initial: StoredFileItem[]; live: boolean }) {
  const [files, setFiles] = useState(initial);
  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/stored-files?run=${runId}`, { cache: "no-store", redirect: "error" });
        if (!res.ok) return;
        const j = (await res.json()) as { files?: StoredFileItem[] };
        if (!stop && j.files) setFiles(j.files);
      } catch { /* the next poll tries again */ }
    };
    if (!live) return;
    const t = setInterval(() => { if (!document.hidden) void load(); }, POLL_MS);
    return () => { stop = true; clearInterval(t); };
  }, [runId, live]);

  if (files.length === 0) return null;
  return (
    <section className="run-files" aria-label={T.title}>
      <h2 className="run-files__h">{T.title}</h2>
      <ul className="run-files__list">
        {files.map((f) => (
          <li key={f.id} className="run-files__row">
            <span className="run-files__main">
              <span className="run-files__name" title={f.name}>{f.name}</span>
              <span className="run-note">
                {[f.type, fmtSize(f.size), f.stepId ? T.step(f.stepId) : null].filter(Boolean).join(" · ")}
                {" · "}<time dateTime={iso(new Date(f.at))}>{fmtWhen(new Date(f.at))}</time>
              </span>
            </span>
            <StoredFileActions id={f.id} name={f.name} onDeleted={() => setFiles((cur) => cur.filter((x) => x.id !== f.id))} />
          </li>
        ))}
      </ul>
    </section>
  );
}
