"use client";

/**
 * Upload progress chips (SPEC-2 §3.4 f, from VCFO Suite `DropProgress.tsx`): one chip per file the chat sends, with a
 * thin bar while it goes and its end state after. State comes from `uploadsReducer` (lib/upload-progress.ts).
 * Colours are tokens only (`.upload-chip` in hallmark.css).
 */
import { useCallback, useReducer } from "react";
import { chipText, percentOf, UPLOAD_WORDS, uploadsReducer, type Upload, type UploadEvent } from "@/lib/upload-progress";

/** The reducer as a hook; `track` runs one upload through add, progress and its end. */
export function useUploads() {
  const [uploads, dispatch] = useReducer(uploadsReducer, [] as Upload[]);
  const track = useCallback(
    async (f: File, send: (onProgress: (loaded: number) => void) => Promise<string | null>): Promise<string | null> => {
      const id = `${f.name}:${f.size}:${f.lastModified}:${Math.random().toString(36).slice(2, 8)}`;
      dispatch({ type: "add", id, name: f.name, total: f.size });
      const err = await send((loaded) => dispatch({ type: "progress", id, loaded }));
      dispatch(err ? { type: "failed", id, error: err } : { type: "done", id });
      return err;
    },
    [],
  );
  const clear = useCallback(() => dispatch({ type: "clear" } satisfies UploadEvent), []);
  return { uploads, track, clear };
}

export function UploadChips({ uploads }: { uploads: Upload[] }) {
  if (uploads.length === 0) return null;
  return (
    <ul className="upload-chips" aria-label={UPLOAD_WORDS.list}>
      {uploads.map((u) => {
        const words = chipText(u);
        return (
          <li key={u.id} className="upload-chip" data-status={u.status} title={words}>
            <span className="upload-chip__name">{words}</span>
            {u.status === "sending" && (
              <span role="progressbar" aria-label={u.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentOf(u)} className="upload-chip__bar">
                <span style={{ width: `${percentOf(u)}%` }} />
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
