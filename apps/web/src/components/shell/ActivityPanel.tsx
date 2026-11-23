"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { SHELL_TERMS as T } from "@orchesh/shared";
import { Avatar } from "@/components/Avatar";
import type { OnMissionItem, PendingRule, ShellData, YourTurnItem } from "@/lib/shell-data";
import { answerRule } from "./actions";

/** 1240000 -> { value: "1.24", unit: "m" }. */
export function tokens(n: number): { value: string; unit: "" | "k" | "m" } {
  if (n >= 1_000_000) return { value: (n / 1_000_000).toFixed(2), unit: "m" };
  if (n >= 1_000) return { value: (n / 1_000).toFixed(1), unit: "k" };
  return { value: String(n), unit: "" };
}
const tokText = (n: number) => {
  const t = tokens(n);
  return `${t.value}${t.unit}`;
};

function YourTurnRow({ item }: { item: YourTurnItem }) {
  if (item.ask) {
    // A run waiting for a value is answered in its chat (the card is scrolled into view and focused there).
    const title = T.askTitle(item.runNo);
    return (
      <li>
        <Avatar role="soldier" who={item.who} state="waiting" size={48} decorative />
        <div className="row-text">
          <span className="row-title">{title}</span>
          <span className="readout">{T.runReadout(item.runNo, item.soldierName)}</span>
        </div>
        <Link className="btn btn--secondary btn--sm" href={`/chat?session=${item.sessionId}`} aria-label={`${T.answer}: ${title}`}>
          {T.answer}
        </Link>
      </li>
    );
  }
  const review = item.status === "ready_to_submit" || item.gate === "SUBMIT";
  const title = item.gate ? T.gateTitle[item.gate] : T.waitTitle[item.status as keyof typeof T.waitTitle] ?? T.waitTitle.waiting_human;
  return (
    <li>
      <Avatar role="soldier" who={item.who} state="waiting" size={48} decorative />
      <div className="row-text">
        <span className="row-title">{title}</span>
        <span className="readout">{T.runReadout(item.runNo, item.soldierName)}</span>
      </div>
      <Link
        className="btn btn--secondary btn--sm"
        href={`/runs/${item.runId}`}
        aria-label={`${review ? T.review : T.openRun}: ${title}, ${T.runReadout(item.runNo, item.soldierName)}`}
      >
        {review ? T.review : T.openRun}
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

function MissionRow({ item }: { item: OnMissionItem }) {
  const method = item.method ? T.stepMethod[item.method] : undefined;
  const pct = item.stepsTotal ? Math.min(100, Math.round((item.stepsDone / item.stepsTotal) * 100)) : undefined;
  return (
    <li>
      <Avatar role="soldier" who={item.who} state="working" size={48} decorative />
      <div className="row-text">
        <Link className="row-title shell-rowlink" href={`/runs/${item.runId}`}>{item.soldierName}</Link>
        {pct !== undefined && (
          <div className="track" role="progressbar" aria-label={item.soldierName} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="fill" style={{ width: `${pct}%` }} />
          </div>
        )}
        <span className="readout">{T.stepReadout(item.stepsDone, item.stepsTotal, method, tokText(item.tokens))}</span>
      </div>
    </li>
  );
}

/** Right panel (Main.html): your turn, on mission, tokens this month. */
export function ActivityPanel({ data }: { data: ShellData }) {
  const open = data.yourTurn.length + data.pendingRules.length;
  const month = tokens(data.tokensThisMonth);
  return (
    <aside className="aside shell-aside" aria-label={T.asideLabel}>
      <section className="panel" aria-labelledby="panel-your-turn">
        <div className="section-head">
          <h2 id="panel-your-turn">{T.yourTurn}</h2>
          {open > 0 && <span className="readout wait">{T.open(open)}</span>}
        </div>
        {open === 0 ? (
          <p className="note">{T.noneYourTurn}</p>
        ) : (
          <ul className="well rows">
            {data.yourTurn.map((i) => <YourTurnRow key={i.runId} item={i} />)}
            {data.pendingRules.map((r) => <RuleRow key={r.id} rule={r} />)}
          </ul>
        )}
      </section>
      <section className="panel" aria-labelledby="panel-on-mission">
        <div className="section-head">
          <h2 id="panel-on-mission">{T.onMission}</h2>
          {data.onMission.length > 0 && <span className="readout live">{T.live(data.onMission.length)}</span>}
        </div>
        {data.onMission.length === 0 ? (
          <p className="note">{T.noneOnMission}</p>
        ) : (
          <ul className="well rows">
            {data.onMission.map((i) => <MissionRow key={i.runId} item={i} />)}
          </ul>
        )}
      </section>
      <div className="figure">
        <span className="small muted">{T.tokensThisMonth}</span>
        <span>
          <span className="value">{month.value}</span> <span className="readout">{T.tokUnit(month.unit)}</span>
        </span>
      </div>
    </aside>
  );
}
