"use client";
/** @jsxRuntime automatic */

/**
 * Panel spec 3 + 4: the approval card and the draft card (code-built `text` cards with `data.approval` / `data.draft`). An open
 * card shows its buttons; any other state shows one line in place of them (the server changes the state in place). The draft's
 * Send carries the words AS SHOWN in the boxes and one press id per card (made once, kept for a retry of the same press).
 */
import { useId, useRef, useState } from "react";
import type { ApprovalPart, DraftPart } from "../gate-card-schemas";
import type { TextData } from "../schemas";
import { Btn, type RendererProps } from "../ui";
import { TextWithMemory } from "./memory";
import { WhereCard } from "./where-card";
import { GATE_CARD_TERMS, stateLine } from "../../../lib/engine/gate-cards";

/** The registry's text renderer: an approval or draft card, else the plain text card as before. */
export function TextCard({ data, onAction }: RendererProps<TextData>) {
  if (data.where) return <WhereCard data={data} onAction={onAction} />; // D-startcard1: the chat-start card
  if (data.draft) return <DraftCard data={data} draft={data.draft} onAction={onAction} />;
  if (data.approval) return <ApprovalCard data={data} approval={data.approval} onAction={onAction} />;
  return <TextWithMemory data={data} onAction={onAction} />;
}

function ApprovalCard({ data, approval: a, onAction }: RendererProps<TextData> & { approval: ApprovalPart }) {
  const id = useId();
  const [sent, setSent] = useState(false);
  const open = a.state === "open";
  const yes = data.buttons?.find((b) => b.action.type === "approve_click");
  const no = data.buttons?.find((b) => b.action.type === "reject_click");
  if (a.kind !== "SUBMIT") return <UserStepCard data={data} approval={a} onAction={onAction} />;
  return (
    <article className="well card tpl-gate" aria-labelledby={id} data-state={a.state}>
      <h3 id={id} className="tpl-title">{a.head}</h3>
      <ul className="tpl-list tpl-gate__facts">
        {a.facts.map((f, i) => <li key={i}>{f}</li>)}
      </ul>
      {open ? (
        <div className="btns tpl-acts">
          {a.kind === "SUBMIT" && a.act && yes && (
            <Btn primary disabled={sent} onClick={() => { setSent(true); onAction(yes.action); }}>{a.act}</Btn>
          )}
          {no && <Btn disabled={sent} onClick={() => { setSent(true); onAction({ type: "reject_click", runId: a.runId, gateId: a.gateId }); }}>{GATE_CARD_TERMS.notNow}</Btn>}
        </div>
      ) : (
        <p className="note" role="status">{stateLine({ approval: a }, a.state)}</p>
      )}
    </article>
  );
}

/**
 * Owner 15 Dec 2026 ("Switch it on"): a PAYMENT / DSC / EVC card. The step is the user's: open = [Take control] [Not now]; once the
 * user has the tab = the line and [Hand back]; any other state = its line only. No button here ever pays, signs or verifies.
 */
function UserStepCard({ data, approval: a, onAction }: RendererProps<TextData> & { approval: ApprovalPart }) {
  const id = useId();
  const [sent, setSent] = useState<string | null>(null);
  // D-cloudrun7: a DSC card in the live browser offers the user's own Chrome in place of Take control.
  const take = data.buttons?.find((b) => b.action.type === "gate_take_control" || b.action.type === "gate_use_my_chrome");
  const back = data.buttons?.find((b) => b.action.type === "gate_hand_back");
  const no = data.buttons?.find((b) => b.action.type === "reject_click");
  const press = (key: string, action: NonNullable<typeof take>["action"]) => { setSent(`${a.state}:${key}`); onAction(action); };
  const busy = sent === `${a.state}:take` || sent === `${a.state}:no` || sent === `${a.state}:back`;
  const line = a.state === "open" ? "" : stateLine({ approval: a }, a.state);
  return (
    <article className="well card tpl-gate" aria-labelledby={id} data-state={a.state} data-kind={a.kind}>
      <h3 id={id} className="tpl-title">{a.head}</h3>
      <ul className="tpl-list tpl-gate__facts">
        {a.facts.map((f, i) => <li key={i}>{f}</li>)}
      </ul>
      {line && <p className="note" role="status">{line}</p>}
      {a.state === "open" && (take || no) && (
        <div className="btns tpl-acts">
          {take && <Btn primary disabled={busy} onClick={() => press("take", take.action)}>{take.action.type === "gate_use_my_chrome" ? GATE_CARD_TERMS.useMyChrome : GATE_CARD_TERMS.takeControl}</Btn>}
          {no && <Btn disabled={busy} onClick={() => press("no", no.action)}>{GATE_CARD_TERMS.notNow}</Btn>}
        </div>
      )}
      {a.state === "pressed" && back && (
        <div className="btns tpl-acts">
          <Btn primary disabled={busy} onClick={() => press("back", back.action)}>{GATE_CARD_TERMS.handBack}</Btn>
        </div>
      )}
    </article>
  );
}

const pressIdOf = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

function DraftCard({ data, draft: d, onAction }: RendererProps<TextData> & { draft: DraftPart }) {
  const id = useId();
  const bodyId = useId();
  const subjectId = useId();
  const [body, setBody] = useState(d.body);
  const [subject, setSubject] = useState(d.subject ?? "");
  const [sent, setSent] = useState(false);
  // One press id per card: a second press (or a resend of the same request) is the same press; the server sends once.
  const press = useRef<string | null>(null);
  const send = data.buttons?.find((b) => b.action.type === "draft_send");
  return (
    <article className="well card tpl-gate tpl-draft" aria-labelledby={id} data-state={d.state}>
      <h3 id={id} className="tpl-title">{`Message on ${d.app}`}</h3>
      <p className="tpl-wrap"><strong>To:</strong> {d.to || "the open chat"}</p>
      {d.subject !== undefined && (
        <p className="tpl-wrap">
          <label htmlFor={subjectId}><strong>Subject:</strong></label>{" "}
          {d.state === "open" ? <input id={subjectId} className="input" value={subject} maxLength={300} onChange={(e) => setSubject(e.target.value)} /> : <span>{d.subject}</span>}
        </p>
      )}
      <label htmlFor={bodyId} className="sr-only">Message</label>
      {d.state === "open" ? (
        <textarea id={bodyId} className="input tpl-draft__body" value={body} maxLength={4096} rows={Math.min(10, Math.max(3, body.split("\n").length + 1))} onChange={(e) => setBody(e.target.value)} />
      ) : (
        <p id={bodyId} className="tpl-wrap tpl-draft__body">{d.body}</p>
      )}
      {d.state === "open" && send ? (
        <div className="btns tpl-acts">
          <Btn
            primary
            disabled={sent || !body.trim()}
            onClick={() => {
              press.current ??= pressIdOf();
              setSent(true);
              onAction({
                type: "draft_send", runId: d.runId, gateId: d.gateId, pageSig: d.pageSig, pressId: press.current, body,
                ...(d.subject !== undefined ? { subject } : {}),
              });
            }}
          >
            {GATE_CARD_TERMS.send}
          </Btn>
          <Btn disabled={sent} onClick={() => { setSent(true); onAction({ type: "reject_click", runId: d.runId, gateId: d.gateId }); }}>{GATE_CARD_TERMS.notNow}</Btn>
        </div>
      ) : d.state !== "open" ? (
        <p className="note" role="status">{stateLine({ draft: d }, d.state, d.note)}</p>
      ) : null}
    </article>
  );
}
