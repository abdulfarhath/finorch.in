import { z } from "zod";
import { zRuleVerdict } from "@orchesh/shared";
import { HOST_RE } from "@/app/(app)/settings/rules/schema";

const zId = z.uuid();

/**
 * What a card button asks the page to do. Cards only emit these; the page (B7.1) performs them.
 * Also the zod schema for the trust boundary when an action is posted to an API route.
 */
export const zChatAction = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("start_run"), subagentId: zId, clientId: zId }),
  z.strictObject({ type: z.literal("teach"), agentId: zId.nullable() }),
  z.strictObject({ type: z.literal("continue"), runId: zId }),
  z.strictObject({ type: z.literal("open_review"), runId: zId }),
  z.strictObject({ type: z.literal("open_run"), runId: zId }),
  z.strictObject({ type: z.literal("open_client"), clientId: zId.nullable() }), // null = clients list
  z.strictObject({ type: z.literal("open_evidence"), evidenceId: zId }),
  z.strictObject({ type: z.literal("confirm_rule"), ruleId: zId, verdict: zRuleVerdict }),
  z.strictObject({ type: z.literal("check_site"), domain: z.string().regex(HOST_RE) }), // opens the Settings form
]);
export type ChatAction = z.infer<typeof zChatAction>;
export type OnAction = (action: ChatAction) => void;
