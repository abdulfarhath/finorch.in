"use client";

import { useId, useState } from "react";
import { ArrowRight, ExternalLink, UserRound } from "lucide-react";
import { zLegality, zRuleVerdict, type RuleVerdict } from "@orchesh/shared";
import { Status, VERDICT } from "@/app/(app)/settings/Status";
import { Button } from "@/components/ui/button";
import type { OnAction } from "./actions";
import { CardShell } from "./CardShell";
import type { RuleConfirmCardData } from "./schema";

const CONFIDENCE_WORD: Record<NonNullable<RuleConfirmCardData["confidence"]>, string> = {
  [zLegality.shape.confidence.enum.low]: "Low",
  [zLegality.shape.confidence.enum.medium]: "Medium",
  [zLegality.shape.confidence.enum.high]: "High",
};

/**
 * Confirm the AI's legality proposal once (R9). Excerpts are quoted with their location.
 * Unsure (low confidence or no cited text) pre-selects `human`; the user can pick any verdict.
 * A card shown again from the stored rule has no summary or confidence; its stored verdict is pre-selected.
 */
export function RuleConfirmCard({ card, onAction }: { card: RuleConfirmCardData; onAction: OnAction }) {
  const unsure = card.confidence === zLegality.shape.confidence.enum.low || card.excerpts.length === 0;
  const [verdict, setVerdict] = useState<RuleVerdict>(unsure ? zRuleVerdict.enum.human : card.proposed);
  const name = useId();
  return (
    <CardShell
      title={`Site rule · ${card.domain} · ${card.action}`}
      status={{ icon: UserRound, word: "Needs you", tone: "amber" }}
      actions={
        <Button variant="primary" size="sm" onClick={() => onAction({ type: "confirm_rule", ruleId: card.rule_id, verdict })}>
          Confirm {VERDICT[verdict].word}
        </Button>
      }
    >
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-sm">
        <dt className="text-text-dim">AI proposal</dt>
        <dd><Status {...VERDICT[card.proposed]} /></dd>
        {card.confidence && (
          <>
            <dt className="text-text-dim">Confidence</dt>
            <dd>{CONFIDENCE_WORD[card.confidence]}</dd>
          </>
        )}
        <dt className="text-text-dim">API calls</dt>
        <dd>{card.api_call_allowed ? "Allowed" : "Not allowed"}</dd>
      </dl>
      <p className="text-sm text-text-dim">
        {card.summary ?? "Proposed earlier and not confirmed yet."}
      </p>
      {card.terms_url && (
        <p className="text-sm">
          <span className="text-text-dim">Terms page read: </span>
          <a
            href={card.terms_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 break-all text-purple-light underline underline-offset-2"
          >
            {card.terms_url}
            <ExternalLink aria-hidden className="size-3.5 shrink-0" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        </p>
      )}
      {card.excerpts.length > 0 ? (
        card.excerpts.map((e, i) => (
          <figure key={i} className="flex flex-col gap-1 border-l-2 border-border-strong pl-3 text-sm">
            <blockquote>“{e.text}”</blockquote>
            {e.location && <figcaption className="text-xs text-text-dim">{e.location}</figcaption>}
          </figure>
        ))
      ) : (
        <p className="text-sm text-text-dim">No terms text was cited.</p>
      )}
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-sm font-medium">Your verdict</legend>
        {zRuleVerdict.options.map((v) => (
          <label key={v} className="flex w-fit cursor-pointer items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-surface-2">
            <input
              type="radio"
              name={name}
              value={v}
              checked={verdict === v}
              onChange={() => setVerdict(v)}
              className="accent-purple-bright"
            />
            <Status {...VERDICT[v]} />
          </label>
        ))}
      </fieldset>
      {verdict !== card.proposed && (
        // U4: show the change before the approval.
        <p className="flex items-center gap-1.5 text-sm">
          Changed: <Status {...VERDICT[card.proposed]} /> <ArrowRight aria-label="to" className="size-4" /> <Status {...VERDICT[verdict]} />
        </p>
      )}
      {unsure && (
        <p className="text-xs text-text-dim">The proposal is unsure, so “{VERDICT.human.word}” is selected.</p>
      )}
    </CardShell>
  );
}
