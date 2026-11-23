"use client";

/**
 * Commander chat (FX4.4, Commander.html / Train.html): the thread of template cards, the guide form for
 * "upload a guide", and the order box. Every card is drawn by <TemplateCard>; every button goes through
 * `onAction`: navigation here, everything else to the server action `runAction`. A started run is handed to the
 * extension with the v3 `start` message (lib/tell-extension.ts).
 */
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DECK_TERMS as T, TERMS } from "@orchesh/shared";
import { Avatar } from "@/components/Avatar";
import { OrderBox, type OrderOfficer } from "@/components/deck/OrderBox";
import { checkSites } from "@/components/deck/site-check-client";
import { TemplateCard } from "@/components/templates/TemplateCard";
import type { OnTemplateAction, TemplateAction } from "@/components/templates/actions";
import type { ThreadMessage } from "@/lib/orchestrator-chat";
import { startInExtension } from "@/lib/tell-extension";
import { uploadToSession } from "@/components/deck/upload-client";
import { runAction, uploadGuide, uploadSession, type ChatResult } from "./actions";

type Guide = { taskText: string; agentId?: string };

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Pages a button opens without a server round trip. */
function hrefOf(a: TemplateAction): string | null {
  switch (a.type) {
    case "open_run": return `/runs/${a.runId}`;
    case "edit_steps": return `/runs/${a.runId}`;
    case "open_review": return `/runs/${a.runId}/review`;
    case "open_officer": return `/agents/${a.agentId}`;
    case "open_settings": return a.page === "keys" ? "/settings" : `/settings/${a.page}`;
    case "check_site": return `/settings/rules?domain=${encodeURIComponent(a.domain)}`;
    case "teach": return a.agentId ? `/teach?agent=${a.agentId}` : "/teach";
    case "file_open":
    case "file_download": return `/files?file=${encodeURIComponent(a.fileId)}`;
    case "open_draft":
    case "draft_discard": return `/skills/save/${encodeURIComponent(a.draftSkillId)}`;
    default: return null;
  }
}

