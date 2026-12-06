/**
 * Value facts without their real value (names, labels, source, validity). Server only; nothing here decrypts.
 * CORE2-1: a run's values are its own (run_values) plus the profile fallbacks (runValueMeta, V-3); session_values is
 * read only for old runs.
 */
import { runValueMeta, type RunValueRow, type SessionValueSource, type Tx } from "@orchesh/db";

export { sessionValueMeta, type SessionValueSource } from "@orchesh/db";

const SOURCE_NOTE: Record<SessionValueSource, string> = { upload: "session file", you: "you", ai_ask: "you (asked in chat)", connector: "a connected app" };

/**
 * CORE2-1: the cards' source enum (session_values' four words) for a run value's source / scope, and a note for
 * people. A value of the order shows "your order", a copied one "the run you retried", a profile one "your profile".
 */
export function cardSourceOf(v: Pick<RunValueRow, "scope" | "source">): { source: SessionValueSource; note: string } {
  if (v.scope === "profile") return { source: v.source === "upload" ? "upload" : v.source === "connector" ? "connector" : "you", note: "your profile" };
  switch (v.source) {
    case "order": return { source: "ai_ask", note: "your order" };
    case "copied": return { source: "you", note: "the run you retried" };
    case "default": return { source: "you", note: "the skill's default" };
    case "upload": case "connector": case "you": case "ai_ask": return { source: v.source, note: SOURCE_NOTE[v.source] };
    default: return { source: "you", note: "FINORCH" };
  }
}

/**
 * The given values a run can use, by name, in the old session-meta shape (label, card source, validity, time): the
 * run's own, then the profile's (V-3). An asked value that is still empty is not in it (it reads as missing).
 */
export async function runFieldMeta(tx: Tx, runId: string): Promise<Map<string, { name: string; label: string; source: SessionValueSource; valid: boolean; updatedAt: Date }>> {
  const out = new Map<string, { name: string; label: string; source: SessionValueSource; valid: boolean; updatedAt: Date }>();
  for (const [name, v] of await runValueMeta(tx, runId)) {
    if (v.filled) out.set(name, { name, label: v.label, source: cardSourceOf(v).source, valid: v.valid, updatedAt: v.updatedAt });
  }
  return out;
}
