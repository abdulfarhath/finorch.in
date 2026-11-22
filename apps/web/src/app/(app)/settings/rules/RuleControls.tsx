"use client";

import { useState } from "react";
import { RULES_TERMS as T, type RuleVerdict } from "@orchesh/shared";
import { changeVerdict, confirmProposal, removeRule, type RuleResult } from "./rules-actions";

const VERDICTS: RuleVerdict[] = ["allow", "human", "stop"];

function useRun() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<RuleResult | null>(null);
  async function run(fn: () => Promise<RuleResult>): Promise<boolean> {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      setMsg(r);
      return r.ok;
    } catch {
      setMsg({ ok: false, message: "Something went wrong. Try again." });
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, msg, run };
}

const Msg = ({ msg }: { msg: RuleResult | null }) => (
  <span role="status" aria-live="polite" className={msg?.ok ? "note" : "errline"}>{msg?.message}</span>
);

/** Buttons of a waiting proposal: allow (the primary one when the AI proposed allow), human, stop. */
export function ProposalActions({ ruleId, domain, proposed, govFixed }: { ruleId: string; domain: string; proposed: RuleVerdict; govFixed: boolean }) {
  const { busy, msg, run } = useRun();
  const label: Record<RuleVerdict, string> = { allow: T.allowSave, human: T.human, stop: T.stop };
  // A government host can only be confirmed as "you do it" while the owner switch is off.
  const options = govFixed ? (["human"] as RuleVerdict[]) : VERDICTS;
  return (
    <div className="btns">
      {options.map((v) => (
        <button
          key={v}
          type="button"
          disabled={busy}
          className={`btn ${v === proposed || govFixed ? "btn--primary" : "btn--secondary btn--sm"}`}
          aria-label={T.setTo(T.verdict[v], domain)}
          onClick={() => run(() => confirmProposal({ ruleId, verdict: v }))}
        >
          {govFixed ? T.verdict.human : label[v]}
        </button>
      ))}
      <Msg msg={msg} />
    </div>
  );
}

/** Row controls of a rule: set the verdict, remove with one confirm step. `locked` = a government host (fixed). */
export function RowActions({ ruleId, domain, verdict, confirmed, locked }: {
  ruleId: string; domain: string; verdict: RuleVerdict; confirmed: boolean; locked: boolean;
}) {
  const { busy, msg, run } = useRun();
  const [ask, setAsk] = useState(false);
  return (
    <div className="btns">
      {confirmed && !locked && (
        <span className="seg" role="group" aria-label={T.cols.change}>
          {VERDICTS.map((v) => (
            <button
              key={v}
              type="button"
              disabled={busy}
              aria-pressed={v === verdict}
              aria-label={T.setTo(T.verdict[v], domain)}
              onClick={() => v !== verdict && run(() => changeVerdict({ ruleId, verdict: v }))}
            >
              {v === "human" ? T.human : T.verdict[v]}
            </button>
          ))}
        </span>
      )}
      {ask ? (
        <span role="group" aria-label={T.removeAsk(domain)}>
          <button type="button" className="btn btn--primary btn--sm" autoFocus disabled={busy}
            onClick={() => run(() => removeRule(ruleId)).then(() => setAsk(false))}>
            {T.removeYes}
          </button>{" "}
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setAsk(false)}>{T.cancel}</button>
        </span>
      ) : (
        <button type="button" className="btn btn--secondary btn--sm" disabled={busy}
          aria-label={`${T.remove} ${domain}`} onClick={() => setAsk(true)}>
          {T.remove}
        </button>
      )}
      <Msg msg={msg} />
    </div>
  );
}
