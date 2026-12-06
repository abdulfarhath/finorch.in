"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PAGES_TERMS as T } from "@orchesh/shared";
import { SubagentCircle } from "@/components/Avatar";
import { RECORDER_MAX_BYTES } from "@/lib/recorder-json-size";
import { importRecorder } from "./actions";

/** M14.2: the Library row that picks a Chrome Recorder file, sends its text to the import action, then opens the chat with the result card. */
export function ImportRow() {
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <li>
      <SubagentCircle size={32} decorative />
      <div className="row-text">
        <span className="row-title">{T.importTitle}</span>
        <span className="small muted one-line">{T.importNote}</span>
        {error && <span className="errline" role="alert">{error}</span>}
      </div>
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
        disabled={pending}
        aria-busy={pending}
        onClick={() => file.current?.click()}
      >
        {T.importPick}
      </button>
    </li>
  );
}
