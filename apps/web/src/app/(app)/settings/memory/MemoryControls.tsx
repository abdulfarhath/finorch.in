"use client";

import { useState } from "react";
import { forgetAllRules, forgetRule, type MemoryResult } from "./memory-actions";

function useRun() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<MemoryResult | null>(null);
  async function run(fn: () => Promise<MemoryResult>) {
    setBusy(true);
    setMsg(null);
    try {
      setMsg(await fn());
    } catch {
      setMsg({ ok: false, message: "Something went wrong. Try again." });
    } finally {
      setBusy(false);
    }
  }
  return { busy, msg, run };
}

const Msg = ({ msg }: { msg: MemoryResult | null }) => (
  <span role="status" aria-live="polite" className={msg?.ok ? "note" : "errline"}>{msg?.message}</span>
);

/** Delete one rule (one click: the rule is the user's own words, easy to teach again). */
export function ForgetOne({ id, text }: { id: string; text: string }) {
  const { busy, msg, run } = useRun();
  return (
    <div className="btns">
      <button type="button" className="btn btn--secondary btn--sm" disabled={busy} aria-label={`Forget: ${text}`} onClick={() => run(() => forgetRule(id))}>
        forget
      </button>
      <Msg msg={msg} />
    </div>
  );
}

/** "forget all", with one confirm step. */
export function ForgetAll() {
  const { busy, msg, run } = useRun();
  const [ask, setAsk] = useState(false);
  return (
    <div className="btns">
      {ask ? (
        <span role="group" aria-label="Forget every rule?">
          <button type="button" className="btn btn--primary btn--sm" autoFocus disabled={busy}
            onClick={() => run(forgetAllRules).then(() => setAsk(false))}>
            yes, forget all
          </button>{" "}
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setAsk(false)}>cancel</button>
        </span>
      ) : (
        <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => setAsk(true)}>forget all</button>
      )}
      <Msg msg={msg} />
    </div>
  );
}
