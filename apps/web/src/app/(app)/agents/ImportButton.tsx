"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PAGES_TERMS as T } from "@orchesh/shared";
import { RECORDER_MAX_BYTES } from "@/lib/recorder-json-size";
import { importRecorder } from "./actions";

/**
 * M14.2, moved by D-166 from the Library row to one button on the Agents page: pick a Chrome Recorder file, send its
 * text to the import action, then open the chat with the result card ([Save] makes it a skill).
 */
export function ImportButton() {
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="agents-import">
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setError(null);
          if (f.size > RECORDER_MAX_BYTES) { setError(T.importTooBig); return; }
          start(async () => {
            const r = await importRecorder(await f.text());
            if (r.error) { setError(r.error); return; }
            router.push("/");
            router.refresh();
          });
        }}
      />
      <button
        type="button"
        className="btn btn--secondary btn--sm"
        aria-label={T.importLabel}
        title={T.importNote}
        disabled={pending}
        aria-busy={pending}
        onClick={() => file.current?.click()}
      >
        {T.importTitle}
      </button>
      {error && <span className="errline" role="alert">{error}</span>}
    </div>
  );
}
