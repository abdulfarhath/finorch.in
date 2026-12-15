"use client";
/** @jsxRuntime automatic */

import { useEffect, useId, useState, type FormEvent } from "react";
import { ChevronRight, Eye, EyeOff, ThumbsDown, ThumbsUp } from "lucide-react";
import { CALM_TERMS, DECK_TERMS, FEEDBACK_TERMS, SAVE_SUBAGENT_TERMS, STORED_FILES_TERMS, classifyProblem, problemOf, stepView, type ProblemNext, zEmail, zGstin, zIfsc, zMobile, zPan, zPin, type FeedbackReason, type FeedbackVote } from "@orchesh/shared";
import type { z } from "zod";
import type { TemplateAction } from "../actions";
import type {
  Checkpoint, ErrorData, FieldReviewData, MissingDataData, MissingType, ResultData, RuleConfirmData, RunProgressData,
  YourTurnData,
} from "../schemas";
import { pickableFiles, pickLabel, slotOfKey, type KeptFile } from "../file-pick";
import { handoffWords, siteName, workingWord } from "../handoff";
import { ProblemCard } from "./problem";
import { collapseLines, fieldName, maskValue, resultWords, reviewWords, stepLines } from "../say";
import { missingFooter } from "../missing-footer";
import { ENUMS, TERMS, type RuleVerdict, type StepMethod } from "../shared-shim";
import {
  Btn, fmtBytes, fmtDuration, methodWord, Pending, RUN_STATE, Say, VERDICT, type RendererProps,
} from "../ui";

// ---- 3.5 run_progress ----
/**
 * M10 I7 (owner: "exactly like running an agent in Claude Code"): the run as small grey lines, like tool calls:
 * "● opened web.whatsapp.com ✓", "● typed in search ✓", a spinner on the step it works on now. Only the last 3 show,
 * "+N more" opens the rest. [pause] and [stop] are small text buttons (seen on hover or focus; always on a touch
 * screen and when the run is the newest message, screens.css). No title bar, no chips, no progress bar.
 */
/** Owner 6 Dec 2026: a working line whose words change every 2.5 s (still with reduced motion: the first line only). */
function Working({ now }: { now: string | null | undefined }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setN((x) => x + 1), 2500);
    return () => clearInterval(t);
  }, []);
  return (
    <p className="tpl-working" role="status" aria-live="off">
      <span className="tpl-working__spin" aria-hidden="true" />
      <span key={n} className="tpl-working__word">{workingWord(now, n)}</span>
    </p>
  );
}

const PLAN_SR: Record<string, string> = { done: "done", now: "working on it", you: "your turn", todo: "to do" };

/**
 * Owner 6 Dec 2026: the plan the chat showed, as a live checklist (☐ to do, spinner now, ☑ done, your turn).
 * Calm chat (15 Dec 2026): a long plan is compact (stepView): the last 2 done steps, the step now, the next one, and
 * "+N done" / "+N more" that open the rest.
 */
function PlanList({ plan }: { plan: NonNullable<NonNullable<RunProgressData["facts"]>["plan"]> }) {
  const [all, setAll] = useState(false);
  const view = stepView(plan.map((it) => ({ text: it.text, state: it.state })), { keepDone: 2, keepTodo: 2 });
  const compact = !all && plan.length > 5;
  const shown = compact ? view.items : plan;
  const hiddenTodo = compact ? plan.length - view.items.length - view.hiddenDone : 0;
  return (
    <>
      {compact && view.hiddenDone > 0 && (
        <button type="button" className="tpl-tiny" aria-expanded={false} onClick={() => setAll(true)}>{CALM_TERMS.moreDone(view.hiddenDone)}</button>
      )}
      <ul className="tpl-plan" aria-label="plan">
        {shown.map((it, i) => (
          <li key={i} className={`tpl-plan__item is-${it.state}`}>
            <span className="tpl-plan__box" aria-hidden="true" />
            <span className="tpl-plan__text">{it.text}</span>
            {it.state === "you" && <span className="tpl-plan__you">your turn</span>}
            <span className="tpl-sr-only">, {PLAN_SR[it.state]}</span>
          </li>
        ))}
      </ul>
      {compact && hiddenTodo > 0 && (
        <button type="button" className="tpl-tiny" aria-expanded={false} onClick={() => setAll(true)}>+{hiddenTodo} more</button>
      )}
    </>
  );
}

