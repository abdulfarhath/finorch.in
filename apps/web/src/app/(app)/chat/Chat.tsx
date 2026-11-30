"use client";

/**
 * Commander chat (FX4.4, Commander.html / Train.html): the thread of template cards, the guide form for
 * "upload a guide", and the order box. Every card is drawn by <TemplateCard>; every button goes through
 * `onAction`: navigation here, everything else to the server action `runAction`. A started run is handed to the
 * extension with the v3 `start` message (lib/tell-extension.ts).
 */
import { useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DECK_TERMS as T, TERMS, liveLines, type DispatchInput, type LiveLine } from "@orchesh/shared";
import { Avatar, SubagentCircle } from "@/components/Avatar";
import { DispatchDiagram } from "@/components/DispatchDiagram";
import { OrderBox, type OrderBoxHandle, type OrderOfficer } from "@/components/deck/OrderBox";
import type { Suggestion } from "@/lib/home-suggestions";
import type { SavedSubagentRow } from "@/lib/saved-subagents";
import { settingsHref } from "../settings/sections";
import { RunSoldierButton } from "../skills/[subagentId]/RunSoldierButton";
import { checkSites } from "@/components/deck/site-check-client";
import { TemplateCard } from "@/components/templates/TemplateCard";
import type { OnTemplateAction, TemplateAction } from "@/components/templates/actions";
import type { ThreadMessage } from "@/lib/orchestrator-chat";
import { pollWhileUsed } from "@/lib/poll";
import { streamRun } from "@/lib/run-stream";
import { startInExtension, whyNotStarted } from "@/lib/tell-extension";
import { uploadToSession } from "@/components/deck/upload-client";
import { UploadChips, useUploads } from "@/components/deck/UploadChips";
import { endUnstartedRun, runAction, uploadGuide, uploadSession, type ChatResult } from "./actions";

/** A run of this chat that waits for values (lib/chat-answer.ts): the order box answers it. */
export type ChatWaiting = { runId: string; runNo: string; count: number; label: string } | null;

/** Cards that need the user now: scrolled into view and focused when they arrive. */
const ATTENTION = new Set(["missing_data", "your_turn"]);
const END = new Set(["done", "failed", "stopped"]);
/** Run statuses whose live line shows the waiting (amber) dot; the words of the line say the rest. */
const WAITING = new Set(["waiting_human", "paused", "ready_to_submit", "queued"]);

type Guide = { taskText: string; agentId?: string };

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Pages a button opens without a server round trip. */
function hrefOf(a: TemplateAction): string | null {
  switch (a.type) {
    case "open_run": return `/runs/${a.runId}`;
    case "edit_steps": return `/runs/${a.runId}`;
    case "open_review": return `/runs/${a.runId}`;
    case "open_settings": return settingsHref(a.page === "keys" ? "api-key" : "sites");
    case "check_site": return settingsHref("sites", a.domain);
    case "teach": return a.agentId ? `/teach?agent=${a.agentId}` : "/teach";
    case "file_open":
    case "file_download": return `/files?file=${encodeURIComponent(a.fileId)}`;
    case "open_draft":
    case "draft_discard": return `/skills/save/${encodeURIComponent(a.draftSkillId)}`;
    default: return null;
  }
}

