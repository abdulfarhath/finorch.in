/**
 * M12 J9 (b) (FIX_DECISIONS_TAKEN D-cc6): when the user's approved rules go into the explorer prompt for a step, the
 * chat gets ONE code line "using your rule: <rule>" per rule per run (no AI call). The rules are the user's own words,
 * checked for PII / secrets / values when they were kept (lib/memory D6). Pure part; the poster is rule-use-post.ts (called from engine/explorer.ts `explore`).
 */
export type Rule = { id: string; text: string };

/** Rules not said yet in this run, in their order. */
export const rulesToSay = (rules: readonly Rule[], said: ReadonlySet<string>): Rule[] => rules.filter((r) => !said.has(r.id));

/** The one line: "using your rule: …" (several new rules at once: "using your rules: a; b"). */
export function ruleUseLine(rules: readonly Rule[]): string {
  const texts = rules.map((r) => r.text.replace(/\s+/g, " ").trim());
  return (texts.length > 1 ? `using your rules: ${texts.join("; ")}` : `using your rule: ${texts[0] ?? ""}`).slice(0, 600);
}