export function RunProgress({ data, onAction }: RendererProps<RunProgressData>) {
  const f = data.facts;
  const [open, setOpen] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [details, setDetails] = useState(false);
  if (!f) return <Say label={TERMS.run}><Pending what={TERMS.run} /></Say>;
  const lines = stepLines(f);
  const { shown, hidden } = collapseLines(lines, open);
  const live = !["done", "failed", "stopped"].includes(f.status);
  const working = f.status === "running" || f.status === "queued";
  // With a plan the checklist leads; the step lines are under "details". The end line ("stopped", "finished") stays.
  if (f.plan?.length) {
    const end = lines.find((l) => l.key === "end");
    return (
      <section className="tpl-run" aria-label={`${TERMS.run}: ${f.title}`}>
        <PlanList plan={f.plan} />
        {working && <Working now={f.now} />}
        {end && <p className={`tpl-line is-${end.mark}`}><span className="tpl-line__mark" aria-hidden="true" /><span className="tpl-line__text">{end.text}</span></p>}
        {details && (
          <ol className="tpl-lines">
            {lines.filter((l) => l.key !== "end").map((l) => (
              <li key={l.key} className={`tpl-line is-${l.mark}`}>
                <span className="tpl-line__mark" aria-hidden="true" />
                <span className="tpl-line__text">{l.text}{l.mark === "ok" && <span className="tpl-line__tick" aria-hidden="true"> ✓</span>}</span>
              </li>
            ))}
          </ol>
        )}
        <div className="tpl-run__acts">
          {lines.length > 0 && <button type="button" className="tpl-tiny" aria-expanded={details} onClick={() => setDetails((d) => !d)}>{details ? "hide details" : "details"}</button>}
          {live && (confirmStop ? (
            <>
              <span className="tpl-tiny-q">Stop the {TERMS.run}?</span>
              <button type="button" className="tpl-tiny" onClick={() => onAction({ type: "run_stop", runId: data.runId })}>yes, stop</button>
              <button type="button" className="tpl-tiny" onClick={() => setConfirmStop(false)}>keep going</button>
            </>
          ) : (
            <>
              {f.status !== "paused" && <button type="button" className="tpl-tiny" onClick={() => onAction({ type: "run_pause", runId: data.runId })}>pause</button>}
              <button type="button" className="tpl-tiny" onClick={() => setConfirmStop(true)}>stop</button>
            </>
          ))}
        </div>
      </section>
    );
  }
  return (
    <section className="tpl-run" aria-label={`${TERMS.run}: ${f.title}`}>
      {working && lines.every((l) => l.mark !== "work") && <Working now={f.now} />}
      {hidden > 0 && (
        <button type="button" className="tpl-tiny" aria-expanded={false} onClick={() => setOpen(true)}>+{hidden} more</button>
      )}
      <ol className="tpl-lines">
        {shown.map((l) => (
          <li key={l.key} className={`tpl-line is-${l.mark}`}>
            <span className="tpl-line__mark" aria-hidden="true" />
            <span className="tpl-line__text">
              {l.text}
              {/* the end line ("stopped", "finished") says its state in words: no second mark */}
              {l.key !== "end" && l.mark === "ok" && <span className="tpl-line__tick" aria-hidden="true"> ✓</span>}
              {l.key !== "end" && l.mark === "fail" && <span className="tpl-line__x" aria-hidden="true"> ×</span>}
              {l.key !== "end" && (l.mark === "ok" || l.mark === "fail") && <span className="tpl-sr-only">{l.mark === "ok" ? ", done" : ", not done"}</span>}
            </span>
          </li>
        ))}
      </ol>
      {live && f.seen && <p className="tpl-seen">{f.seen}</p>}
      {(open && lines.length > 4 || live) && (
        <div className="tpl-run__acts">
          {open && lines.length > 4 && <button type="button" className="tpl-tiny" aria-expanded={true} onClick={() => setOpen(false)}>show less</button>}
          {live && (confirmStop ? (
            <>
              <span className="tpl-tiny-q">Stop the {TERMS.run}?</span>
              <button type="button" className="tpl-tiny" onClick={() => onAction({ type: "run_stop", runId: data.runId })}>yes, stop</button>
              <button type="button" className="tpl-tiny" onClick={() => setConfirmStop(false)}>keep going</button>
            </>
          ) : (
            <>
              {f.status !== "paused" && <button type="button" className="tpl-tiny" onClick={() => onAction({ type: "run_pause", runId: data.runId })}>pause</button>}
              <button type="button" className="tpl-tiny" onClick={() => setConfirmStop(true)}>stop</button>
            </>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * The step the run is on now (M4 W2): the one running or waiting for you, else the failed one, else the next to do,
 * else the last done. null when the run has no steps yet.
 */
export function currentStep<S extends { status: string }>(steps: readonly S[]): S | null {
  return steps.find((s) => s.status === "running" || s.status === "waiting")
    ?? steps.find((s) => s.status === "failed")
    ?? steps.find((s) => s.status === "todo")
    ?? steps[steps.length - 1]
    ?? null;
}

// ---- 3.6 your_turn ----
const CHECKPOINT_WORD: Record<z.infer<typeof Checkpoint>, string> = {
  LOGIN: "sign in",
  CAPTCHA: "captcha",
  OTP: "otp",
  AADHAAR_OTP: "aadhaar otp",
  GSK_VISIT: "gsk visit",
  DSC: "dsc sign",
  EVC: "evc",
  PAYMENT: "payment",
  SUBMIT: "final submit",
  REVIEW: "review",
  OTHER: "a step for you",
};

/**
 * M5 C4 (owner: "when it needs me it shows ONE button saying 'sign in'; I click it after signing in, it continues"):
 * one short line says what to do, ONE primary button names what the user did (handoffWords) and is the existing
 * `continue`, plus a small "go to tab". `data-turn` lets the side panel's your-turn row point at the card.
 */
export function YourTurn({ data, onAction }: RendererProps<YourTurnData>) {
  const f = data.facts;
  const [value, setValue] = useState("");
  const inputId = useId();
  const words = handoffWords(data.kind, f?.site);
  // A step handed over (stuck, outside page) keeps its own words: they say which step it is. CORE2-5 (RN-5, A1): all
  // of them ("needs repair: step n", a setup wait's whole reason), less the button line the card shows itself.
  // D-rev21 (R2): value-blind lines only. A step card (stepNo > 0) shows its first line and the "needs repair: step n."
  // words; never the resolver's detail (page text can hold a value). A step-0 card (setup wait, hold) is all code words.
  const repair = data.instructions.map((l) => /^needs repair: step \d+\./i.exec(l)?.[0]).find(Boolean);
  const own = data.kind !== "OTHER" ? undefined
    : data.stepNo > 0 ? [data.instructions[0], repair].filter(Boolean).join(" ")
    : data.instructions.filter((l) => l !== "Then press the button here.").join(" ");
  // CORE2-5 RN-5: a gate card says what the run waits for ("Waiting for you: sign in to WhatsApp.").
  const waiting = data.kind !== "OTHER" ? data.instructions.find((l) => /^waiting for you:/i.test(l)) : undefined;
  // Step 0 is not a step: a setup wait or a browser/tab hold. It has no "do this step" line.
  const stepLine = data.kind !== "OTHER" || data.stepNo > 0;
  const save = (e: FormEvent) => {
    e.preventDefault();
    onAction({ type: "gate_input_save", runId: data.runId, stepNo: data.stepNo, value });
  };
  // Calm chat (owner, 15 Dec 2026): a stuck step or a stop the run waits on (not a gate, no input box) is a small
  // problem card: title, "What I tried", the next steps; its own words (value-blind, as above) go behind "details".
  const problemWords = own ? [own] : [];
  if (data.kind === "OTHER" && !data.needsInput && own && classifyProblem(own) !== "unknown") {
    return <TurnProblem data={data} lines={problemWords} button={words.button} onAction={onAction} />;
  }
  // M10 I7 / M12 J5: ONE sentence (handoffWords, by kind) and the buttons inline.
  return (
    <div data-turn={data.runId}>
      <Say
        label={`${TERMS.gate}: ${CHECKPOINT_WORD[data.kind]}`}
        actions={
          <>
            <Btn primary onClick={() => onAction({ type: "continue", runId: data.runId })}>{words.button}</Btn>
            {data.useTab
              ? <Btn onClick={() => onAction({ type: "use_tab", runId: data.runId })}>use this tab</Btn>
              : <Btn onClick={() => onAction({ type: "focus_tab", runId: data.runId })}>go to tab</Btn>}
          </>
        }
      >
        <p className="tpl-wrap">
          {waiting && <>{waiting} </>}
          {own && <>{own} </>}
          {stepLine && words.line}
        </p>
        {data.needsInput && (
          <form className="tpl-inline" onSubmit={save}>
            <input
              id={inputId}
              className="input"
              aria-label={data.needsInput.label}
              placeholder={data.needsInput.label}
              value={value}
              maxLength={200}
              pattern={data.needsInput.pattern}
              required
              onChange={(e) => setValue(e.target.value)}
            />
            <Btn type="submit">save</Btn>
          </form>
        )}
      </Say>
    </div>
  );
}

/**
 * Calm chat: what a problem card's button does on a your_turn card. [done] and, for a wait that is not a step, [try
 * again] are the card's own continue (the run checks the page and goes on); [try again] on a step redoes it
 * (retry_step); [I'll do it] brings the run's tab to the front ([use this tab] on a held run re-pins it).
 */
export function turnNextAction(n: ProblemNext, d: { runId: string; stepNo: number; useTab?: true }): TemplateAction {
  switch (n) {
    case "retry": return d.stepNo > 0 ? { type: "run_retry", runId: d.runId } : { type: "continue", runId: d.runId };
    case "self": return d.useTab ? { type: "use_tab", runId: d.runId } : { type: "focus_tab", runId: d.runId };
    case "stop": return { type: "run_stop", runId: d.runId };
    case "fix_key":
    case "settings": return { type: "open_settings", page: "keys" };
    case "rules": return { type: "open_settings", page: "rules" };
    case "done":
    case "resume": return { type: "continue", runId: d.runId };
  }
}

/** Calm chat: what a problem card's button does on an error card (the old card's own actions, M4 W2). */
export function errorNextAction(n: ProblemNext, d: { runId?: string; stepNo?: number | null }): TemplateAction | null {
  if (n === "fix_key" || n === "settings") return { type: "open_settings", page: "keys" };
  if (n === "rules") return { type: "open_settings", page: "rules" };
  const runId = d.runId;
  if (!runId) return null;
  switch (n) {
    case "resume": return { type: "open_run", runId };
    case "retry": return { type: "run_retry", runId, fromStep: d.stepNo ?? undefined };
    case "self": return { type: "take_over", runId };
    case "stop": return { type: "run_stop", runId };
    case "done": return { type: "continue", runId };
  }
}

/**
 * Calm chat: the problem card of a your_turn card (a stuck step, a watchdog stop, a setup wait). [done] is the card's
 * own continue (the hand-off word); [try again] redoes the step (retry_step) or, for a wait that is not a step, checks
 * again (continue); [I'll do it] brings the tab to the front and then the card waits for [done]; [stop] asks first.
 */
function TurnProblem({ data, lines, button, onAction }: { data: YourTurnData; lines: string[]; button: string; onAction: RendererProps<YourTurnData>["onAction"] }) {
  const [self, setSelf] = useState(false);
  const site = data.facts?.site ? siteName(data.facts.site) : null;
  const p = problemOf({ lines, site, stepNo: data.stepNo });
  const shown = self
    ? { ...p, hint: CALM_TERMS.hint.self((site ?? "site").replace(/^the /, "")), next: ["done", ...p.next.filter((n) => n === "stop")] as ProblemNext[] }
    : p;
  const go = (n: ProblemNext) => {
    if (n === "self" && !data.useTab) setSelf(true);
    onAction(turnNextAction(n, data));
  };
  return (
    <div data-turn={data.runId}>
      <ProblemCard
        p={shown}
        label={`${TERMS.gate}: ${shown.title}`}
        tone="wait"
        labels={{ done: button, ...(data.useTab ? { self: "use this tab" } : {}) }}
        onNext={go}
      />
    </div>
  );
}

// ---- 3.7 field_review ----
/**
 * M10 I7: one sentence ("I typed: Message to send ✓. Check it in WhatsApp, then press Send.") and ONE primary button
 * with the existing hand-off word (handoffWords: "I pressed Send" / "I submitted"). The masked value rows (show / edit)
 * open from a small "show what I typed"; no table, no source column.
 */
export function FieldReview({ data, onAction }: RendererProps<FieldReviewData>) {
  const f = data.facts;
  const w = reviewWords(data.fields, f?.values, f?.site);
  return (
    <Say
      label={`check fields, then you submit: ${data.section}`}
      actions={<Btn primary disabled={!w.ok} onClick={() => onAction({ type: "field_review_confirm", runId: data.runId })}>{w.button}</Btn>}
      foot={f && (
        <details className="tpl-more">
          <summary>
            <ChevronRight aria-hidden="true" size={14} className="tpl-more__icon" />
            show what I typed
          </summary>
          <ul className="tpl-vals">
            {data.fields.map((x) => {
              const v = f.values[x.key];
              const ok = !!v?.valueMasked && v.check.ok;
              return (
                <li key={x.key} className="tpl-val">
                  <span className="tpl-val__name">{x.label}</span>
                  <span className="tpl-val__v">{v?.valueMasked ?? "empty"}</span>
                  <span className={ok ? "tpl-line__tick" : "tpl-line__x"} title={v?.check.word ?? "missing"}>
                    <span aria-hidden="true">{ok ? "✓" : "×"}</span>
                    <span className="tpl-sr-only">{v?.check.word ?? "missing"}</span>
                  </span>
                  {v?.valueMasked && (
                    <Btn label={`show value of ${x.label}`} onClick={() => onAction({ type: "vault_reveal", runId: data.runId, key: x.key })}>show</Btn>
                  )}
                  <Btn label={`edit ${x.label}`} onClick={() => onAction({ type: "field_edit", runId: data.runId, key: x.key })}>edit</Btn>
                </li>
              );
            })}
          </ul>
          <p className="tpl-fine">Only you see these. The AI never saw them.</p>
        </details>
      )}
    >
      <p className="tpl-wrap">{w.line}</p>
    </Say>
  );
}

// ---- 3.8 rule_confirm ----
/** M10 I7: the rule ask as one sentence and three small buttons inline; no readout line, no nested box. */
export function RuleConfirm({ data, onAction }: RendererProps<RuleConfirmData>) {
  const save = (verdict: RuleVerdict) =>
    onAction({ type: "rule_save", domain: data.domain, action: data.action, verdict, runId: data.runId });
  // A3: the rule of this card is saved already (this card or another): the buttons are off, no error.
  const saved = data.facts?.existingRules.find((r) => r.action === data.action || r.action === "*");
  // A5: what "allow" does next depends on what waits for this site.
  const next = data.runId ? `After “allow”, the run opens ${data.domain} and goes on by itself.`
    : data.held ? `After “allow”, I open ${data.domain} and start.`
    : `Your choice is kept for ${data.domain}.`;
  return (
    <Say
      label={`New action on ${data.domain}`}
      actions={
        <>
          <Btn primary disabled={!!saved} onClick={() => save("allow")}>yes, allow always</Btn>
          <Btn disabled={!!saved} onClick={() => save("human")}>you do it each time</Btn>
          <Btn disabled={!!saved} onClick={() => save("stop")}>stop</Btn>
        </>
      }
    >
      <p className="tpl-wrap">
        {data.action === "*" ? `New site: ${data.domain}.` : `New on ${data.domain}: “${data.action}”.`} I suggest: {VERDICT[data.proposal].word}. {data.reason}
      </p>
      <p className="tpl-fine">
        {saved ? `Saved: ${VERDICT[saved.verdict].word} on ${data.domain}.` : next}
        {data.sources.map((src, i) => (
          <span key={i}>
            {" "}
            <a className="link" href={src.url} target="_blank" rel="noopener noreferrer nofollow">
              {src.title}
              <span className="tpl-sr-only"> (opens in a new tab)</span>
            </a>
          </span>
        ))}
      </p>
    </Say>
  );
}

// ---- 3.10 result ----
/**
 * M10 I7 / M12 J11: the end of a run as words: ONE sentence of what was done (resultWords: "Done: opened WhatsApp, …"),
 * then a learning run's name field + [Save] (the one primary) and one small line "next time about N tokens instead of
 * M"; after [Save] it says "Saved as <name>. …" and the field is gone. Old or unfinished runs keep their summary and
 * the small facts line. Evidence is a short list (no table).
 */
export function Result({ data, onAction }: RendererProps<ResultData>) {
  const f = data.facts;
  const w = resultWords({
    summary: data.summary, status: f?.status ?? "", mode: f?.mode, did: f?.did, site: f?.site, tokens: f?.tokens ?? 0,
    replayTokens: f?.replayTokens, savedAs: f?.savedAs,
  });
  const saving = !!data.save && !f?.savedAs;
  // a replay that made a new draft (repair): its change summary under the sentence
  const fine = w.next ?? (f?.mode === "replay" && data.save && w.line !== data.summary ? data.summary : null);
  const byMethod = f
    ? Object.entries(f.stepsByMethod)
        .filter(([, n]) => n > 0)
        .map(([m, n]) => `${n} ${methodWord(m as StepMethod)}`)
    : [];
  const steps = f ? Object.values(f.stepsByMethod).reduce((a, b) => a + b, 0) : 0;
  return (
    <Say
      label={f ? f.title : TERMS.run}
      actions={saving ? undefined : (
        <>
          <Btn onClick={() => onAction({ type: "open_run", runId: data.runId })}>open {TERMS.run}</Btn>
          <Btn onClick={() => onAction({ type: "run_again", runId: data.runId })}>{TERMS.run} again</Btn>
        </>
      )}
      foot={<RunThumbs runId={data.runId} onAction={onAction} />}
    >
      <p className="tpl-wrap">{w.line}</p>
      {f && w.line === data.summary && (
        <p className="tpl-fine">
          {RUN_STATE[f.status].word} · {steps} {steps === 1 ? "step" : "steps"}
          {byMethod.length > 0 && ` (${byMethod.join(", ")})`} · {fmtDuration(f.durationSec)}
          {data.refLabel && f.refValue && <> · {data.refLabel}: {f.refValue}</>}
          {f.agent && <> · {DECK_TERMS.savedUnder(f.agent)}</>}
        </p>
      )}
      {saving && data.save && <SaveBox save={data.save} onAction={onAction} />}
      {fine && <p className="tpl-fine">{fine}</p>}
      {f && f.evidence.length > 0 && (
        <ul className="tpl-vals" aria-label="evidence">
          {f.evidence.map((e) => (
            <li key={e.id} className="tpl-val">
              <span className="tpl-val__name">{e.label}</span>
              <span className="tpl-val__v">{e.kind}, {fmtBytes(e.sizeBytes)}</span>
              <Btn label={`open ${e.label}`} onClick={() => onAction({ type: "open_evidence", evidenceId: e.id })}>open</Btn>
            </li>
          ))}
        </ul>
      )}
    </Say>
  );
}

/** loop 9.6: the learning run's draft is saved from its result card: name field + [Save] (saves and signs, loop 4.2). */
function SaveBox({ save, onAction }: { save: NonNullable<ResultData["save"]>; onAction: RendererProps<ResultData>["onAction"] }) {
  const [name, setName] = useState(save.name);
  // D-rev20 (review 8): asked once: the agent to keep the skill under, or a new one named after it.
  const [where, setWhere] = useState(save.agentId);
  const id = useId();
  const ok = name.trim().length >= 2;
  return (
    <div className="tpl-inline">
      <label htmlFor={id} className="tpl-sr-only">{TERMS.subagent} name</label>
      <input id={id} className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} aria-invalid={!ok} placeholder={`${TERMS.subagent} name`} />
      {save.choices && (
        <>
          <label htmlFor={`${id}-agent`}>keep it under</label>
          <select id={`${id}-agent`} className="input" value={where} onChange={(e) => setWhere(e.target.value)}>
            {save.choices.map((c) => <option key={c.agentId} value={c.agentId}>{c.name}</option>)}
            <option value="new">a new agent: {name.trim() || save.name}</option>
          </select>
        </>
      )}
      {save.similar && (
        // D-fixg: a saved skill of the same site and action: update it (the main button), or keep this as a new skill.
        <Btn primary onClick={() => onAction({ type: "subagent_update", draftSkillId: save.draftSkillId, subagentId: save.similar!.subagentId })}>
          {SAVE_SUBAGENT_TERMS.update(save.similar.name)}
        </Btn>
      )}
      <Btn
        primary={!save.similar}
        disabled={!ok}
        onClick={() =>
          onAction({
            type: "subagent_save", draftSkillId: save.draftSkillId, name: name.trim(),
            place: where === "new" ? { kind: "new", name: name.trim() } : { kind: "agent", agentId: where },
          })
        }
      >
        {save.similar ? SAVE_SUBAGENT_TERMS.saveNew : TERMS.saveSubagent}
      </Btn>
    </div>
  );
}

/** loop 8.5: thumbs up/down; a thumbs down asks for one fixed reason. Codes only (no text box), never sent to the AI. */
function RunThumbs({ runId, onAction }: { runId: string; onAction: RendererProps<ResultData>["onAction"] }) {
  const [vote, setVote] = useState<FeedbackVote | null>(null);
  const [reason, setReason] = useState<FeedbackReason | null>(null);
  const send = (v: FeedbackVote, r?: FeedbackReason) => {
    setVote(v);
    setReason(r ?? null);
    onAction({ type: "result_feedback", runId, vote: v, ...(r ? { reason: r } : {}) });
  };
  const done = vote === "up" || reason !== null;
  return (
    <div className="tpl-thumbs" role="group" aria-label={FEEDBACK_TERMS.ask}>
      <span className="small muted">{FEEDBACK_TERMS.ask}</span>
      <button type="button" className="tpl-thumb" aria-pressed={vote === "up"} aria-label={FEEDBACK_TERMS.up} onClick={() => send("up")}>
        <ThumbsUp aria-hidden size={14} strokeWidth={1.6} />
      </button>
      <button type="button" className="tpl-thumb" aria-pressed={vote === "down"} aria-label={FEEDBACK_TERMS.down} onClick={() => send("down")}>
        <ThumbsDown aria-hidden size={14} strokeWidth={1.6} />
      </button>
      {vote === "down" && (
        <div className="tpl-thumbs__reasons" role="group" aria-label={FEEDBACK_TERMS.whatWrong}>
          {ENUMS.feedbackReason.map((r) => (
            <button key={r} type="button" aria-pressed={reason === r} onClick={() => send("down", r)}>
              {FEEDBACK_TERMS.reasons[r]}
            </button>
          ))}
        </div>
      )}
      {done && <span className="small muted" role="status">{FEEDBACK_TERMS.thanks}</span>}
    </div>
  );
}

// ---- 3.11 error ----
/**
 * Calm chat (owner, 15 Dec 2026): a failure or stop as a small problem card (problemOf): a title line, "What I tried",
 * the next steps with ONE main button (M4 W2: the key fix, else resume, else try again), [stop] asks first, and the
 * whole message ("Paused: …") with [edit steps] behind "details".
 */
export function ErrorTemplate({ data, onAction }: RendererProps<ErrorData>) {
  const f = data.facts;
  const where = f?.runLabel
    ? `${f.runLabel} ${f.paused ? "paused" : f.stopped ? "stopped" : "failed"}${f.stepNo ? ` at step ${f.stepNo}` : ""}${f.stepTitle ? `, ${f.stepTitle}` : ""}`
    : "failed";
  const runId = data.runId;
  const lead = f?.paused ? "Paused" : f?.stopped ? "Stopped" : "I could not go on";
  const p = problemOf({
    where: "error", lines: [data.message], code: data.code, hasRun: !!runId, paused: !!f?.paused, stopped: !!f?.stopped,
    canRetry: data.canRetry, stepNo: f?.stepNo ?? null, stepTitle: f?.stepTitle ?? null, retryCount: f?.retryCount ?? 0,
  });
  const go = (n: ProblemNext) => {
    const a = errorNextAction(n, { runId, stepNo: f?.stepNo });
    if (a) onAction(a);
  };
  return (
    <ProblemCard
      p={{ ...p, details: [] }}
      label={where}
      tone={f?.paused ? "wait" : "err"}
      onNext={go}
      more={
        <>
          <p className="tpl-fine">
            <span className={f?.paused ? "tpl-lead is-wait" : "tpl-lead is-err"}>{lead}:</span> {data.message}
            {f && f.retryCount > 0 && ` Tried ${f.retryCount} times.`}
          </p>
          {runId && (
            <div className="btns">
              <button type="button" className="tpl-tiny" onClick={() => onAction({ type: "edit_steps", runId, stepNo: f?.stepNo ?? undefined })}>
                {CALM_TERMS.button.editSteps}
              </button>
            </div>
          )}
        </>
      }
    />
  );
}

// ---- 3.12 missing_data ----
const zTan = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const zCin = /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/;
const zDin = /^[0-9]{8}$/;

/** Shape check per type, client side; the server checks again at the action boundary. */
function check(type: z.infer<typeof MissingType>, v: string): string | null {
  const s = type === "email" ? v.trim() : v.trim().toUpperCase();
  if (!s) return "Enter a value.";
  const ok = (zs: { safeParse: (x: string) => { success: boolean } }) => zs.safeParse(s).success;
  switch (type) {
    case "pan": return ok(zPan) ? null : "Use 10 characters, like ABCPE1234F.";
    case "gstin": return ok(zGstin) ? null : "Use the 15-character GSTIN.";
    case "ifsc": return ok(zIfsc) ? null : "Use 11 characters, like HDFC0001234.";
    case "tan": return zTan.test(s) ? null : "Use 10 characters, like ABCD12345E.";
    case "cin": return zCin.test(s) ? null : "Use the 21-character CIN.";
    case "din": return zDin.test(s) ? null : "Use 8 digits.";
    case "pincode": return ok(zPin) ? null : "Use 6 digits.";
    case "email": return ok(zEmail) ? null : "Use an email address.";
    case "phone": return ok(zMobile) ? null : "Use a 10-digit mobile number.";
    default: return null;
  }
}

const UPPER: ReadonlySet<string> = new Set(["pan", "gstin", "ifsc", "tan", "cin"]);

export function MissingData({ data, onAction }: RendererProps<MissingDataData>) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, File>>({});
  const [tried, setTried] = useState(false);
  const [shown, setShown] = useState<Record<string, boolean>>({});
  /** I4: what was just saved, kept on this screen only to show it back masked; gone on reload. */
  const [sent, setSent] = useState<Record<string, string> | null>(null);
  /** M12 J4: a password item: "save for next time" (off = only this run); after save it is never shown back. */
  const [keep, setKeep] = useState(false);
  const [secretSent, setSecretSent] = useState(false);
  /** D-dl-pick-1: the name of the kept file the owner picked for a file field (the run goes on server side). */
  const [pickedName, setPickedName] = useState<string | null>(null);
  const base = useId();

  // Site / option buttons: a card whose first item is a choice of at most 4 and whose other items are text ("another
  // site"). Each button answers at once; the form below answers with the typed text only.
  const first = data.items[0];
  const pick = first?.type === "choice" && (first.choices?.length ?? 0) <= 4 && data.items.length <= 2 && data.items.slice(1).every((i) => i.type === "text") ? first : null;
  const formItems = pick ? data.items.slice(1) : data.items;
  const errors: Record<string, string | null> = {};
  for (const it of formItems) {
    errors[it.key] =
      it.type === "file" ? (files[it.key] ? null : "Choose a file.")
      : it.type === "choice" || it.type === "date" ? ((values[it.key] ?? "") ? null : "Choose a value.")
      : check(it.type, values[it.key] ?? "");
  }
  const valid = Object.values(errors).every((e) => e === null);
  const hasSecret = formItems.some((i) => i.type === "password");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!valid) return;
    const fileKeys = formItems.filter((i) => i.type === "file").map((i) => i.key);
    onAction(
      {
        type: "missing_data_submit",
        runId: data.runId,
        values: formItems
          .filter((i) => i.type !== "file")
          .map((i) => {
            const v = (values[i.key] ?? "").trim();
            return { key: i.key, value: UPPER.has(i.type) ? v.toUpperCase() : v };
          }),
        fileKeys,
        ...(hasSecret ? { keep } : {}),
      },
      { files },
    );
    if (hasSecret) setSecretSent(true);
    // shortcut: "Saved" is shown when the save is sent; a server error shows under the input bar — upgrade: await the action result
    const typed = formItems.filter((i) => MASKABLE.has(i.type) && (values[i.key] ?? "").trim());
    if (!pick && typed.length) setSent(Object.fromEntries(typed.map((i) => [fieldName(i.label), (values[i.key] ?? "").trim()])));
  };

  const count = data.items.length;
  const one = !pick && formItems.length === 1 ? formItems[0]! : null;
  /** Inputs whose words show (eye toggle on); the others are hidden like a password field. */
  const shownFor = (key: string) => !!shown[key];
  // M10 I4: one sentence and a compact masked input in the bubble; the eye shows what you typed, [save] sends it to
  // the session (never to the AI). After [save] the value is shown back masked ("ABC••••4F"), the eye shows it.
  return (
    <Say label={pick ? pick.label : `I need ${count} ${count === 1 ? "value" : "values"}`}>
      <p className="tpl-wrap">
        {pick ? pick.label : one ? <>I need “{fieldName(one.label)}” to go on.</> : `I need ${count} values to go on.`}
      </p>
      {pick && (
        <fieldset className="tpl-form">
          <legend className="tpl-sr-only">{pick.label}</legend>
          <div className="btns">
            {(pick.choices ?? []).map((c, i) => (
              <Btn key={c} primary={i === 0} onClick={() => onAction({ type: "missing_data_submit", runId: data.runId, values: [{ key: pick.key, value: c }], fileKeys: [] })}>
                {c}
              </Btn>
            ))}
          </div>
        </fieldset>
      )}
      {pickedName ? (
        <p className="tpl-fine" role="status">{STORED_FILES_TERMS.pick.using(pickedName)}</p>
      ) : secretSent ? (
        <p className="tpl-fine" role="status">Saved. I type it into the password box only; the AI never sees it.</p>
      ) : sent ? (
        <p className="tpl-fine" role="status">
          Saved: {Object.entries(sent).map(([k, v], i) => (
            <span key={k}>{i > 0 && ", "}{shownFor(`sent:${k}`) ? v : maskValue(v)}</span>
          ))}
          <EyeToggle on={Object.keys(sent).every((k) => shownFor(`sent:${k}`))} what="what you saved" onToggle={(on) => setShown((s) => ({ ...s, ...Object.fromEntries(Object.keys(sent).map((k) => [`sent:${k}`, on])) }))} />
        </p>
      ) : formItems.length > 0 && (
      <form noValidate onSubmit={submit} className="tpl-form">
        {formItems.map((it, i) => {
          const id = `${base}-${i}`;
          const errId = `${id}-err`;
          const err = tried ? errors[it.key] : null;
          const name = fieldName(it.label);
          const common = {
            id,
            "aria-invalid": err ? true : undefined,
            "aria-describedby": err ? errId : undefined,
          } as const;
          const masked = !pick && (MASKABLE.has(it.type) || it.type === "password");
          return (
            <div className="tpl-ask" key={it.key}>
              <label htmlFor={id} className={one || pick ? "tpl-sr-only" : "tpl-fine"}>{name}</label>
              <div className="tpl-inline">
                {it.type === "choice" ? (
                  <select
                    {...common}
                    className="select"
                    value={values[it.key] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [it.key]: e.target.value }))}
                  >
                    <option value="">choose</option>
                    {(it.choices ?? []).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                ) : it.type === "file" ? (
                  <input
                    {...common}
                    type="file"
                    className="input"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      setFiles((fs) => {
                        const next = { ...fs };
                        if (file) next[it.key] = file;
                        else delete next[it.key];
                        return next;
                      });
                    }}
                  />
                ) : (
                  <input
                    {...common}
                    className="input"
                    type={masked ? (shownFor(it.key) ? "text" : "password") : it.type === "date" ? "date" : "text"}
                    inputMode={it.type === "phone" ? "tel" : it.type === "email" ? "email" : undefined}
                    autoComplete="off"
                    data-1p-ignore=""
                    data-lpignore="true"
                    placeholder={name}
                    maxLength={500}
                    value={values[it.key] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [it.key]: e.target.value }))}
                  />
                )}
                {masked && <EyeToggle on={shownFor(it.key)} what={`what you typed in ${name}`} onToggle={(on) => setShown((s) => ({ ...s, [it.key]: on }))} />}
                {one && <Btn primary type="submit">save</Btn>}
              </div>
              {it.type === "file" && data.runId && slotOfKey(it.key) && (
                <KeptFilePicker runId={data.runId} slot={slotOfKey(it.key)!} onDone={setPickedName} />
              )}
              {err && (
                <p id={errId} className="errline">
                  {err}
                </p>
              )}
            </div>
          );
        })}
        {tried && !valid && !one && (
          <p className="errline" role="alert">
            Some values need a fix.
          </p>
        )}
        {!one && formItems.length > 0 && (
          <div className="btns">
            <Btn primary={!pick} type="submit">{pick ? "use this site" : "save"}</Btn>
          </div>
        )}
        {hasSecret && (
          <label className="tpl-fine">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> save for next time
          </label>
        )}
        {(!pick || data.items.every((i) => i.type === "choice")) && <p className="tpl-fine">{missingFooter(data.items)}</p>}
      </form>
      )}
    </Say>
  );
}

