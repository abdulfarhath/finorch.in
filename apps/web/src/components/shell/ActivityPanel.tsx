"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { SHELL_TERMS as T } from "@orchesh/shared";
import { Avatar } from "@/components/Avatar";
import type { OnMissionItem, PendingRule, ShellData, YourTurnItem } from "@/lib/shell-data";
import { answerRule } from "./actions";
import { tokens } from "./shell-rules";

function YourTurnRow({ item }: { item: YourTurnItem }) {
  if (item.ask) {
    // A run waiting for a value is answered in its chat (the card is scrolled into view and focused there).
    const title = T.askTitle(item.runName);
    return (
      <li>
        <Avatar role="subagent" palette={item.who} size={32} decorative />
        <div className="row-text">
          <span className="row-title">{title}</span>
          <span className="readout">{T.runReadout(item.runName, item.subagentName)}</span>
        </div>
        <Link className="btn btn--secondary btn--sm" href="/" aria-label={`${T.answer}: ${title}`}>
          {T.answer}
        </Link>
      </li>
    );
  }
  const review = item.status === "ready_to_submit" || item.gate === "SUBMIT";
  // A gate or a stuck / outside-page step has its your_turn card in the chat; a pause or field review has none.
  // shortcut: the link opens Home (the newest chat); a card in an older chat is not found there — upgrade: open the run's own chat by id
  const inChat = item.status === "waiting_human";
  const word = inChat ? T.goToCard : review ? T.review : T.openRun;
  const title = item.gate ? T.gateTitle[item.gate] : T.waitTitle[item.status as keyof typeof T.waitTitle] ?? T.waitTitle.waiting_human;
  return (
    <li>
      <Avatar role="subagent" palette={item.who} size={32} decorative />
      <div className="row-text">
        <span className="row-title">{title}</span>
        <span className="readout">{T.runReadout(item.runName, item.subagentName)}</span>
      </div>
      {/* M5 C4: the card with the one named button sits in the chat; the row goes to it. Pause and field review stay on the run page. */}
      <Link
        className="btn btn--secondary btn--sm"
        href={inChat ? `/#turn-${item.runId}` : `/runs/${item.runId}`}
        aria-label={`${word}: ${title}, ${T.runReadout(item.runName, item.subagentName)}`}
      >
        {word}
      </Link>
    </li>
  );
}

function RuleRow({ rule }: { rule: PendingRule }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const ask = T.ruleAsk(rule.domain, rule.action);
  const answer = (choice: "allow" | "deny") =>
    start(async () => {
      const res = await answerRule({ ruleId: rule.id, choice });
      setError(res.error ?? "");
    });
  return (
    <li className="ask">
      <div className="row-text">
        <span className="row-title">{ask}</span>
        <span className="small muted">{T.ruleNote(rule.proposed)}</span>
      </div>
      <div className="pair" role="group" aria-label={ask}>
        <button type="button" className="btn btn--secondary btn--sm" disabled={pending} onClick={() => answer("allow")}>
          {T.allow}
        </button>
        <button type="button" className="btn btn--secondary btn--sm" disabled={pending} onClick={() => answer("deny")}>
          {T.deny}
        </button>
      </div>
      <p className="errline" aria-live="polite">{error}</p>
    </li>
  );
}

/** A live run of another page: one line, opens the run. */
function LiveRow({ item }: { item: OnMissionItem }) {
  const t = tokens(item.tokens);
  const readout = T.stepReadout(item.stepsDone, item.stepsTotal, item.method && T.stepMethod[item.method], `${t.value}${t.unit}`);
  return (
    <li>
      <Link className="now-row" href={`/runs/${item.runId}`} aria-label={`${T.openRun}: ${T.runReadout(item.runName, item.subagentName)}, ${readout}`}>
        <span className="agent-dot is-working" aria-hidden="true" />
        <span className="one-line">{item.subagentName}</span>
        <span className="readout now-row-step">{readout}</span>
      </Link>
    </li>
  );
}

/**
 * Right panel, 280px (M4 W4, M2 U1/U2). Drawn by AppFrame only when something needs the user or a run is live.
 * Top: "now", with the slot `#panel-now` where the chat draws the pick of this order and its newest live line; while
 * the chat draws nothing there, the server's live runs show as one line each. Below: your turn, only when not empty.
 * "tokens this month" moved to Settings (limit section).
 */
export function ActivityPanel({ data, nowRef, localLive, wide }: {
  data: ShellData;
  nowRef: (el: HTMLDivElement | null) => void;
  /** The chat on this page draws its run into the slot (or inline on a narrow screen): no second line for it here. */
  localLive: boolean;
  /** Wide screen: the panel is a side column, so the slot is used. Narrow: the chat draws inline. */
  wide: boolean;
}) {
  const open = data.yourTurn.length + data.pendingRules.length;
  const others = localLive ? [] : data.onMission;
  const slot = localLive && wide;
  return (
    <aside className="aside shell-aside" aria-label={T.asideLabel}>
      {(slot || others.length > 0) && (
        <section className="panel" aria-labelledby="panel-now-h">
          <div className="section-head">
            <h2 id="panel-now-h">{T.now}</h2>
          </div>
          {slot && <div id="panel-now" ref={nowRef} />}
          {others.length > 0 && <ul className="now-rows">{others.map((i) => <LiveRow key={i.runId} item={i} />)}</ul>}
        </section>
      )}
      {open > 0 && (
        <section className="panel" aria-labelledby="panel-your-turn">
          <div className="section-head">
            <h2 id="panel-your-turn">{T.yourTurn}</h2>
            <span className="readout wait">{T.open(open)}</span>
          </div>
          <ul className="well rows">
            {data.yourTurn.map((i) => <YourTurnRow key={i.runId} item={i} />)}
            {data.pendingRules.map((r) => <RuleRow key={r.id} rule={r} />)}
          </ul>
        </section>
      )}
    </aside>
  );
}
