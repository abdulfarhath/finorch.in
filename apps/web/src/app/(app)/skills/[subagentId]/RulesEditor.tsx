"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ENUMS, RULE_ROLES, RULES_MAX, SKILL_RULES_TERMS as T, type SkillRules } from "@orchesh/shared";
import { saveRulesAction } from "./rules-actions";

type Row = { text: string; role: string; state: string; outcome: string };
const HIDDEN = { position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" } as const;
const blank = (): Row => ({ text: "", role: "", state: "", outcome: "" });
const fromRules = (r: SkillRules | undefined) => ({
  failure: (r?.failure ?? []).map((x): Row => ({ text: x.when.text, role: x.when.role ?? "", state: x.when.state ?? "", outcome: x.outcome })),
  check: (r?.check ?? []).map((x): Row => ({ text: x.expect.text, role: x.expect.role ?? "", state: x.expect.state ?? "", outcome: "" })),
});
const clean = (r: Row) => ({ text: r.text, ...(r.role ? { role: r.role } : {}), ...(r.state ? { state: r.state } : {}) });

/** Rules section of the skill page: edit the owner's stop rules and end checks, one [save rules] button (new signed copy). */
export function RulesEditor({ subagentId, rules }: { subagentId: string; rules?: SkillRules }) {
  const router = useRouter();
  const [rows, setRows] = useState(() => fromRules(rules));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const edit = (k: "failure" | "check", i: number, patch: Partial<Row>) => {
    setMsg(null);
    setRows((s) => ({ ...s, [k]: s[k].map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  };
  const add = (k: "failure" | "check") => { setMsg(null); setRows((s) => ({ ...s, [k]: [...s[k], blank()] })); };
  const del = (k: "failure" | "check", i: number) => { setMsg(null); setRows((s) => ({ ...s, [k]: s[k].filter((_, j) => j !== i) })); };

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await saveRulesAction({
        subagentId,
        rows: { failure: rows.failure.map((x) => ({ ...clean(x), outcome: x.outcome })), check: rows.check.map(clean) },
      });
      if (r.version) { setMsg({ ok: true, text: T.saved(r.version) }); router.refresh(); } else setMsg({ ok: false, text: r.error ?? T.failed });
    } catch {
      setMsg({ ok: false, text: T.failed });
    } finally {
      setBusy(false);
    }
  }

  const kindSelects = (k: "failure" | "check", i: number, r: Row) => {
    const kind = k === "failure" ? T.kindFailure : T.kindCheck;
    return (
      <>
        <select aria-label={T.role(kind, i + 1)} value={r.role} onChange={(e) => edit(k, i, { role: e.target.value })}>
          <option value="">{T.anyRole}</option>
          {RULE_ROLES.map((x) => <option key={x} value={x}>{T.roleWords[x] ?? x}</option>)}
        </select>
        <select aria-label={T.state(kind, i + 1)} value={r.state} onChange={(e) => edit(k, i, { state: e.target.value })}>
          <option value="">{T.anyState}</option>
          {ENUMS.fieldState.map((x) => <option key={x} value={x}>{T.stateWords[x] ?? x}</option>)}
        </select>
      </>
    );
  };

  return (
    <>
      <p className="note">{T.note}</p>
      <h3 className="readout">{T.failureTitle}</h3>
      <p className="muted small">{T.failureNote}</p>
      {rows.failure.length === 0 && <p className="muted small">{T.none}</p>}
      <ul className="well rows">
        {rows.failure.map((r, i) => (
          <li key={i}>
            <div className="row-text">
              <input type="text" maxLength={120} aria-label={T.text(T.kindFailure, i + 1)} placeholder={T.textFailure} value={r.text} onChange={(e) => edit("failure", i, { text: e.target.value })} />
              {kindSelects("failure", i, r)}
              <input type="text" maxLength={60} aria-label={T.outcome(i + 1)} placeholder={T.outcomeLabel} value={r.outcome} onChange={(e) => edit("failure", i, { outcome: e.target.value })} />
            </div>
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => del("failure", i)} aria-label={T.remove(i + 1, T.kindFailure)}>×</button>
          </li>
        ))}
      </ul>
      {rows.failure.length < RULES_MAX && <button type="button" className="btn btn--secondary btn--sm" onClick={() => add("failure")}>{T.addFailure}</button>}

      <h3 className="readout">{T.checkTitle}</h3>
      <p className="muted small">{T.checkNote}</p>
      {rows.check.length === 0 && <p className="muted small">{T.none}</p>}
      <ul className="well rows">
        {rows.check.map((r, i) => (
          <li key={i}>
            <div className="row-text">
              <input type="text" maxLength={120} aria-label={T.text(T.kindCheck, i + 1)} placeholder={T.textCheck} value={r.text} onChange={(e) => edit("check", i, { text: e.target.value })} />
              {kindSelects("check", i, r)}
            </div>
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => del("check", i)} aria-label={T.remove(i + 1, T.kindCheck)}>×</button>
          </li>
        ))}
      </ul>
      {rows.check.length < RULES_MAX && <button type="button" className="btn btn--secondary btn--sm" onClick={() => add("check")}>{T.addCheck}</button>}

      <div className="btns">
        <button type="button" className="btn" disabled={busy} onClick={save}>{busy ? T.saving : T.save}</button>
      </div>
      {/* Always mounted: a screen reader announces the text when it changes (role=status is polite). */}
      <p className={msg ? (msg.ok ? "readout live" : "errline") : undefined} style={msg ? undefined : HIDDEN} role="status" aria-live="polite">{msg?.text ?? ""}</p>
    </>
  );
}