export function Chat({
  thread, officers, sessionId, extensionId, uploadRoute, userInitials,
}: {
  thread: ThreadMessage[];
  officers: OrderOfficer[];
  sessionId?: string;
  extensionId: string | null;
  uploadRoute: string | null;
  userInitials: string;
}) {
  const router = useRouter();
  const [status, setStatus] = useState("");
  const [pending, start] = useTransition();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [guide, setGuide] = useState<Guide | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const where = sessionId ? { sessionId } : undefined;

  // Braces: scrollIntoView returns a Promise in new Chrome, and an effect may only return a clean-up function.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [thread.length]);

  /** Common handling of a server answer: extension start, site check, navigation, words for the live region. */
  async function after(r: ChatResult) {
    if (r.error) setStatus(r.error);
    else if (r.start) setStatus(await startInExtension(extensionId, r.start));
    else setStatus(r.status ?? T.done);
    if (r.redirect) {
      if (r.redirect.startsWith("/api/")) window.open(r.redirect, "_blank", "noopener");
      else router.push(r.redirect);
    }
    router.refresh();
    if (r.checking?.length) {
      const ok = await checkSites(r.checking);
      if (!ok) setStatus("The site check did not run. Try again, or use Settings → Site rules.");
      router.refresh();
    }
  }

  const onAction = (id: string): OnTemplateAction => (a, extra) => {
    if (a.type === "dismiss") {
      setHidden((h) => new Set(h).add(id));
      return;
    }
    if (a.type === "open_evidence") {
      window.open(`/api/evidence/${a.evidenceId}`, "_blank", "noopener");
      return;
    }
    if (a.type === "teach_upload_guide") {
      setGuide({ taskText: a.taskText, agentId: a.agentId });
      return;
    }
    const href = hrefOf(a);
    if (href) {
      router.push(href);
      return;
    }
    if (pending) return;
    setStatus("");
    start(async () => {
      // missing_data files: upload each into the run's session under its key first, then save the card.
      const files = a.type === "missing_data_submit" ? Object.entries(extra?.files ?? {}) : [];
      if (files.length && a.type === "missing_data_submit" && uploadRoute) {
        const s = await uploadSession({ ...(sessionId ? { sessionId } : {}), ...(a.runId ? { runId: a.runId } : {}) });
        if (!s.sessionId) return setStatus(s.error ?? "The file was not attached.");
        for (const [key, f] of files) {
          const err = await uploadToSession(uploadRoute, s.sessionId, key, f);
          if (err) return setStatus(`${f.name}: ${err}`);
        }
      }
      await after(await runAction(a, where));
    });
  };

  const visible = thread.filter((m) => !hidden.has(m.id));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-lg)" }}>
      <h1 className="tpl-sr-only">{T.chatTitle}</h1>
      <div role="log" aria-label={T.chatLog} aria-live="polite" aria-relevant="additions" style={{ display: "flex", flexDirection: "column", gap: "var(--space-lg)" }}>
        {visible.map((m) =>
          m.role === "user" ? (
            <div key={m.id} className="msg you">
              <span className="initials" aria-hidden="true">{userInitials}</span>
              <div className="body">
                <span className="readout">
                  {T.you}, <time dateTime={m.at} suppressHydrationWarning>{time(m.at)}</time>
                </span>
                <p className="bubble tpl-pre">{(m.card.data as { markdown?: string }).markdown ?? ""}</p>
              </div>
            </div>
          ) : (
            <div key={m.id} className="msg">
              <Avatar role="commander" size={48} decorative />
              <div className="body">
                <span className="readout">
                  {TERMS.orchestrator}, <time dateTime={m.at} suppressHydrationWarning>{time(m.at)}</time>
                  {", "}
                  {m.by === "code" ? T.code : T.tok(m.tok)}
                </span>
                <TemplateCard card={m.card} onAction={onAction(m.id)} />
              </div>
            </div>
          ),
        )}
      </div>

      {guide && (
        <GuideForm
          guide={guide}
          sessionId={sessionId}
          onCancel={() => setGuide(null)}
          onDone={async (r) => {
            if (!r.error) setGuide(null);
            await after(r);
          }}
        />
      )}

      <OrderBox
        officers={officers}
        sessionId={sessionId}
        placeholder={T.replyPlaceholder}
        uploadRoute={uploadRoute}
        onDone={(r) => void after(r)}
      />
      <p role="status" aria-live="polite" className="small muted">
        {pending ? T.working : status}
      </p>
      <div ref={endRef} />
    </div>
  );
}

/** "upload a guide": paste text or choose a .txt / .md / text .pdf file; then training starts with it as hints. */
function GuideForm({
  guide, sessionId, onCancel, onDone,
}: {
  guide: Guide;
  sessionId?: string;
  onCancel: () => void;
  onDone: (r: ChatResult) => Promise<void>;
}) {
  const [pending, start] = useTransition();
  const textId = useId();
  const fileId = useId();
  const noteId = useId();
  const titleId = useId();
  const first = useRef<HTMLTextAreaElement>(null);
  useEffect(() => first.current?.focus(), []);

  return (
    <form
      className="well card"
      aria-labelledby={titleId}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        fd.set("taskText", guide.taskText);
        if (guide.agentId) fd.set("agentId", guide.agentId);
        if (sessionId) fd.set("sessionId", sessionId);
        start(async () => onDone(await uploadGuide(fd)));
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
    >
      <h2 id={titleId} className="row-title tpl-title">{T.guideTitle}: {guide.taskText}</h2>
      <div className="field">
        <label htmlFor={textId}>{T.guideText}</label>
        <textarea id={textId} ref={first} name="text" rows={6} maxLength={20000} className="input" aria-describedby={noteId} />
      </div>
      <div className="field">
        <label htmlFor={fileId}>{T.guideFile}</label>
        <input id={fileId} name="file" type="file" accept=".txt,.md,.markdown,.pdf,text/plain,text/markdown,application/pdf" />
      </div>
      <p id={noteId} className="note">{T.guideNote}</p>
      <div className="btns">
        <button type="submit" className="btn btn--primary" disabled={pending} aria-busy={pending}>{T.guideSend}</button>
        <button type="button" className="btn btn--secondary btn--sm" onClick={onCancel}>{T.guideCancel}</button>
      </div>
    </form>
  );
}
