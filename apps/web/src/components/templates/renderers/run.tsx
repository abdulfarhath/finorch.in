"use client";
/** @jsxRuntime automatic */

import { useId, useState, type FormEvent } from "react";
import { ChevronRight, CircleCheck, CircleX, ThumbsDown, ThumbsUp, TriangleAlert } from "lucide-react";
import { DECK_TERMS, FEEDBACK_TERMS, zEmail, zGstin, zIfsc, zMobile, zPan, zPin, type FeedbackReason, type FeedbackVote } from "@orchesh/shared";
import type { z } from "zod";
import type {
  Checkpoint, ErrorData, FieldReviewData, MissingDataData, MissingType, ResultData, RuleConfirmData, RunProgressData,
  YourTurnData,
} from "../schemas";
import { handoffWords, workingLine } from "../handoff";
import { ENUMS, TERMS, type RuleVerdict, type RunMode, type StepMethod } from "../shared-shim";
import {
  Btn, fmtBytes, fmtDateTime, fmtDuration, fmtTokens, methodWord, Pending, RUN_STATE, Shell, StateWord, STEP_STATE,
  VERDICT, type RendererProps,
} from "../ui";

// ---- 3.5 run_progress ----
export function RunProgress({ data, onAction }: RendererProps<RunProgressData>) {
  const f = data.facts;
  const [confirmStop, setConfirmStop] = useState(false);
  if (!f) {
    return (
      <Shell title={TERMS.run}>
        <Pending what={TERMS.run} />
      </Shell>
    );
  }
  const state = RUN_STATE[f.status];
  const done = f.steps.filter((s) => s.status === "done").length;
  const live = !["done", "failed", "stopped"].includes(f.status);
  const percent = f.totalSteps > 0 ? Math.round((done / f.totalSteps) * 100) : 0;
  const now = currentStep(f.steps);
  const working = f.status === "running" && f.now ? workingLine(f.now) : null;
  return (
    <Shell
      title={f.title}
      tone={state.tone === "err" ? "err" : undefined}
      actions={
        live && (
          <>
            <Btn onClick={() => onAction({ type: "focus_tab", runId: data.runId })}>go to site tab</Btn>
            {f.status !== "paused" && <Btn onClick={() => onAction({ type: "run_pause", runId: data.runId })}>pause</Btn>}
            {confirmStop ? (
              <>
                <Btn onClick={() => onAction({ type: "run_stop", runId: data.runId })}>yes, stop the {TERMS.run}</Btn>
                <Btn onClick={() => setConfirmStop(false)}>keep going</Btn>
              </>
            ) : (
              <Btn onClick={() => setConfirmStop(true)}>stop</Btn>
            )}
          </>
        )
      }
    >
      <div className="line">
        <StateWord {...state} />
        <ModeBadge mode={f.mode} />
        <span className="readout">
          {done} of {f.totalSteps}
        </span>
      </div>
      <div
        className="track"
        role="progressbar"
        aria-label={`${f.runLabel} progress`}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className={`fill${state.tone === "wait" ? " wait" : ""}`} style={{ width: `${percent}%` }} />
      </div>
      {/* M5 C6: while the run works, one short present-tense line from the step's intent ("searching chinnu…"). */}
      {working ? (
        <p className="tpl-now tpl-one-line" title={working}>{working}</p>
      ) : /* M4 W2: only the current step on the card; the full list opens from the small "N steps" toggle. */ now && (
        <p className="tpl-now tpl-one-line" title={now.title}>
          <span className="tpl-sr-only">now, </span>step {now.no}: {now.title}
        </p>
      )}
      <details className="tpl-more">
        <summary>
          <ChevronRight aria-hidden="true" size={14} className="tpl-more__icon" />
          {f.steps.length} {f.steps.length === 1 ? "step" : "steps"}
        </summary>
        <ol className="tpl-steps" aria-label="steps">
          {f.steps.map((s) => (
            <li key={s.no} className={`tpl-step tpl-step--${s.status}`}>
              <span className="tpl-step__no" aria-hidden="true">{s.no}</span>
              <span className="tpl-step__text">
                <span className="tpl-sr-only">step {s.no}: </span>
                {s.title}
                {s.note && <span className="small muted"> · {s.note}</span>}
              </span>
              <span className="tpl-step__meta">
                <StateWord {...STEP_STATE[s.status]} />
                {s.method && <span className="tpl-chip">{methodWord(s.method)}</span>}
                {s.tokens !== null && <span className="tpl-chip">{fmtTokens(s.tokens)}</span>}
              </span>
            </li>
          ))}
        </ol>
        <span className="readout">
          tokens this {TERMS.run}: {fmtTokens(f.tokens)}, {fmtDuration(f.elapsedSec)}
        </span>
      </details>
    </Shell>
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

/** A run from a saved subagent vs a learning run; other modes get no badge. Text, not colour only. */
function ModeBadge({ mode }: { mode: RunMode }) {
  if (mode === "replay") return <span className="tpl-badge tpl-badge--saved">saved {TERMS.subagent}</span>;
  if (mode === "training") return <span className="tpl-badge tpl-badge--learning">{TERMS.training}</span>;
  return null;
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
  // A step handed over (stuck, outside page) keeps its own first line: it says which step it is.
  const own = data.kind === "OTHER" ? data.instructions[0] : undefined;
  const save = (e: FormEvent) => {
    e.preventDefault();
    onAction({ type: "gate_input_save", runId: data.runId, stepNo: data.stepNo, value });
  };
  return (
    <div data-turn={data.runId}>
      <Shell
        title={`${TERMS.gate}: ${CHECKPOINT_WORD[data.kind]}`}
        tone="wait"
        actions={
          <>
            <Btn primary onClick={() => onAction({ type: "continue", runId: data.runId })}>{words.button}</Btn>
            <Btn onClick={() => onAction({ type: "focus_tab", runId: data.runId })}>go to tab</Btn>
          </>
        }
      >
        <p className="tpl-wrap">
          {own && <>{own} </>}
          {words.line}
        </p>
        <p className="note">I do not see what you type. Nothing is recorded during this step.</p>
        {data.needsInput && (
          <form className="field" onSubmit={save}>
            <label htmlFor={inputId}>{data.needsInput.label}</label>
            <div className="btns">
              <input
                id={inputId}
                className="input"
                value={value}
                maxLength={200}
                pattern={data.needsInput.pattern}
                required
                onChange={(e) => setValue(e.target.value)}
              />
              <Btn type="submit">save</Btn>
            </div>
          </form>
        )}
      </Shell>
    </div>
  );
}

// ---- 3.7 field_review ----
const SOURCE_WORD = { upload: "session, file", you: "session, you", ai_ask: "you, in chat" } as const;

export function FieldReview({ data, onAction }: RendererProps<FieldReviewData>) {
  const f = data.facts;
  const filled = f ? data.fields.filter((x) => f.values[x.key]?.valueMasked).length : 0;
  const allOk = !!f && data.fields.every((x) => f.values[x.key]?.check.ok);
  return (
    <Shell
      title={`check fields, then you submit: ${data.section}`}
      tone="wait"
      actions={
        <Btn primary disabled={!allOk} onClick={() => onAction({ type: "field_review_confirm", runId: data.runId })}>
          all correct, i will submit
        </Btn>
      }
    >
      <p className="small muted">Values come from this {TERMS.session} and are shown only to you. The AI never saw them.</p>
      {f ? (
        <>
          <span className={`readout${filled === data.fields.length ? " live" : " wait"}`}>
            {f.runLabel}, {filled} of {data.fields.length} filled
          </span>
          <div className="well tablebox">
            <table>
              <caption className="tpl-sr-only">fields in {data.section}</caption>
              <thead>
                <tr>
                  <th scope="col">field</th>
                  <th scope="col">value</th>
                  <th scope="col">source</th>
                  <th scope="col">check</th>
                  <th scope="col" className="act">
                    <span className="tpl-sr-only">actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.fields.map((x) => {
                  const v = f.values[x.key];
                  return (
                    <tr key={x.key}>
                      <th scope="row">{x.label}</th>
                      <td>{v?.valueMasked ?? <span className="muted">empty</span>}</td>
                      <td className="readout">
                        {v ? (v.sourceNote ? `${TERMS.session}, ${v.sourceNote}` : SOURCE_WORD[v.source]) : ""}
                      </td>
                      <td>
                        {v ? (
                          <StateWord icon={v.check.ok ? CircleCheck : TriangleAlert} word={v.check.word} tone={v.check.ok ? "live" : "err"} />
                        ) : (
                          <StateWord icon={TriangleAlert} word="missing" tone="wait" />
                        )}
                      </td>
                      <td className="act">
                        <div className="btns tpl-nowrap">
                          {v?.valueMasked && (
                            <Btn label={`show value of ${x.label}`} onClick={() => onAction({ type: "vault_reveal", runId: data.runId, key: x.key })}>
                              show
                            </Btn>
                          )}
                          <Btn label={`edit ${x.label}`} onClick={() => onAction({ type: "field_edit", runId: data.runId, key: x.key })}>
                            edit
                          </Btn>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <Pending what="fields" />
      )}
    </Shell>
  );
}

// ---- 3.8 rule_confirm ----
export function RuleConfirm({ data, onAction }: RendererProps<RuleConfirmData>) {
  const p = VERDICT[data.proposal];
  const save = (verdict: RuleVerdict) =>
    onAction({ type: "rule_save", domain: data.domain, action: data.action, verdict, runId: data.runId });
  // A3: the rule of this card is saved already (this card or another): the buttons are off, no error.
  const saved = data.facts?.existingRules.find((r) => r.action === data.action || r.action === "*");
  // A5: what "allow" does next depends on what waits for this site.
  const next = data.runId ? `after “allow”, the run opens ${data.domain} and goes on by itself.`
    : data.held ? `after “allow”, training opens ${data.domain} and starts.`
    : `your choice is saved for ${data.domain}.`;
  return (
    <Shell
      title={`New action on ${data.domain}`}
      tone="wait"
      actions={
        <>
          <Btn primary disabled={!!saved} onClick={() => save("allow")}>yes, allow always</Btn>
          <Btn disabled={!!saved} onClick={() => save("human")}>you do it each time</Btn>
          <Btn disabled={!!saved} onClick={() => save("stop")}>stop</Btn>
        </>
      }
    >
      <p>“{data.action}”</p>
      <div className="line">
        <span className="small muted">AI proposes:</span>
        <StateWord {...p} />
      </div>
      <p className="small">Why: {data.reason}</p>
      <p className="small">{saved ? `Saved: ${VERDICT[saved.verdict].word} on ${data.domain}.` : `Next: ${next}`}</p>
      {data.sources.length > 0 && (
        <ul className="tpl-list">
          {data.sources.map((s, i) => (
            <li key={i}>
              <a className="link small" href={s.url} target="_blank" rel="noopener noreferrer nofollow">
                {s.title}
                <span className="tpl-sr-only"> (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {data.facts && (
        <span className="readout">
          {data.facts.existingRules.length > 0
            ? `saved on this site: ${data.facts.existingRules.map((r) => `${r.action} ${VERDICT[r.verdict].word}`).join(", ")}`
            : "no saved rules on this site"}
          {data.facts.lastCheckedAt && `, terms read ${fmtDateTime(data.facts.lastCheckedAt)}`}
        </span>
      )}
      <p className="note">Login, captcha, OTP, Aadhaar, DSC, EVC, payment and final submit are always yours.</p>
    </Shell>
  );
}

// ---- 3.10 result ----
export function Result({ data, onAction }: RendererProps<ResultData>) {
  const f = data.facts;
  const state = f ? RUN_STATE[f.status] : RUN_STATE.done;
  const byMethod = f
    ? Object.entries(f.stepsByMethod)
        .filter(([, n]) => n > 0)
        .map(([m, n]) => `${n} ${methodWord(m as StepMethod)}`)
    : [];
  const steps = f ? Object.values(f.stepsByMethod).reduce((a, b) => a + b, 0) : 0;
  return (
    <Shell
      title={f ? f.title : TERMS.run}
      actions={
        <>
          <Btn onClick={() => onAction({ type: "open_run", runId: data.runId })}>open {TERMS.run}</Btn>
          <Btn onClick={() => onAction({ type: "run_again", runId: data.runId })}>{TERMS.run} again</Btn>
        </>
      }
    >
      <div className="line">
        <StateWord {...state} />
        {f && <span className="readout">{fmtDuration(f.durationSec)}</span>}
      </div>
      <p>{data.summary}</p>
      {f?.agent && <p className="small muted">{DECK_TERMS.savedUnder(f.agent)}</p>}
      {data.save && <SaveBox save={data.save} onAction={onAction} />}
      {f ? (
        <>
          <dl className="kv">
            {data.refLabel && f.refValue && (
              <>
                <dt>{data.refLabel}</dt>
                <dd>
                  <span className="readout">{f.refValue}</span>
                </dd>
              </>
            )}
            <dt>steps</dt>
            <dd>
              <span className="readout">
                {steps}
                {byMethod.length > 0 && `: ${byMethod.join(", ")}`}, {fmtTokens(f.tokens)}
              </span>
            </dd>
          </dl>
          {f.evidence.length > 0 && (
            <div className="well tablebox">
              <table>
                <caption className="tpl-sr-only">evidence</caption>
                <thead>
                  <tr>
                    <th scope="col">kind</th>
                    <th scope="col">name</th>
                    <th scope="col" className="num">size</th>
                    <th scope="col" className="act">
                      <span className="tpl-sr-only">action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {f.evidence.map((e) => (
                    <tr key={e.id}>
                      <th scope="row">{e.kind}</th>
                      <td>{e.label}</td>
                      <td className="num readout">{fmtBytes(e.sizeBytes)}</td>
                      <td className="act">
                        <Btn label={`open ${e.label}`} onClick={() => onAction({ type: "open_evidence", evidenceId: e.id })}>
                          open
                        </Btn>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <Pending what="details" />
      )}
      <RunThumbs runId={data.runId} onAction={onAction} />
    </Shell>
  );
}

/** loop 9.6: the learning run's draft is saved from its result card: name field + [Save] (saves and signs, loop 4.2). */
function SaveBox({ save, onAction }: { save: NonNullable<ResultData["save"]>; onAction: RendererProps<ResultData>["onAction"] }) {
  const [name, setName] = useState(save.name);
  const id = useId();
  const ok = name.trim().length >= 2;
  return (
    <div className="field">
      <label htmlFor={id}>{TERMS.subagent} name</label>
      <input id={id} className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} aria-invalid={!ok} />
      <Btn
        primary
        disabled={!ok}
        onClick={() =>
          onAction({ type: "subagent_save", draftSkillId: save.draftSkillId, name: name.trim(), place: { kind: "agent", agentId: save.agentId } })
        }
      >
        {TERMS.saveSubagent}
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
export function ErrorTemplate({ data, onAction }: RendererProps<ErrorData>) {
  const f = data.facts;
  const where = f?.runLabel
    ? `${f.runLabel} ${f.paused ? "paused" : f.stopped ? "stopped" : "failed"}${f.stepNo ? ` at step ${f.stepNo}` : ""}${f.stepTitle ? `, ${f.stepTitle}` : ""}`
    : "failed";
  const runId = data.runId;
  // M4 W2: at most one primary button: the key fix, else resume, else try again.
  const main = data.code === "KEY_FAILED" ? "key" : runId && f?.paused ? "open" : "retry";
  return (
    <Shell
      title={where}
      tone={f?.stopped ? "err" : undefined}
      actions={
        <>
          {data.code === "KEY_FAILED" && <Btn primary onClick={() => onAction({ type: "open_settings", page: "keys" })}>fix key</Btn>}
          {data.code === "RULE_STOP" && <Btn onClick={() => onAction({ type: "open_settings", page: "rules" })}>open site rules</Btn>}
          {runId && f?.paused && <Btn primary={main === "open"} onClick={() => onAction({ type: "open_run", runId })}>open run to resume</Btn>}
          {runId && data.canRetry && !f?.paused && (
            <Btn primary={main === "retry"} onClick={() => onAction({ type: "run_retry", runId, fromStep: f?.stepNo ?? undefined })}>
              try again
            </Btn>
          )}
          {runId && <Btn onClick={() => onAction({ type: "edit_steps", runId, stepNo: f?.stepNo ?? undefined })}>edit steps</Btn>}
          {runId && <Btn onClick={() => onAction({ type: "take_over", runId })}>take over</Btn>}
        </>
      }
    >
      {f?.paused
        ? <StateWord icon={CircleX} word={`paused${data.code === "UNKNOWN" ? "" : `, ${data.code.toLowerCase().replaceAll("_", " ")}`}`} tone="wait" />
        : <StateWord icon={CircleX} word={`${TERMS.stateLabel.blocked}, ${data.code.toLowerCase().replaceAll("_", " ")}`} tone="err" />}
      <p>{data.message}</p>
      {f && (
        <span className="readout">
          {fmtDateTime(f.at)}
          {f.retryCount > 0 && `, tried ${f.retryCount} times`}
        </span>
      )}
    </Shell>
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
    case "pan": return ok(zPan) ? null : "Use 10 characters, like ABCDE1234F.";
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
      },
      { files },
    );
  };

  const count = data.items.length;
  return (
    <Shell
      title={pick ? pick.label : `I need ${count} ${count === 1 ? "value" : "values"} for this ${TERMS.session}${data.facts?.runLabel ? ` (${data.facts.runLabel})` : ""}`}
    >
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
      {formItems.length > 0 && (
      <form noValidate onSubmit={submit} className="tpl-form">
        <div className="formrow">
          {formItems.map((it, i) => {
            const id = `${base}-${i}`;
            const errId = `${id}-err`;
            const err = tried ? errors[it.key] : null;
            const common = {
              id,
              "aria-invalid": err ? true : undefined,
              "aria-describedby": err ? errId : undefined,
            } as const;
            return (
              <div className="field" key={it.key}>
                <label htmlFor={id}>{it.label}</label>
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
                    type={it.type === "date" ? "date" : it.type === "email" ? "email" : it.type === "phone" ? "tel" : "text"}
                    autoComplete="off"
                    maxLength={500}
                    value={values[it.key] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [it.key]: e.target.value }))}
                  />
                )}
                {err && (
                  <p id={errId} className="errline">
                    {err}
                  </p>
                )}
              </div>
            );
          })}
        </div>
        {!pick && <p className="note">Saved in this {TERMS.session} only. The AI sees the field names, never the values.</p>}
        {tried && !valid && (
          <p className="errline" role="alert">
            Some values need a fix.
          </p>
        )}
        <div className="btns">
          <Btn primary={!pick} type="submit">
            {pick ? "use this site" : "save and continue"}
          </Btn>
        </div>
      </form>
      )}
    </Shell>
  );
}
