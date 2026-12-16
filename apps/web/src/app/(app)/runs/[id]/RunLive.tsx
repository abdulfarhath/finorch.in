"use client";

/**
 * The run page, D-run1 (owner, 6 Dec 2026: "Why is this page so ugly? Plan it properly and redesign it."):
 * a thin header (back to chat, name, status), ONE card in the chat's bubble style with ONE main button, and a closed
 * "details" (site, browser, live extension, steps, value names). The words and buttons come from the pure
 * `runCard` (run-card.ts, unit-tested). Polls GET /api/runs/:id/view every 2.5 s while the run is live and says
 * status and step changes in a polite live region. Values are never shown (R2, R3); value names only in the details.
 */
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft, Check, ChevronRight, CircleAlert, CircleCheck, CircleDashed, CircleX, Hand, Loader, Minus, X, type LucideIcon,
} from "lucide-react";
import { BROWSER_TERMS as BT, EXTRACT_TERMS, RUN_CARD_TERMS as W, RUN_TERMS as T } from "@orchesh/shared";
import { BrowserPane } from "@/components/browser/BrowserPane";
import { WhereChoice } from "@/components/browser/WhereChoice";
import { getWhere, SERVER_START_HOOK, startServerRun, type Where } from "@/lib/browser/where";
import { useLiveExt } from "@/components/shell/ExtensionLink";
import { tellExtension } from "@/lib/tell-extension";
import type { FieldState, RunView, StepState } from "@/lib/run-view";
import { runPageAction, type RunPageAction } from "./actions";
import { plain, runCard, type CardButton, type Tone } from "./run-card";

// shortcut: the live run page polls GET /api/runs/:id/view every 2.5 s — upgrade: push status from runStatusChanged (SSE)
const POLL_MS = 2500;

/** State = icon + word + colour (accessibility rule U3: never colour only). */
const FIELD_MARK: Record<FieldState, { icon: LucideIcon; tone: Tone }> = {
  filled: { icon: Check, tone: "live" },
  missing: { icon: CircleAlert, tone: "err" },
  fails: { icon: CircleAlert, tone: "err" },
  empty: { icon: Minus, tone: "muted" },
};
const STEP_MARK: Record<StepState, { icon: LucideIcon; tone: Tone }> = {
  saved: { icon: CircleCheck, tone: "live" },
  done: { icon: CircleCheck, tone: "live" },
  working: { icon: Loader, tone: "live" },
  your_turn: { icon: Hand, tone: "wait" },
  next: { icon: Hand, tone: "wait" },
  failed: { icon: CircleX, tone: "err" },
  unfinished: { icon: CircleDashed, tone: "muted" },
};

/** What to say when a poll brings a change: the status first, else the first step whose state changed. */
function changeOf(prev: RunView, next: RunView): string {
  if (prev.run.status !== next.run.status) return T.announceStatus(W.status[next.run.status]);
  const before = new Map(prev.steps.map((s) => [s.stepId, s.state]));
  const changed = next.steps.find((s) => before.get(s.stepId) !== s.state);
  return changed ? T.announceStep(plain(changed.intent), changed.state.replace("_", " ")) : "";
}

function CardBtn({ b, primary, run, describedBy }: {
  b: CardButton; primary?: boolean; run: (b: CardButton) => void; describedBy?: string;
}) {
  const cls = `btn tpl-btn ${primary ? "btn--primary" : "btn--ghost"}`;
  if (b.do.kind === "link") return <Link className={cls} href={b.do.href}>{b.words}</Link>;
  return (
    <button type="button" className={cls} disabled={b.disabled} aria-describedby={describedBy} onClick={() => run(b)}>
      {b.words}
    </button>
  );
}

/**
 * M13.3: a saved step's masked thumbnail, small like a chat photo; a click opens it larger in a modal dialog (Esc or
 * "close" shuts it, focus returns to the thumbnail). The image was masked in the extension before upload (R2, R3).
 */
// shortcut: the thumbnail loads the full masked PNG and the browser scales it down — upgrade: store a small copy at upload
function StepThumb({ id, step }: { id: string; step: string }) {
  const box = useRef<HTMLDialogElement>(null);
  const src = `/api/evidence/${id}`;
  return (
    <>
      <button type="button" className="run-thumb" aria-label={W.details.thumbOpen(step)} onClick={() => box.current?.showModal()}>
        {/* plain <img>: a private, no-store image from the app's own route; next/image would cache it */}
        <img src={src} alt="" width={48} height={30} loading="lazy" decoding="async" />
      </button>
      <dialog
        ref={box}
        className="run-shot"
        aria-label={W.details.thumb(step)}
        onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
      >
        <div className="run-shot__bar">
          <span className="run-step">{W.details.thumb(step)}</span>
          <button type="button" className="btn btn--ghost btn--sm tpl-btn" onClick={() => box.current?.close()}>
            <X aria-hidden size={14} />
            {W.details.thumbClose}
          </button>
        </div>
        <img src={src} alt={W.details.thumb(step)} loading="lazy" decoding="async" />
        <p className="run-note">{W.details.thumbMasked}</p>
      </dialog>
    </>
  );
}

