"use client";

/**
 * Orchesh chat (FX4.4, loop 9.x, M4): the thread of message bubbles and the input bar. Every card is drawn by <TemplateCard>; every button goes through
 * `onAction`: navigation here, everything else to the server action `runAction`. A started run is handed to the
 * extension with the v3 `start` message (lib/tell-extension.ts).
 */
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DECK_TERMS as T, FETCH_FLOW_TERMS, SETTINGS_TERMS, TERMS, liveLines, type DispatchInput, type LiveLine } from "@orchesh/shared";
import { Avatar } from "@/components/Avatar";
import { LivePanel, type PanelSkill } from "@/components/chat/LivePanel";
import { Reactions } from "@/components/chat/Reactions";
import { takesReaction, type Vote } from "@/components/chat/reaction-bar";
import { PanelRight } from "lucide-react";
import { ChatHeaderIcons } from "@/components/shell/ChatHeaderIcons";
import { OrderBox, type OrderBoxHandle, type OrderAgent } from "@/components/deck/OrderBox";
import type { Suggestion } from "@/lib/home-suggestions";
import { settingsHref } from "../settings/sections";
import { checkSites } from "@/components/deck/site-check-client";
import { TemplateCard } from "@/components/templates/TemplateCard";
import { LatestOk, PrimaryOk } from "@/components/templates/ui";
import type { OnTemplateAction, TemplateAction } from "@/components/templates/actions";
import type { ThreadMessage } from "@/lib/orchestrator-chat";
import { pollWhileUsed } from "@/lib/poll";
import { streamRun } from "@/lib/run-stream";
import { startInExtension, whyNotStarted } from "@/lib/tell-extension";
import { getWhere, startServerRun } from "@/lib/browser/where";
import { startRun } from "@/lib/browser/start-run";
import { FETCH_BEGIN, retryUpload, uploadToSession } from "@/components/deck/upload-client";
import { useFetchFlow, useReducedMotion } from "@/components/chat/fetch-flow-client";
import { flowRunning } from "@/lib/fetch-flow/state";
import type { FetchSource } from "@orchesh/shared";
import { UploadChips, useUploads } from "@/components/deck/UploadChips";
import { endUnstartedRun, retryFetch, runAction, uploadSession, type ChatResult } from "./actions";
import { WAITING_LINE, groupBySide, latestTurnsOnly, newestActionable, quietCards, quietLine, shownLiveLine } from "./groups";

/** A run of this chat that waits for values (lib/chat-answer.ts): the order box answers it. */
type ChatWaiting = { runId: string; runName: string; count: number; label: string } | null;

/** Cards that need the user now: scrolled into view and focused when they arrive. */
const ATTENTION = new Set(["missing_data", "your_turn"]);
const END = new Set(["done", "failed", "stopped"]);

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Pages a button opens without a server round trip. */
function hrefOf(a: TemplateAction): string | null {
  switch (a.type) {
    case "open_run": return `/runs/${a.runId}`;
    case "edit_steps": return `/runs/${a.runId}`;
    case "open_review": return `/runs/${a.runId}`;
    case "open_settings": return settingsHref(a.page === "keys" ? "api-key" : "sites");
    case "check_site": return settingsHref("sites", a.domain);
    case "teach": return "/";
    case "open_chat": return `/?chat=${encodeURIComponent(a.chatId)}`;
    case "file_open":
    case "file_download": return `/files?file=${encodeURIComponent(a.fileId)}`;
    case "open_draft":
    case "draft_discard": return "/";
    default: return null;
  }
}