export function Chat({
  thread, officers, sessionId, extensionId, uploadRoute, userInitials, waiting, suggestions = [], saved = [],
}: {
  thread: ThreadMessage[];
  officers: OrderOfficer[];
  sessionId?: string;
  extensionId: string | null;
  uploadRoute: string | null;
  userInitials: string;
  waiting: ChatWaiting;
  /** Home empty state cards (loop 8.4); shown only while the thread is empty. */
  suggestions?: Suggestion[];
  /** Saved subagents under the order box (loop 9.2). */
  saved?: SavedSubagentRow[];
}) {
  const orderRef = useRef<OrderBoxHandle>(null);
  const router = useRouter();
  const [status, setStatus] = useState("");
  const [lines, setLines] = useState<readonly LiveLine[]>([]);
  const [pending, start] = useTransition();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [guide, setGuide] = useState<Guide | null>(null);
  const [dispatch, setDispatch] = useState<{ input: DispatchInput; key: number } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const { uploads, track, clear } = useUploads();
  const where = sessionId ? { sessionId } : undefined;

  // While a run of this chat is live, the thread is read again every 5 s, so a new missing_data / your_turn card shows.
  const live = !!waiting || thread.some((m) => {
    const st = m.card.t === "run_progress" ? (m.card.data as { facts?: { status?: string } }).facts?.status : undefined;
    return !!st && !END.has(st);
  });
  useEffect(() => {
    if (!live) return;
    return pollWhileUsed(() => { if (!document.hidden) router.refresh(); }, 5000);
  }, [live, router]);

  // Brief 2.6 / loop 9.7: one live line per run in progress, updated in place from the NDJSON stream (lib/run-stream.ts).
  const liveRunIds = [...new Set([
    ...(waiting?.runId ? [waiting.runId] : []),
    ...thread.flatMap((m) => {
      if (m.card.t !== "run_progress") return [];
      const d = m.card.data as { runId?: string; facts?: { status?: string } };
      return d.runId && d.facts?.status && !END.has(d.facts.status) ? [d.runId] : [];
    }),
  ])].sort().join(",");
  useEffect(() => {
    if (!liveRunIds) return;
    const ac = new AbortController();
    for (const id of liveRunIds.split(",")) {
      void streamRun(id, (e) => setLines((l) => liveLines(l, e.type === "error" ? { type: "end", runId: id } : e)), ac.signal);
    }
    return () => ac.abort();
  }, [liveRunIds]);
  // A run no longer live in the thread loses its line (the stream may have been cut before its `end`).
  useEffect(() => {
    const keep = new Set(liveRunIds.split(","));
    setLines((l) => (l.every((x) => keep.has(x.runId)) ? l : l.filter((x) => keep.has(x.runId))));
  }, [liveRunIds]);

  /** Last attention card already brought into view (undefined = first render). */
  const seen = useRef<string | null | undefined>(undefined);
  const logRef = useRef<HTMLDivElement>(null);
  /** Count and id of the last message already scrolled to (undefined = first render). */
  const lastTail = useRef<string | undefined>(undefined);

  // The chat never moves the reader (owner rule, 2026-11-24): no jump on the 5 s poll, on a new message or on a new
  // card. Only two moves: the first open of the chat starts at the end, and the user's own new order goes to the end.
  // A new missing_data / your_turn card is announced in the live region instead; the user scrolls to it.
  useEffect(() => {
    const tail = thread[thread.length - 1];
    const tailKey = tail ? `${thread.length}:${tail.id}` : "";
    const firstTail = lastTail.current === undefined;
    if (lastTail.current !== tailKey) {
      lastTail.current = tailKey;
      if (firstTail || tail?.role === "user") endRef.current?.scrollIntoView({ block: "end" });
    }
    const last = [...thread].reverse().find((m) => m.role === "assistant" && ATTENTION.has(m.card.t));
    const id = last?.id ?? null;
    const first = seen.current === undefined;
    if (seen.current === id) return;
    seen.current = id;
    if (!last || (first && !(waiting && last.card.t === "missing_data"))) return;
    setStatus(last.card.t === "missing_data" ? T.answerNeeded : T.yourTurnNow);
  }, [thread, waiting]);

  /** Common handling of a server answer: extension start, site check, navigation, words for the live region. */
  async function after(r: ChatResult) {
    if (r.error) setStatus(r.error);
    else if (r.start) {
      // loop 7.3: the pick of this order (or of the order the run comes from) goes to the side panel too.
      const s = await startInExtension(extensionId, r.start, r.dispatch ?? dispatch?.input);
      setStatus(s.said);
      // The extension did not take the run: it can never connect, so it ends now (no run left "live" forever).
      if (!s.ok) await endUnstartedRun({ runId: r.start.run_id, why: whyNotStarted(s.said) });
    }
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
        const sid = s.sessionId;
        clear();
        for (const [key, f] of files) {
          const err = await track(f, (onProgress) => uploadToSession(uploadRoute, sid, key, f, onProgress));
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
      {visible.length === 0 && <EmptyState suggestions={suggestions} onPick={(text, agentId) => orderRef.current?.fill(text, agentId)} />}
      <div ref={logRef} role="log" aria-label={T.chatLog} aria-live="polite" aria-relevant="additions" style={{ display: "flex", flexDirection: "column", gap: "var(--space-lg)" }}>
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
            <div key={m.id} className="msg" data-msg={m.id}>
              <Avatar role="orchestrator" size={48} decorative />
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

      <UploadChips uploads={uploads} />
      <OrderBox
        ref={orderRef}
        officers={officers}
        sessionId={sessionId}
        placeholder={waiting ? (waiting.count === 1 ? T.answerPlaceholder(waiting.label) : T.answerCardPlaceholder(waiting.runNo)) : T.replyPlaceholder}
        uploadRoute={uploadRoute}
        onDone={(r) => {
          // loop 7.2: each order shows the router's pick (or none) above the live line; a new key replays the animation.
          setDispatch(r.dispatch ? { input: r.dispatch, key: (dispatch?.key ?? 0) + 1 } : null);
          void after(r);
        }}
      />
      {dispatch && <DispatchDiagram key={dispatch.key} {...dispatch.input} />}
      {lines.length > 0 && (
        <ul className="live-lines" aria-live="polite" aria-label={T.liveLines}>
          {lines.map((l) => (
            <li key={l.runId} className="live-line">
              <span className={`agent-dot ${WAITING.has(l.status) ? "is-waiting" : "is-working"}`} aria-hidden="true" />
              {l.line}
            </li>
          ))}
        </ul>
      )}
      <p role="status" aria-live="polite" className="small muted">
        {pending ? T.working : status}
      </p>
      <SavedList saved={saved} extensionId={extensionId} onStarted={() => router.refresh()} />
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

/** Up to 3 letters for a subagent circle: first letters of the words of its name. */
const acronymOf = (name: string) => name.trim().split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 3).toUpperCase() || "?";

/** Saved list (loop 9.2, SPEC-2 §2): circle in the agent's colour, name, agent name, [Run], "History". */
function SavedList({ saved, extensionId, onStarted }: { saved: SavedSubagentRow[]; extensionId: string | null; onStarted: () => void }) {
  if (!saved.length) return null;
  return (
    <section className="home-saved" aria-labelledby="home-saved-title">
      <h2 id="home-saved-title" className="home-saved-title">{T.savedTitle}</h2>
      <ul className="home-saved-list">
        {saved.map((s) => (
          <li key={s.subagentId} className="home-saved-row">
            <SubagentCircle palette={s.palette} acronym={acronymOf(s.name)} size={32} decorative />
            <span className="home-saved-text">
              <span className="home-saved-name">{s.name}</span>
              <span className="readout">{T.savedAgent(s.agentName)}</span>
            </span>
            <span className="home-saved-actions">
              <RunSoldierButton subagentId={s.subagentId} extensionId={extensionId} label={`${TERMS.run} ${s.name}`} onStarted={onStarted} />
              <Link className="btn btn--secondary btn--sm" href={`/skills/${s.subagentId}#soldier-runs`} aria-label={T.savedHistoryLabel(s.name)}>{T.savedHistory}</Link>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Home empty state (loop 8.4, SPEC-2 §3.4 d): the mascot and up to 4 cards; a card fills the order box. */
function EmptyState({ suggestions, onPick }: { suggestions: Suggestion[]; onPick: (text: string, agentId?: string) => void }) {
  return (
    <section className="home-empty" aria-labelledby="home-empty-title">
      <Avatar role="orchestrator" size={72} mood="idle" decorative />
      <h2 id="home-empty-title" className="home-empty-title">{T.emptyTitle}</h2>
      <p className="home-empty-lead">{T.lead}</p>
      {suggestions.length > 0 && (
        <ul className="home-empty-cards" aria-label={T.suggestionsLabel}>
          {suggestions.map((s) => (
            <li key={s.kind === "subagent" ? s.subagentId : s.text}>
              <button
                type="button"
                className="home-empty-card"
                onClick={() => (s.kind === "subagent" ? onPick(s.name, s.agentId) : onPick(s.text))}
              >
                {s.kind === "subagent" && <Avatar role="subagent" size={32} decorative />}
                <span className="home-empty-card-text">
                  <span className="home-empty-card-name">{s.kind === "subagent" ? s.name : s.text}</span>
                  <span className="readout">{s.kind === "subagent" ? T.suggestSaved(s.agentName) : T.suggestExample}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