export function RunLive({ initial, extensionId }: { initial: RunView; extensionId: string | null }) {
  const router = useRouter();
  const liveExt = useLiveExt();
  const [v, setV] = useState(initial);
  const [said, setSaid] = useState("");
  const [announce, setAnnounce] = useState("");
  const [pending, start] = useTransition();
  const [paneMode, setPaneMode] = useState<"checking" | "local" | "server">("checking");
  const [recheck, setRecheck] = useState(0);
  const [where, setWhereState] = useState<Where>("local");
  useEffect(() => { void getWhere().then(setWhereState); }, []);
  const heading = useRef<HTMLHeadingElement>(null);
  const viewRef = useRef(v);
  const screenRef = useRef(v.screen);

  const apply = useCallback((next: RunView) => {
    const msg = changeOf(viewRef.current, next);
    if (viewRef.current.run.status !== next.run.status) router.refresh(); // lane rules #11: the server-rendered trail follows the run
    viewRef.current = next;
    setV(next);
    if (msg) setAnnounce(msg);
  }, [router]);

  const refresh = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch(`/api/runs/${initial.run.id}/view`, { cache: "no-store", redirect: "error" });
      if (res.status === 404) return false;
      if (res.ok) apply((await res.json()) as RunView);
    } catch {
      // Offline or signed out: keep the last view, try again on the next tick.
    }
    return true;
  }, [apply, initial.run.id]);

  // A server render (after an action's revalidatePath) brings a fresh view: take it.
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setV(initial);
    viewRef.current = initial;
  }

  // Poll while the run is live; stop when it ends (the last poll brings the result).
  useEffect(() => {
    if (!v.run.live) return;
    let busy = false;
    let stopped = false;
    const tick = async () => {
      if (busy || stopped || document.hidden) return;
      busy = true;
      if (!(await refresh())) {
        stopped = true;
        setAnnounce(T.liveOff);
      }
      busy = false;
    };
    const timer = setInterval(tick, POLL_MS);
    const onVisible = () => { if (!document.hidden) void tick(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [v.run.live, refresh]);

  // A new screen (your turn, field review, result): move focus to the card title so keyboard users land on it.
  useEffect(() => {
    if (screenRef.current === v.screen) return;
    screenRef.current = v.screen;
    heading.current?.focus();
  }, [v.screen]);

  const act = (action: RunPageAction) => {
    if (pending) return;
    if (action === "stop" && !window.confirm(W.stopConfirm)) return;
    setSaid("");
    start(async () => {
      const r = await runPageAction({ runId: v.run.id, action });
      if (r.error) {
        setSaid(r.error);
        return;
      }
      if (r.runId) {
        setSaid(T.done.retry);
        await tellExtension(extensionId, r.runId);
        router.push(`/runs/${r.runId}`);
        return;
      }
      setSaid(T.done[action as Exclude<RunPageAction, "retry">]);
      await refresh();
    });
  };

  const openTab = () => {
    if (pending) return;
    setSaid("");
    start(async () => {
      // The extension focuses the run's tab (or picks the run up again after a restart).
      const msg = await tellExtension(extensionId, v.run.id);
      setSaid(msg.replace(/^Run started\b/, T.runIsLive));
    });
  };

  const press = (b: CardButton) => {
    if (b.do.kind === "action") act(b.do.action);
    else if (b.do.kind === "tab") openTab();
  };

  const c = runCard(v, liveExt?.level ?? null);
  const d = c.details;
  const busy = (b: CardButton): CardButton => (pending && b.do.kind !== "link" ? { ...b, disabled: true } : b);

  // D-srv: nav | browser (centre) | this card (right). Local mode: the pane shows the last step screenshot, or stays closed.
  const lastShot = [...d.steps].reverse().find((x) => x.thumb)?.thumb ?? null;
  const hasPane = paneMode === "server" || (paneMode === "local" && lastShot !== null);
  const moveHere = () => {
    setSaid("");
    start(async () => {
      const r = await startServerRun({ run_id: v.run.id, mode: v.run.mode });
      if (!r.ok) setSaid(r.error ?? BT.unavailable);
      else {
        setPaneMode("checking");
        setRecheck((n) => n + 1);
      }
    });
  };

  return (
    <div className={`run-page${hasPane ? " has-pane" : ""}`}>
      <header className="run-head">
        <Link className="run-back" href="/">
          <ArrowLeft aria-hidden size={14} />
          {W.back}
        </Link>
        <span className="run-name" title={c.head.fullName}>{c.head.name}</span>
        <span className={`run-state is-${c.head.tone}`}>
          <span className="run-dot" aria-hidden />
          {c.head.status}
        </span>
        {SERVER_START_HOOK && v.run.live && <WhereChoice onChange={setWhereState} />}
      </header>
      <BrowserPane key={recheck} runId={v.run.id} live={v.run.live} lastShot={lastShot} onMode={setPaneMode} />
      {SERVER_START_HOOK && v.run.live && where === "server" && paneMode === "local" && (
        <button type="button" className="btn btn--ghost tpl-btn run-here" disabled={pending} onClick={moveHere}>{BT.runHere}</button>
      )}

      <section className={`run-card is-${c.head.tone}`} aria-labelledby="run-title">
        <h1 id="run-title" ref={heading} tabIndex={-1}>{c.title}</h1>
        {c.lines.map((l, i) => <p key={i}>{l}</p>)}
        {c.fields && (
          <ul className="run-fields" aria-label={W.review.fieldsLabel}>
            {c.fields.map((f, i) => {
              const m = FIELD_MARK[f.state];
              return (
                <li key={`${f.label}-${i}`}>
                  <span className="run-field">{f.label}</span>
                  <span className={`run-mark is-${m.tone}`}><m.icon aria-hidden size={14} />{f.word}</span>
                </li>
              );
            })}
          </ul>
        )}
        {c.warn && <p className="run-mark is-err run-warn"><CircleAlert aria-hidden size={14} />{c.warn}</p>}
        {c.note && <p className="run-note" id="run-note">{c.note}</p>}
        {c.files.length > 0 && (
          <ul className="run-fields" aria-label={EXTRACT_TERMS.download}>
            {c.files.map((f) => (
              <li key={f.href}>
                <span className="run-field">{f.name} <span className="run-note">{f.note}</span></span>
                <a className="btn btn--ghost tpl-btn" href={f.href} download>{EXTRACT_TERMS.download}</a>
              </li>
            ))}
          </ul>
        )}
        <div className="btns">
          <CardBtn b={busy(c.primary)} primary run={press} describedBy={c.note ? "run-note" : undefined} />
          {c.texts.map((b) => <CardBtn key={b.words} b={busy(b)} run={press} />)}
        </div>
        <p className="run-said" role="status" aria-live="polite">{pending ? `${T.working}…` : said}</p>
      </section>

      <details className="run-details tpl-more">
        <summary>
          <ChevronRight className="tpl-more__icon" aria-hidden size={14} />
          {W.details.summary}
        </summary>
        <div className="run-details__body">
          <dl className="run-kv">
            {d.site && (
              <>
                <dt>{W.details.site}</dt>
                <dd><span className="run-host" title={d.site}>{d.site}</span></dd>
              </>
            )}
            {d.browser && (
              <>
                <dt>{W.details.browser}</dt>
                <dd>{d.browser}</dd>
              </>
            )}
            {d.extension && (
              <>
                <dt>{W.details.extension}</dt>
                <dd><span className={`run-mark is-${d.extensionTone}`}><span className="run-dot" aria-hidden />{d.extension}</span></dd>
              </>
            )}
            <dt>{W.details.time}</dt>
            <dd>{d.time}</dd>
          </dl>
          <h2 className="run-sub">{W.details.steps}</h2>
          {d.steps.length === 0 ? <p className="run-note">{W.details.noSteps}</p> : (
            <ol className="run-steps">
              {d.steps.map((s, i) => {
                const m = STEP_MARK[s.state];
                return (
                  <li key={`${s.text}-${i}`}>
                    <span className="run-step">{s.text}</span>
                    {s.thumb && <StepThumb id={s.thumb} step={plain(s.text)} />}
                    <span className={`run-mark is-${m.tone}`}><m.icon aria-hidden size={14} />{s.word}</span>
                  </li>
                );
              })}
            </ol>
          )}
          {d.values.length > 0 && (
            <>
              <h2 className="run-sub">{W.details.values}</h2>
              <ul className="run-steps">
                {d.values.map((x) => (
                  <li key={x.name}>
                    <span className="run-step readout">{x.name}</span>
                    <span className="run-note">{x.source}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </details>
      <div role="status" aria-live="polite" className="sr-only">{announce}</div>
    </div>
  );
}