export function Chat({
  thread, runStatus = {}, agents, sessionId, extensionId, uploadRoute, waiting, suggestions = [], chatId, title, fill, skills = [], reactions = {},
}: {
  thread: ThreadMessage[];
  /** M9 H4: status of the runs named by your-turn and other-chat cards (page.tsx); a used card goes quiet. */
  runStatus?: Readonly<Record<string, string>>;
  agents: OrderAgent[];
  sessionId?: string;
  extensionId: string | null;
  uploadRoute: string | null;
  waiting: ChatWaiting;
  /** Home empty state cards (loop 8.4); shown only while the thread is empty. */
  suggestions?: Suggestion[];
  /** M6 E4: the chat shown (`/?chat=<id>`); none = the newest chat. Every order and button goes to this chat. */
  chatId?: string;
  /** M6 E5: the chat's agent name (saved subagent name, else its first order, else "New chat"). */
  title?: string;
  /** Library "use" (menu plan): order text to put in the order box once; the user edits and sends it. */
  fill?: string;
  /** Saved skills (approved), for the live panel's idle agent graph. */
  skills?: PanelSkill[];
  /** Panel feature 2: the caller's 👍 / 👎 per agent message id (page.tsx). */
  reactions?: Readonly<Record<string, Vote>>;
}) {
  const orderRef = useRef<OrderBoxHandle>(null);
  useEffect(() => { if (fill) orderRef.current?.fill(fill); }, [fill]);
  const router = useRouter();
  const [status, setStatusText] = useState("");
  // Only an error shows on screen: other status words repeated the chat's last message under the order box.
  const [statusErr, setStatusErr] = useState(false);
  const setStatus = (text: string, err = false) => { setStatusText(text); setStatusErr(err); };
  const [lines, setLines] = useState<readonly LiveLine[]>([]);
  const [pending, start] = useTransition();
  // M10 I7: an order being sent from the input bar (OrderBox); with `pending` it shows the "thinking" line.
  const [sending, setSending] = useState(false);
  // Panel feature 1: the order box holds text: the reply chips hide while the user types.
  const [typing, setTyping] = useState(false);
  // Owner 6 Dec: the order just sent, shown as your bubble until the thread holds it (the server answers 1-3 s later).
  const [outgoing, setOutgoing] = useState<{ text: string; at: string; before: number } | null>(null);
  // Same order text in the thread so far (a count, not a time: browser and server clocks differ).
  const sameText = (text: string) => thread.filter((m) => m.role === "user"
    && ((m.card.data as { markdown?: string }).markdown ?? "").trim() === text).length;
  useEffect(() => {
    if (outgoing && sameText(outgoing.text) > outgoing.before) setOutgoing(null);
  }, [thread, outgoing]);
  // Safety: once the send is over, the copy goes after 8 s even if the stored text differs (e.g. trimmed by the server).
  useEffect(() => {
    if (!outgoing || sending) return;
    const t = setTimeout(() => setOutgoing(null), 8000);
    return () => clearTimeout(t);
  }, [outgoing, sending]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  // Owner 6 Dec ("these buttons never work"): a card whose button worked shows the result under it, its buttons off.
  const [answered, setAnswered] = useState<ReadonlyMap<string, string>>(new Map());
  const [panelOpen, setPanelOpen] = useState(false);
  const [dispatch, setDispatch] = useState<{ input: DispatchInput; key: number } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const { uploads, track, clear } = useUploads();
  // D-fetchflow1: real data fetches (connector reads, uploads) go to the panel while the page waits for an answer.
  const flow = useFetchFlow(pending || sending || uploads.some((u) => u.status === "sending"));
  const reduceMotion = useReducedMotion();
  const fetching = flowRunning(flow.state, chatId ?? null);
  /** The panel's retry chip: an upload is sent again from this page, a connector read through the server (retryFetch). */
  async function retryFlow(fetchId: string, source: FetchSource): Promise<string | null> {
    if (source === "upload") {
      const again = retryUpload(fetchId);
      return again ? await again : FETCH_FLOW_TERMS.retryGone;
    }
    window.dispatchEvent(new Event(FETCH_BEGIN)); // the panel listens while the read runs again
    const r = await retryFetch({ fetchId });
    if (r.error) return r.error;
    router.refresh();
    return null;
  }
  const where = sessionId || chatId ? { ...(sessionId ? { sessionId } : {}), ...(chatId ? { chatId } : {}) } : undefined;
  // M6 E1: an empty chat (a new one) puts the cursor in the order box.
  const empty = thread.length === 0 && !outgoing;
  useEffect(() => {
    if (empty) orderRef.current?.focus();
  }, [empty, chatId]);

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
  // M2 U1: the pick leaves the "now" panel when the run ends (the last live run of this chat is gone).
  const wasLive = useRef(false);
  useEffect(() => {
    if (liveRunIds) wasLive.current = true;
    else if (wasLive.current) {
      wasLive.current = false;
      setDispatch(null);
    }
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
    // M8 F6: an error that is already a card in the chat is not shown again under it (screen readers still hear it).
    if (r.error) setStatus(r.error, !r.inChat);
    else if (r.start) {
      // loop 7.3: the pick of this order (or of the order the run comes from) goes to the side panel too.
      // D-srv: where the user chose the FINORCH browser the server starts the run, otherwise the extension (lib/browser/start-run.ts).
      const s = await startRun({ where: getWhere, server: startServerRun, extension: startInExtension }, extensionId, r.start, r.dispatch ?? dispatch?.input, T.done);
      setStatus(s.said);
      // The extension did not take the run: it can never connect, so it ends now (no run left "live" forever).
      if (!s.ok) {
        setDispatch(null);
        await endUnstartedRun({ runId: r.start.run_id, why: whyNotStarted(s.said) });
      }
    }
    else setStatus(r.status ?? T.done);
    if (r.redirect) {
      if (r.redirect.startsWith("/api/")) window.open(r.redirect, "_blank", "noopener");
      else router.push(r.redirect);
    }
    router.refresh();
    if (r.checking?.length) {
      const ok = await checkSites(r.checking, r.chatId ?? chatId); // the rule card goes to this chat, not the newest
      if (!ok) setStatus(`The site check did not run. Try again, or use Settings → ${SETTINGS_TERMS.sections.sites}.`, true);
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
          // CORE2-1b: the values read from the file belong to the card's run (or, with no run, to this chat's next run).
          const scope = a.runId ? { runId: a.runId } : chatId ? { chatId } : {};
          const err = await track(f, (onProgress) => uploadToSession(uploadRoute, sid, key, f, onProgress, scope));
          if (err) return setStatus(`${f.name}: ${err}`);
        }
      }
      // D-rev22 (5): the card's message id makes the press one event (a double click is claimed once).
      const r = await runAction(a, { ...where, messageId: id });
      if (!r.error && !r.start && r.status) setAnswered((m) => new Map(m).set(id, r.status!));
      await after(r);
    });
  };

  // M8 F5: a run's newer your-turn card replaces its older ones (a hint no longer adds a second hand-off card).
  const visible = latestTurnsOnly(thread.filter((m) => !hidden.has(m.id)));
  // M9 H4: a used your-turn card ("done ✓") or other-chat card (one past-tense line) shows no buttons.
  const quiet = quietCards(visible, runStatus);
  // M10 I7 (TASTE: one main button): only the newest card that needs the user keeps a primary button.
  const primaryId = newestActionable(visible, quiet);
  const lastId = visible.at(-1)?.id;
  // M5 C4: the newest your_turn card of each run gets the anchor `turn-<runId>`; the side panel's your-turn row links to it.
  const turnAnchor = new Map<string, string>();
  for (const m of visible) {
    const runId = m.card.t === "your_turn" ? (m.card.data as { runId?: string }).runId : undefined;
    if (runId) {
      for (const [k, v] of turnAnchor) if (v === runId) turnAnchor.delete(k);
      turnAnchor.set(m.id, runId);
    }
  }
  // The live panel (right side) shows this chat's newest run: by message order, a live run first, else the last card
  // of any run (run card, your-turn, stopped, paused), else a run the page loaded a status for.
  const cardRun = (m: (typeof thread)[number]) => { const r = (m.card.data as { runId?: unknown } | null)?.runId; return typeof r === "string" && r ? r : null; };
  const liveSet = new Set(liveRunIds ? liveRunIds.split(",") : []);
  const ordered = thread.flatMap((m) => { const r = cardRun(m); return r ? [r] : []; });
  const panelRunId = (waiting?.runId && liveSet.has(waiting.runId) ? waiting.runId : null)
    ?? ordered.findLast((r) => liveSet.has(r)) ?? ordered.at(-1) ?? Object.keys(runStatus).at(-1) ?? null;
  // Under 1280 px the panel is an overlay: Escape or a click outside closes it, focus goes in on open and back to the toggle.
  useEffect(() => {
    if (!panelOpen) return;
    const panel = document.getElementById("live-panel");
    const toggle = document.getElementById("live-panel-toggle");
    panel?.focus();
    const close = (back: boolean) => { setPanelOpen(false); if (back) toggle?.focus(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(true); };
    const onDown = (e: MouseEvent) => { const t = e.target as Node; if (!panel?.contains(t) && !toggle?.contains(t)) close(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onDown); };
  }, [panelOpen]);
  return (
    <div className="chat-wrap">
    <div className="chat-col">
      {/* M6 E5: a thin header with the agent this chat builds; the page's h1 for screen readers too. */}
      <header className="chat-head">
        <h1 className="chat-head-name" title={title}>{title ?? T.chatTitle}</h1>
        {/* D-165 / U4: new chat + previous chats, icons only, top right (like Claude Code in VS Code). */}
        {/* Under 1280 px the live panel hides; this icon opens it over the chat. */}
        <button type="button" id="live-panel-toggle" className={`chat-head-icon chat-panel-toggle${fetching ? " has-fetch" : ""}`} aria-label="Live run" title="Live run" aria-expanded={panelOpen} aria-controls="live-panel" onClick={() => setPanelOpen((o) => !o)}>
          <PanelRight aria-hidden="true" />
        </button>
        <ChatHeaderIcons chatId={chatId} />
      </header>
      {visible.length === 0 && !outgoing && <EmptyState suggestions={suggestions} onPick={(text, agentId) => orderRef.current?.fill(text, agentId)} />}
      {/* M4 W1 (owner, 6 Dec 2026: look like a well-known chat app): your messages right in a tinted bubble, the agent's left in a neutral
          one; no header line or avatar per message (who and time stay for screen readers); same-side messages grouped. */}
      <div ref={logRef} role="log" aria-label={T.chatLog} aria-live="polite" aria-relevant="additions" className="chat-log">
        {groupBySide(visible).map((g) => (
          <div key={g.key} className={`msg-group is-${g.side}`}>
            {g.items.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="msg you">
                  <p className="bubble bubble--you tpl-pre">
                    <span className="tpl-sr-only">{T.you}: </span>
                    {(m.card.data as { markdown?: string }).markdown ?? ""}
                    <MsgTime at={m.at} />
                  </p>
                </div>
              ) : m.card.t === "run_progress" ? (
                // M10 I7 (owner: "like Claude Code"): a run's steps are small grey lines, not a bubble (tool calls).
                <div key={m.id} className={`msg msg--run${m.id === lastId ? " is-end" : ""}`} data-msg={m.id}>
                  <span className="tpl-sr-only">{TERMS.orchestrator}, <time dateTime={m.at} suppressHydrationWarning>{time(m.at)}</time>: </span>
                  <TemplateCard card={m.card} onAction={onAction(m.id)} />
                </div>
              ) : (
                <div key={m.id} className="msg" data-msg={m.id} id={turnAnchor.has(m.id) ? `turn-${turnAnchor.get(m.id)}` : undefined}>
                  <div className="bubble bubble--agent">
                    <span className="tpl-sr-only">{TERMS.orchestrator}: </span>
                    {quiet.has(m.id)
                      ? <span className="msg-quiet">{quietLine(m, quiet.get(m.id)!)}</span>
                      : (
                        <PrimaryOk.Provider value={m.id === primaryId && !answered.has(m.id)}>
                          {answered.has(m.id)
                            ? (
                              <>
                                <fieldset disabled className="msg-answered-card"><TemplateCard card={m.card} onAction={onAction(m.id)} /></fieldset>
                                <p className="msg-answered"><span aria-hidden="true">✓ </span>{answered.get(m.id)}</p>
                              </>
                            )
                            : (
                              // Calm chat: only the newest message offers answer chips (an older question is answered).
                              <LatestOk.Provider value={m.id === lastId && !pending && !sending && !typing}>
                                <TemplateCard card={m.card} onAction={onAction(m.id)} />
                              </LatestOk.Provider>
                            )}
                        </PrimaryOk.Provider>
                      )}
                    <MsgTime at={m.at} extra={m.by === "code" ? T.code : T.tok(m.tok)} />
                  </div>
                  {takesReaction(m) && <Reactions messageId={m.id} vote={reactions[m.id] ?? null} onError={(e) => setStatus(e, true)} />}
                </div>
              ),
            )}
          </div>
        ))}
        {/* M10 I7: while a chat action or an order is on its way, one "thinking" line with three dots (screen readers
            hear the status line below instead). */}
        {outgoing && (
          <div className="msg-group is-you">
            <div className="msg you">
              <p className="bubble bubble--you tpl-pre">
                <span className="tpl-sr-only">{T.you}: </span>
                {outgoing.text}
                <MsgTime at={outgoing.at} />
              </p>
            </div>
          </div>
        )}
        {(pending || sending) && (
          <div className="msg-group is-agent" aria-hidden="true">
            <p className="msg-thinking">thinking<span className="msg-dots"><span>.</span><span>.</span><span>.</span></span></p>
          </div>
        )}
        <div ref={endRef} className="chat-end" />
      </div>

      {/* U9 (D-165): no right panel; the newest live line of this chat's run shows here, above the order box. */}
      {live && <ChatLiveLine line={shownLiveLine(lines)} />}
      <UploadChips uploads={uploads} />
      <OrderBox
        ref={orderRef}
        agents={agents}
        sessionId={sessionId}
        chatId={chatId}
        placeholder={waiting
          ? (waiting.count === 1 ? T.answerPlaceholder(waiting.label) : T.answerCardPlaceholder(waiting.runName))
          : empty ? T.newChatPlaceholder : T.replyPlaceholder}
        uploadRoute={uploadRoute}
        onPending={setSending}
        onDraft={setTyping}
        onSent={(text) => {
          setOutgoing(text ? { text, at: new Date().toISOString(), before: sameText(text) } : null);
          if (text) requestAnimationFrame(() => endRef.current?.scrollIntoView({ block: "end" }));
        }}
        onDone={(r) => {
          // loop 7.2: each order shows the router's pick (or none) above the live line; a new key replays the animation.
          setDispatch(r.dispatch ? { input: r.dispatch, key: (dispatch?.key ?? 0) + 1 } : null);
          void after(r);
        }}
      />
      {/* Status words: screen readers get all of them (aria-live); on screen only an error, wrapped in full. */}
      <p role="status" aria-live="polite" className={statusErr && !pending ? "small muted" : "tpl-sr-only"} title={pending ? undefined : status || undefined}>
        {pending ? T.working : status}
      </p>
    </div>
    <LivePanel id="live-panel" runId={panelRunId} title={title} skills={skills} routedKey={dispatch?.key ?? 0} open={panelOpen}
      flow={{ state: flow.state, now: flow.now, chatId: chatId ?? null, motion: !reduceMotion, onRetry: retryFlow }} />
    </div>
  );
}

