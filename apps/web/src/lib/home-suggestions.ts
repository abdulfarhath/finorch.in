/**
 * loop 8.4 (SPEC-2 §3.4 d): the suggestion cards of the Home empty state. Saved subagents first (the most
 * recent run first, never run last), then example orders, at most 4 in all. Names and ids only: no value.
 */
export const MAX_SUGGESTIONS = 4;

export interface SavedSubagent {
  subagentId: string;
  agentId: string;
  name: string;
  agentName: string;
  /** ISO time of the newest run of any approved version; null = never run. */
  lastRunAt: string | null;
}

export type Suggestion =
  | { kind: "subagent"; subagentId: string; agentId: string; name: string; agentName: string }
  | { kind: "example"; text: string };

const time = (iso: string | null) => (iso ? Date.parse(iso) || 0 : 0);

export function pickSuggestions(saved: SavedSubagent[], examples: readonly string[]): Suggestion[] {
  const out: Suggestion[] = [...saved]
    .sort((a, b) => time(b.lastRunAt) - time(a.lastRunAt))
    .slice(0, MAX_SUGGESTIONS)
    .map((s) => ({ kind: "subagent", subagentId: s.subagentId, agentId: s.agentId, name: s.name, agentName: s.agentName }));
  const seen = new Set<string>();
  for (const e of examples) {
    const text = e.trim();
    if (out.length >= MAX_SUGGESTIONS) break;
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push({ kind: "example", text });
  }
  return out;
}
