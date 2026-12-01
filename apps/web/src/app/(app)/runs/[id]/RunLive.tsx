"use client";

/**
 * The run page (FX5.8 RunTraining.html, FX6.2 RunYourTurn.html / FieldReview.html / RunResult.html).
 * One client view over `RunView` (lib/run-view.ts): picks the screen from the run's mode and status, polls
 * GET /api/runs/:id/view every 2.5 s while the run is live (same pattern as the shell's /api/shell poll) and says
 * status and step changes in a polite live region. Values are never shown (R2, R3): field review lists names only.
 */
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleAlert, CircleCheck, CircleDashed, CircleX, Hand, Loader, Plug, Unplug, type LucideIcon } from "lucide-react";
import { RUN_TERMS as T, SHELL_TERMS } from "@orchesh/shared";
import { Avatar, type AvatarState } from "@/components/Avatar";
import { tellExtension } from "@/lib/tell-extension";
import type { FieldState, RunView, RunViewStep, StepState } from "@/lib/run-view";
import { runPageAction, type RunPageAction } from "./actions";

// shortcut: the live run page polls GET /api/runs/:id/view every 2.5 s — upgrade: push status from runStatusChanged (SSE)
const POLL_MS = 2500;

/** 1400 -> "1.4k". Numbers only; the words come from terms.ts. */
function tok(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}m`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}
const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).toLowerCase();
const secsBetween = (from: string | null, to: string) => (from ? (new Date(to).getTime() - new Date(from).getTime()) / 1000 : 0);

type Tone = "live" | "wait" | "err" | "muted";
/** State = icon + word + colour (accessibility rule U3). */
function Mark({ icon: Icon, word, tone }: { icon: LucideIcon; word: string; tone: Tone }) {
  return (
    <span className={`run-mark readout ${tone === "muted" ? "" : tone}`}>
      <Icon aria-hidden size={14} />
      {word}
    </span>
  );
}

const STEP_MARK: Record<StepState, { icon: LucideIcon; tone: Tone }> = {
  saved: { icon: CircleCheck, tone: "live" },
  done: { icon: CircleCheck, tone: "live" },
  working: { icon: Loader, tone: "live" },
  your_turn: { icon: Hand, tone: "wait" },
  next: { icon: Hand, tone: "wait" },
  failed: { icon: CircleX, tone: "err" },
  unfinished: { icon: CircleDashed, tone: "muted" },
};

function stepWord(s: RunViewStep): string {
  switch (s.state) {
    case "your_turn": return T.yourTurnOn(T.gateWhat[s.gate ?? "BLOCKED"]);
    case "failed": return s.failure ? T.failedBecause(s.failure) : T.stepState.failed;
    case "unfinished": return T.emptyCell;
    default: return T.stepState[s.state];
  }
}

function methodWord(s: RunViewStep): string {
  if (!s.method) return T.emptyCell;
  return [
    T.method[s.method],
    s.method === "ai" && s.turns > 0 ? T.turns(s.turns) : null,
    s.tokens ? T.tok(tok(s.tokens)) : null,
  ].filter(Boolean).join(", ");
}

function avatarState(v: RunView): AvatarState {
  if (v.run.status === "done") return "done";
  if (v.run.status === "failed" || v.run.status === "stopped") return "blocked";
  if (v.screen === "your_turn" || v.screen === "field_review" || v.run.status === "paused") return "waiting";
  return v.run.status === "queued" ? "idle" : "working";
}

function subagentLabel(v: RunView): string {
  if (!v.subagent) return T.newSubagent(null);
  return T.subagentVersion(v.subagent.name, v.subagent.version);
}

function Hero({ v, title, lead, meta, headingRef }: {
  v: RunView; title: string; lead?: React.ReactNode; meta: React.ReactNode; headingRef: React.Ref<HTMLHeadingElement>;
}) {
  return (
    <section className="hero">
      <Avatar role="subagent" palette={v.who} working={avatarState(v) === "working"} size={96} decorative />
      <div className="hero-text">
        <h1 ref={headingRef} tabIndex={-1}>{title}</h1>
        {lead}
        <div className="meta">{meta}</div>
      </div>
    </section>
  );
}

function Crumb({ v, review }: { v: RunView; review?: boolean }) {
  return (
    <nav className="crumb" aria-label={T.crumbLabel}>
      <Link className="link readout" href="/runs">{T.crumbRuns}</Link> <span className="muted" aria-hidden>/</span>{" "}
      <span className="readout" aria-current={review ? undefined : "page"}>{T.runNo(v.run.no)}</span>
      {review && (
        <>
          {" "}<span className="muted" aria-hidden>/</span> <span className="readout" aria-current="page">{T.checkFields}</span>
        </>
      )}
    </nav>
  );
}

function StepsTable({ v }: { v: RunView }) {
  return (
    <section className="panel" aria-labelledby="run-steps">
      <div className="section-head"><h2 id="run-steps">{T.steps}</h2></div>
      {v.steps.length === 0 ? (
        <div className="well"><p className="muted run-pad">{T.noSteps}</p></div>
      ) : (
        <div className="well tablebox">
          <table>
            <caption className="sr-only">{T.stepsCaption}</caption>
            <thead>
              <tr>
                <th scope="col" className="num"><span className="sr-only">{T.cols.no}</span></th>
                <th scope="col">{T.cols.step}</th>
                <th scope="col">{T.cols.method}</th>
                <th scope="col">{T.cols.state}</th>
                <th scope="col" className="num">{T.cols.time}</th>
              </tr>
            </thead>
            <tbody>
              {v.steps.map((s, i) => (
                <tr key={`${s.stepId}-${i}`}>
                  <th scope="row">{i + 1}</th>
                  <td>{s.intent}</td>
                  <td className="readout">{methodWord(s)}</td>
                  <td><Mark {...STEP_MARK[s.state]} word={stepWord(s)} /></td>
                  <td className="num readout">
                    {s.waitingSince ? T.waitingFor(T.duration(secsBetween(s.waitingSince, v.now)))
                      : s.ms !== null ? T.duration(s.ms / 1000) : T.emptyCell}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

type Act = (action: RunPageAction) => void;

/** Training or replay in progress (RunTraining.html). */
function ProgressScreen({ v, headingRef }: { v: RunView; headingRef: React.Ref<HTMLHeadingElement> }) {
  const training = v.run.mode === "training";
  const elapsed = secsBetween(v.run.startedAt ?? v.run.createdAt, v.run.endedAt ?? v.now);
  const n = training ? v.stepsSaved : v.stepsDone;
  const pct = v.stepsExpected ? Math.min(100, Math.round((n / v.stepsExpected) * 100)) : null;
  const barText = training ? T.savedOf(n, v.stepsExpected) : T.stepOf(n, v.stepsExpected);
  return (
    <>
      <Crumb v={v} />
      <Hero
        v={v}
        headingRef={headingRef}
        title={training ? T.trainingTitle(v.run.goal ?? v.session.title) : T.replayTitle(v.subagent?.name ?? v.session.title)}
        lead={
          <>
            <p className="muted">{v.run.status === "paused" ? T.pausedLead : training ? T.trainingLead : T.replayLead}</p>
            {v.run.pauseReason && <p className="small muted">{v.run.pauseReason}</p>}
          </>
        }
        meta={
          <>
            <span className="readout">{T.runNo(v.run.no)}</span>
            <span className="readout">{training ? T.newSubagent(v.subagent?.agent ?? null) : subagentLabel(v)}</span>
            {training && <span className="readout live">{T.firstRun}</span>}
            <span className="readout">{T.tokTime(tok(v.run.tokensTotal), T.duration(elapsed))}</span>
          </>
        }
      />
      <ul className="well rows">
        <li>
          <div className="row-text">
            <span className="row-title" id="run-bar">{training ? T.stepsSaved : T.steps}</span>
            <div
              className="track"
              role="progressbar"
              aria-labelledby="run-bar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct ?? undefined}
              aria-valuetext={barText}
            >
              <div className="fill" style={{ width: `${pct ?? 0}%` }} />
            </div>
            <span className="readout">{barText}</span>
          </div>
        </li>
      </ul>
      <StepsTable v={v} />
    </>
  );
}

/** A gate or a hand-over waits for the user (RunYourTurn.html). The AI is off; nothing is captured (F-18). */
function YourTurnScreen({ v, act, openTab, pending, headingRef }: {
  v: RunView; act: Act; openTab: () => void; pending: boolean; headingRef: React.Ref<HTMLHeadingElement>;
}) {
  const kind = v.gate?.kind ?? "BLOCKED";
  const at = v.steps.findIndex((s) => s.state === "your_turn") + 1 || v.steps.length;
  const pct = v.stepsExpected ? Math.min(100, Math.round((at / v.stepsExpected) * 100)) : null;
  const where = `${T.stepOf(at, v.stepsExpected)}, ${T.waitsOnYou}`;
  return (
    <>
      <Crumb v={v} />
      <Hero
        v={v}
        headingRef={headingRef}
        title={T.yourTurnTitle(T.gateWhat[kind])}
        lead={
          <>
            <p className="muted">{T.gateDo[kind]}</p>
            <p className="muted" id="gate-off">{T.gateOff}</p>
          </>
        }
        meta={
          <>
            <span className="readout">{T.runNo(v.run.no)}</span>
            <span className="readout">{v.run.mode === "training" ? T.trainingTitle(v.run.goal ?? v.session.title) : subagentLabel(v)}</span>
            <span className="readout wait">{T.stepOf(at, v.stepsExpected)}</span>
          </>
        }
      />
      <div className="btns">
        <button type="button" className="btn btn--primary" disabled={pending} onClick={openTab}>{T.goToTab}</button>
        {v.controls.continue && (
          <button type="button" className="btn btn--secondary" disabled={pending} aria-describedby="gate-off" onClick={() => act("continue")}>
            {T.continueAfterGate}
          </button>
        )}
      </div>
      <ul className="well rows">
        <li>
          <div className="row-text">
            <span className="row-title" id="gate-bar">{T.gateWhat[kind]}</span>
            <div
              className="track"
              role="progressbar"
              aria-labelledby="gate-bar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct ?? undefined}
              aria-valuetext={where}
            >
              <div className="fill wait" style={{ width: `${pct ?? 0}%` }} />
            </div>
            <span className="readout wait">{where}</span>
          </div>
        </li>
      </ul>
      <StepsTable v={v} />
    </>
  );
}

const FIELD_MARK: Record<FieldState, { icon: LucideIcon; tone: Tone }> = {
  filled: { icon: CircleCheck, tone: "live" },
  missing: { icon: CircleAlert, tone: "err" },
  fails: { icon: CircleX, tone: "err" },
  empty: { icon: CircleDashed, tone: "muted" },
};

/** Field review before submit (FieldReview.html, F-09). Names, labels and sources only; the values stay hidden. */
function FieldReviewScreen({ v, act, pending, headingRef }: {
  v: RunView; act: Act; pending: boolean; headingRef: React.Ref<HTMLHeadingElement>;
}) {
  const r = v.review;
  return (
    <>
      <Crumb v={v} review />
      <Hero
        v={v}
        headingRef={headingRef}
        title={T.reviewTitle}
        lead={<p className="muted">{T.reviewLead}</p>}
        meta={
          <>
            <span className="readout">{T.runNo(v.run.no)}, {subagentLabel(v)}</span>
            {r && <span className={`readout ${r.blocking ? "wait" : "live"}`}>{T.filledOf(r.filled, r.total)}</span>}
          </>
        }
      />
      {r?.error && <p role="alert" className="errline"><CircleX aria-hidden size={14} /> {T.reviewError}</p>}
      {r && !r.error && (r.fields.length === 0 ? (
        <div className="well"><p className="muted run-pad">{T.noFields}</p></div>
      ) : (
        <div className="well tablebox">
          <table>
            <caption className="sr-only">{T.reviewCaption}</caption>
            <thead>
              <tr>
                <th scope="col">{T.reviewCols.label}</th>
                <th scope="col">{T.reviewCols.name}</th>
                <th scope="col">{T.reviewCols.source}</th>
                <th scope="col">{T.reviewCols.state}</th>
                <th scope="col"><span className="sr-only">{T.reviewCols.edit}</span></th>
              </tr>
            </thead>
            <tbody>
              {r.fields.map((f) => (
                <tr key={f.name}>
                  <th scope="row">{f.label}</th>
                  <td className="readout">{f.name}</td>
                  <td className="readout">{f.source ? T.source[f.source] : T.emptyCell}</td>
                  <td><Mark {...FIELD_MARK[f.state]} word={T.fieldState[f.state]} /></td>
                  <td className="act">
                    <Link
                      className="btn btn--secondary btn--sm"
                      href={`/sessions/${v.session.id}?value=${encodeURIComponent(f.name)}`}
                      aria-label={T.editLabel(f.label)}
                    >
                      {T.edit}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {r && r.blocking > 0 && !r.error && (
        <p className="errline"><CircleAlert aria-hidden size={14} /> {T.fixFirst}</p>
      )}
      <p className="small muted" id="confirm-note">{T.confirmNote}</p>
      <div className="btns">
        <button
          type="button"
          className="btn btn--primary"
          disabled={pending || !v.controls.confirm}
          aria-describedby="confirm-note"
          onClick={() => act("confirm")}
        >
          {T.confirm}
        </button>
      </div>
    </>
  );
}

/** The run ended (RunResult.html): receipt, steps by method, tokens, evidence, run again, save the soldier. */
function ResultScreen({ v, headingRef }: { v: RunView; headingRef: React.Ref<HTMLHeadingElement> }) {
  const r = v.result;
  const status = v.run.status as keyof typeof T.resultTitle;
  const elapsed = secsBetween(v.run.startedAt ?? v.run.createdAt, v.run.endedAt ?? v.now);
  return (
    <>
      <Crumb v={v} />
      <Hero
        v={v}
        headingRef={headingRef}
        title={status === "done" && r?.receiptRef ? T.resultWithReceipt : T.resultTitle[status] ?? T.resultTitle.done}
        lead={status === "failed" && r?.failedStep ? <p className="muted">{T.failedAt(r.failedStep)}</p> : undefined}
        meta={
          <>
            <span className="readout">{T.runNo(v.run.no)}</span>
            <span className="readout live">{v.run.mode === "training" ? T.trainingTitle(v.run.goal ?? v.session.title) : subagentLabel(v)}</span>
            <span className="readout">
              {T.tokTime(tok(v.run.tokensTotal), T.duration(elapsed))}, {T.yoursTime(T.duration(v.run.activeHumanS))}
            </span>
          </>
        }
      />
      {v.draftSkillId && (
        <section className="panel" aria-labelledby="save-subagent">
          <div className="section-head"><h2 id="save-subagent">{T.saveSubagent}</h2></div>
          <p className="muted">{T.saveSubagentLead}</p>
          <div className="btns">
            <Link className="btn btn--primary" href={`/skills/save/${v.draftSkillId}`}>{T.saveSubagent}</Link>
          </div>
        </section>
      )}
      <dl className="well kv">
        <dt>{T.receipt}</dt>
        <dd><span className="readout">{r?.receiptRef ?? T.noReceipt}</span></dd>
        <dt>{T.subagent}</dt>
        <dd><span className="readout">{subagentLabel(v)}</span></dd>
        <dt>{T.kv.session}</dt>
        <dd>{v.session.title}</dd>
        {v.run.endedAt && (
          <>
            <dt>{T.ended}</dt>
            <dd><span className="readout">{fmtTime(v.run.endedAt)}</span></dd>
          </>
        )}
      </dl>
      {r && r.byMethod.length > 0 && (
        <section className="panel" aria-labelledby="by-method">
          <div className="section-head"><h2 id="by-method">{T.byMethod}</h2></div>
          <div className="well tablebox">
            <table>
              <thead><tr><th scope="col">{T.cols.method}</th><th scope="col" className="num">{T.steps}</th></tr></thead>
              <tbody>
                {r.byMethod.map((m) => (
                  <tr key={m.method}><th scope="row">{T.method[m.method]}</th><td className="num readout">{m.n}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <section className="panel" aria-labelledby="run-tokens">
        <div className="section-head"><h2 id="run-tokens">{T.tokensForRun}</h2></div>
        {!r || r.tokens.length === 0 ? (
          <div className="well"><p className="muted run-pad">{T.noTokens}</p></div>
        ) : (
          <div className="well tablebox">
            <table>
              <thead>
                <tr>
                  <th scope="col">{T.tokCols.purpose}</th>
                  <th scope="col" className="num">{T.tokCols.calls}</th>
                  <th scope="col" className="num">{T.tokCols.input}</th>
                  <th scope="col" className="num">{T.tokCols.output}</th>
                  <th scope="col" className="num">{T.tokCols.cacheRead}</th>
                </tr>
              </thead>
              <tbody>
                {r.tokens.map((t) => (
                  <tr key={t.purpose}>
                    <th scope="row">{T.purpose[t.purpose]}</th>
                    <td className="num readout">{t.calls}</td>
                    <td className="num readout">{tok(t.input)}</td>
                    <td className="num readout">{tok(t.output)}</td>
                    <td className="num readout">{tok(t.cacheRead)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="panel" aria-labelledby="run-evidence">
        <div className="section-head">
          <h2 id="run-evidence">{T.evidence}</h2>
          <Link className="link readout" href={`/runs/${v.run.id}/evidence`}>{T.allEvidence}</Link>
        </div>
        {!r || r.evidence.length === 0 ? (
          <div className="well"><p className="muted run-pad">{T.noEvidence}</p></div>
        ) : (
          <div className="well tablebox">
            <table>
              <thead>
                <tr>
                  <th scope="col">{T.evCols.kind}</th>
                  <th scope="col">{T.evCols.step}</th>
                  <th scope="col">{T.evCols.time}</th>
                  <th scope="col"><span className="sr-only">{T.evCols.action}</span></th>
                </tr>
              </thead>
              <tbody>
                {r.evidence.map((e) => {
                  const kind = T.evKind[e.kind as keyof typeof T.evKind] ?? e.kind;
                  return (
                    <tr key={e.id}>
                      <th scope="row">{kind}</th>
                      <td className="readout">{e.stepId ?? T.emptyCell}</td>
                      <td className="readout">{fmtTime(e.at)}</td>
                      <td className="act">
                        <a
                          className="btn btn--secondary btn--sm"
                          href={`/api/evidence/${e.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={T.viewLabel(kind, fmtTime(e.at))}
                        >
                          {T.view}
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

/** Right column of the run page: this run, control, your turn (RunTraining.html aside). */
function RunAside({ v, act, pending, said }: { v: RunView; act: Act; pending: boolean; said: string }) {
  const c = v.controls;
  return (
    <aside className="aside run-aside" aria-label={T.thisRun}>
      <section className="panel" aria-labelledby="this-run">
        <div className="section-head"><h2 id="this-run">{T.thisRun}</h2></div>
        <dl className="well kv">
          <dt>{T.kv.session}</dt>
          <dd>{v.session.title}</dd>
          <dt>{T.kv.browser}</dt>
          <dd><span className="readout">{v.extension.device ?? T.unknown}</span></dd>
          <dt>{T.kv.extension}</dt>
          <dd>
            {v.extension.connected
              ? <Mark icon={Plug} word={T.connected} tone="live" />
              : <Mark icon={Unplug} word={T.notConnected} tone={v.run.live ? "err" : "muted"} />}
          </dd>
          <dt>{T.kv.site}</dt>
          <dd><span className="readout">{v.site ?? T.unknown}</span></dd>
        </dl>
      </section>
      <section className="panel" aria-labelledby="run-control">
        <div className="section-head"><h2 id="run-control">{T.control}</h2></div>
        <div className="btns" role="group" aria-labelledby="run-control">
          {c.pause && <button type="button" className="btn btn--secondary btn--sm" disabled={pending} onClick={() => act("pause")}>{T.pause}</button>}
          {c.resume && <button type="button" className="btn btn--secondary btn--sm" disabled={pending} onClick={() => act("resume")}>{T.resume}</button>}
          {c.takeOver && <button type="button" className="btn btn--secondary btn--sm" disabled={pending} onClick={() => act("take_over")}>{T.takeOver}</button>}
          {c.stop && <button type="button" className="btn btn--secondary btn--sm" disabled={pending} onClick={() => act("stop")}>{T.stop}</button>}
          {c.runAgain && (
            <button type="button" className="btn btn--secondary btn--sm" disabled={pending} onClick={() => act("retry")}>
              {v.run.status === "done" ? T.runAgain : T.retry}
            </button>
          )}
        </div>
        <p className="small muted" role="status" aria-live="polite">{pending ? T.working : said}</p>
      </section>
      <section className="panel" aria-labelledby="run-your-turn">
        <div className="section-head">
          <h2 id="run-your-turn">{T.yourTurn}</h2>
          {v.yourTurn.length > 0 && <span className="readout wait">{SHELL_TERMS.open(v.yourTurn.length)}</span>}
        </div>
        {v.yourTurn.length === 0 ? (
          <p className="small muted">{T.noneYourTurn}</p>
        ) : (
          <ul className="well rows">
            {v.yourTurn.map((item) => {
              const title = item.gate
                ? SHELL_TERMS.gateTitle[item.gate]
                : SHELL_TERMS.waitTitle[item.status as keyof typeof SHELL_TERMS.waitTitle] ?? SHELL_TERMS.waitTitle.waiting_human;
              const readout = SHELL_TERMS.runReadout(item.runNo, item.subagentName);
              return (
                <li key={item.runId}>
                  <Avatar role="subagent" palette={item.who} size={48} decorative />
                  <div className="row-text">
                    <span className="row-title">{title}</span>
                    <span className="readout">{readout}</span>
                  </div>
                  {item.runId === v.run.id ? null : (
                    <Link className="btn btn--secondary btn--sm" href={`/runs/${item.runId}`} aria-label={`${SHELL_TERMS.openRun}: ${title}, ${readout}`}>
                      {SHELL_TERMS.openRun}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </aside>
  );
}

/** What to say when a poll brings a change: the status first, else the first step whose state changed. */
function changeOf(prev: RunView, next: RunView): string {
  if (prev.run.status !== next.run.status) return T.announceStatus(T.status[next.run.status]);
  const before = new Map(prev.steps.map((s) => [s.stepId, s.state]));
  const changed = next.steps.find((s) => before.get(s.stepId) !== s.state);
  return changed ? T.announceStep(changed.intent, stepWord(changed)) : "";
}

export function RunLive({ initial, extensionId }: { initial: RunView; extensionId: string | null }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [said, setSaid] = useState("");
  const [announce, setAnnounce] = useState("");
  const [pending, start] = useTransition();
  const heading = useRef<HTMLHeadingElement>(null);
  const viewRef = useRef(v);
  const screenRef = useRef(v.screen);

  const apply = useCallback((next: RunView) => {
    const msg = changeOf(viewRef.current, next);
    viewRef.current = next;
    setV(next);
    if (msg) setAnnounce(msg);
  }, []);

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

  // Poll while the run is live; stop when it ends (the last poll brings the result screen).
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

  // A new screen (your turn, field review, result): move focus to its heading so keyboard users land on it.
  useEffect(() => {
    if (screenRef.current === v.screen) return;
    screenRef.current = v.screen;
    heading.current?.focus();
  }, [v.screen]);

  const act: Act = (action) => {
    if (pending) return;
    if (action === "stop" && !window.confirm(T.stopConfirm)) return;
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

  return (
    <div className="run-grid">
      <div className="run-body">
        {v.screen === "progress" && <ProgressScreen v={v} headingRef={heading} />}
        {v.screen === "your_turn" && <YourTurnScreen v={v} act={act} openTab={openTab} pending={pending} headingRef={heading} />}
        {v.screen === "field_review" && <FieldReviewScreen v={v} act={act} pending={pending} headingRef={heading} />}
        {v.screen === "result" && <ResultScreen v={v} headingRef={heading} />}
      </div>
      <RunAside v={v} act={act} pending={pending} said={said} />
      <div role="status" aria-live="polite" className="sr-only">{announce}</div>
    </div>
  );
}