/**
 * Time inside a bubble, bottom right. A hidden copy of the same words ends the text line, so the time never covers the
 * last words: it sits on the last line when there is room and wraps below it when there is not (screens.css).
 */
function MsgTime({ at, extra }: { at: string; extra?: string }) {
  const t = time(at);
  return (
    <>
      <span className="msg-time-space" aria-hidden="true" suppressHydrationWarning>{t}</span>
      <span className="msg-time">
        <time dateTime={at} suppressHydrationWarning>{t}</time>
        {extra && <span className="tpl-sr-only">, {extra}</span>}
      </span>
    </>
  );
}


/**
 * U9 (D-165, was the right panel's "now" slot): one live line, the newest (a waiting one first, D-rev18), of this chat's runs. A long step name is cut
 * with "…" on screen; the full text stays in the DOM. Names and step names only (R2, R3).
 */
function ChatLiveLine({ line }: { line: LiveLine | null }) {
  if (!line) return null;
  return (
    <p className="chat-live" aria-live="polite">
      <span className={`agent-dot ${WAITING_LINE.has(line.status) ? "is-waiting" : "is-working"}`} aria-hidden="true" />
      <span className="one-line" title={line.line}>{line.line}</span>
    </p>
  );
}

/** Home empty state (loop 8.4, SPEC-2 §3.4 d): the mascot and up to 4 cards; a card fills the order box. */
function EmptyState({ suggestions, onPick }: { suggestions: Suggestion[]; onPick: (text: string, agentId?: string) => void }) {
  return (
    <section className="home-empty" aria-labelledby="home-empty-title">
      <Avatar role="orchestrator" size={64} mood="idle" decorative />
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
                  {/* Owner 6 Dec ("small, neat"): an example needs no label; a saved agent says whose it is, in plain small text. */}
                  {s.kind === "subagent" && <span className="small muted">{T.suggestSaved(s.agentName)}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
