/**
 * CORE3-VALS: the owner-facing name of a saved step, built by CODE from facts: the op, the label of the value it types
 * (run_values.label, never the value) and the label of the page element it acts on. The explorer's own intent ("type
 * chinnu in search") is the AI's claim and may be wrong; it stays as a secondary field (`stepInfo.intent`).
 * Pure; no word lists decide meaning: the op picks a fixed verb.
 */
const TAG = /\[?\b(?:session|file)\.([a-z0-9_]+)\]?/gi;
const clean = (s: string | undefined, max: number) =>
  (s ?? "").replace(TAG, (_m, n: string) => n.replace(/_/g, " ")).replace(/[{}]/g, "").replace(/\s+/g, " ").trim().slice(0, max);

const VERB: Record<string, string> = { TYPE: "type", SELECT: "choose", CLICK: "click", UPLOAD: "upload", OPEN: "open" };

/** "type Contact in Search or start a new chat", "click Send"; undefined when the op has no code wording. */
export function stepLabel(o: { op?: string; valueLabel?: string; targetLabel?: string }): string | undefined {
  const verb = o.op ? VERB[o.op] : undefined;
  if (!verb) return undefined;
  const value = clean(o.valueLabel, 40);
  const target = clean(o.targetLabel, 50);
  if (o.op === "TYPE" || o.op === "SELECT" || o.op === "UPLOAD") {
    if (!value) return undefined;
    return target ? `${verb} ${value} in ${target}` : `${verb} ${value}`;
  }
  return target ? `${verb} ${target}` : undefined;
}