/**
 * D-dl-pick-1 (shortcut 340): "or pick a kept file" under a file field. Lists the owner's live kept files (metadata
 * only, newest 20) and sends the choice to POST /api/runs/:id/pick-file. The server copies the file; the AI never sees it.
 */
function KeptFilePicker({ runId, slot, onDone }: { runId: string; slot: string; onDone: (name: string) => void }) {
  const [list, setList] = useState<KeptFile[] | null>(null);
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const id = useId();
  useEffect(() => {
    let live = true;
    fetch("/api/stored-files", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { files?: unknown } | null) => { if (live) setList(pickableFiles(j?.files, slot)); })
      .catch(() => { if (live) setList([]); });
    return () => { live = false; };
  }, [slot]);
  if (!list || list.length === 0) return null;
  const use = async () => {
    const f = list.find((x) => x.id === chosen);
    if (!f || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const r = await fetch(`/api/runs/${runId}/pick-file`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slot, file_id: f.id }),
      });
      if (r.ok) onDone(f.name);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="tpl-ask">
      <label htmlFor={id} className="tpl-fine">{STORED_FILES_TERMS.pick.legend}</label>
      <div className="tpl-inline">
        <select id={id} className="select" value={chosen} onChange={(e) => setChosen(e.target.value)}>
          <option value="">{STORED_FILES_TERMS.pick.choose}</option>
          {list.map((f) => <option key={f.id} value={f.id}>{pickLabel(f)}</option>)}
        </select>
        <Btn type="button" onClick={use} disabled={!chosen || busy}>{STORED_FILES_TERMS.pick.use}</Btn>
      </div>
      {failed && <p className="errline" role="alert">{STORED_FILES_TERMS.pick.failed}</p>}
    </div>
  );
}

/** Types typed as words: hidden while typed (like a password), shown with the eye. */
const MASKABLE: ReadonlySet<string> = new Set(["text", "pan", "gstin", "ifsc", "tan", "cin", "din", "pincode", "email", "phone"]);

/** I4: the eye button: shows or hides a value only on this screen (aria-pressed = shown). */
function EyeToggle({ on, what, onToggle }: { on: boolean; what: string; onToggle: (on: boolean) => void }) {
  const Icon = on ? EyeOff : Eye;
  return (
    <button type="button" className="tpl-eye" aria-pressed={on} aria-label={`${on ? "hide" : "show"} ${what}`} title={on ? "hide" : "show"} onClick={() => onToggle(!on)}>
      <Icon aria-hidden="true" size={16} strokeWidth={1.75} />
    </button>
  );
}
