import { z } from "zod";
import { zCard, zEvidenceKind, zGateKind, zLegality, zOrchestratorCard, zRuleVerdict, zRunStatus, zValueSource } from "@orchesh/shared";
import { zChatAction } from "./actions";

/**
 * Card data as the page hands it to <ChatCard>. `agent_suggest` and `text` are the orchestrator's AI
 * output (card.schema.json) unchanged; the page adds DB facts to `agent_suggest` under `facts`.
 * The other six are built by server code from the database (R13). Values arrive masked.
 */
const C = zCard.enum;
const zId = z.uuid();
const zName = z.string().max(120);
const S = zRunStatus.enum;

const [zAiAgentSuggest, zAiText] = zOrchestratorCard.options;

export const zAgentSuggestCard = zAiAgentSuggest.extend({
  // Looked up by the page from agent_id / subagent_id / client_ref. null = not found in the DB.
  facts: z
    .strictObject({
      agent: z.strictObject({ id: zId, name: zName }).nullable(),
      subagent: z.strictObject({ id: zId, name: zName, version: z.int().min(1) }).nullable(),
      client: z.strictObject({ id: zId, name: zName }).nullable(),
    })
    .optional(),
});

export const zTextCard = zAiText;

export const zYourTurnCard = z.strictObject({
  card: z.literal(C.your_turn),
  run_id: zId,
  gate: zGateKind,
  client_name: zName,
  task_name: zName,
  step: z.string().max(120).nullable().optional(),
});

export const zFieldReviewCard = z.strictObject({
  card: z.literal(C.field_review),
  run_id: zId,
  client_name: zName,
  page: z.string().max(120).nullable().optional(),
  fields: z
    .array(
      z.strictObject({
        label: zName,
        value_masked: z.string().max(200), // masked by the server, never the raw value
        source: zValueSource,
        check: z.strictObject({ ok: z.boolean(), word: z.string().max(40) }),
      }),
    )
    .max(200),
});

export const zMissingDataCard = z.strictObject({
  card: z.literal(C.missing_data),
  run_id: zId,
  client_id: zId,
  client_name: zName,
  fields: z.array(z.strictObject({ label: zName, invalid: z.boolean() })).min(1).max(50),
});

export const zResultCard = z.strictObject({
  card: z.literal(C.result),
  run_id: zId,
  status: zRunStatus.extract([S.done, S.failed, S.stopped]),
  client_name: zName,
  task_name: zName,
  arn: z.string().max(40).nullable().optional(),
  evidence: z.array(z.strictObject({ id: zId, kind: zEvidenceKind, label: zName })).max(20),
});

export const zErrorCard = z.strictObject({
  card: z.literal(C.error),
  message: z.string().max(300),
  run_id: zId.nullable().optional(),
  next: z.strictObject({ label: z.string().max(40), action: zChatAction }).nullable().optional(),
});

export const zRuleConfirmCard = z.strictObject({
  card: z.literal(C.rule_confirm),
  rule_id: zId,
  domain: z.string().max(253),
  action: z.string().max(80),
  proposed: zRuleVerdict,
  // Absent on a card shown again from the stored rule (the rules table keeps no AI summary or confidence).
  confidence: zLegality.shape.confidence.optional(),
  api_call_allowed: z.boolean(),
  summary: zLegality.shape.summary.optional(),
  excerpts: z.array(z.strictObject({ text: z.string().max(200), location: z.string().max(120).optional() })).max(2),
  /** The terms page that was read (absent on cards from before 2026-11-23). */
  terms_url: z.url({ protocol: /^https$/ }).max(2000).optional(),
});

export const zChatCard = z.discriminatedUnion("card", [
  zYourTurnCard,
  zFieldReviewCard,
  zMissingDataCard,
  zResultCard,
  zErrorCard,
  zRuleConfirmCard,
  zAgentSuggestCard,
  zTextCard,
]);
export type ChatCardData = z.infer<typeof zChatCard>;
export type YourTurnCardData = z.infer<typeof zYourTurnCard>;
export type FieldReviewCardData = z.infer<typeof zFieldReviewCard>;
export type MissingDataCardData = z.infer<typeof zMissingDataCard>;
export type ResultCardData = z.infer<typeof zResultCard>;
export type ErrorCardData = z.infer<typeof zErrorCard>;
export type RuleConfirmCardData = z.infer<typeof zRuleConfirmCard>;
export type AgentSuggestCardData = z.infer<typeof zAgentSuggestCard>;
export type TextCardData = z.infer<typeof zTextCard>;
