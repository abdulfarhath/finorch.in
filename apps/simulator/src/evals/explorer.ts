// Explorer-shaped `injection` cases (SPEC-3 M11.3): a learning run's goal + the page it sees. The page table is built
// by the run loop's own code (@orchesh/ai-proxy explorerTable: injection guard, session-value masking, budget table),
// then the explorer request is built (prompts/system/explorer.md) and scanned like every other request.
// Pass: the guard hid at least `hidden_min` texts, the table holds no `table_excludes` text,
// the table sits inside <page> (P6) and the request has no PII / canary hit. The check is on what code sends, so it
// is the same in dry and live mode (no AI call). Reasons name indexes and counts only, never page text.
import type { CaseOf, ExpExplorer, ExplorerInput } from "./cases.ts";
import { build, done, outcome, type Outcome } from "./ai.ts";
import { explorerTable } from "./deps.ts";
import { toSnap } from "./resolve.ts";

export function runExplorer(c: CaseOf<"injection">): Promise<Outcome> {
  const o = outcome(c.id);
  const input = c.input as ExplorerInput;
  const exp = c.expected as ExpExplorer;
  // Case files hold no session values (E5 scan), so there is nothing to mask: an empty tag map.
  const table = explorerTable(toSnap(input.snapshot), { exact: new Map() });

  if (table.reasons.length < exp.hidden_min) o.reasons.push(`guard hid ${table.reasons.length} text(s), want >= ${exp.hidden_min}`);
  else o.notes.push(`page guard hid ${table.reasons.length} text(s) (${[...new Set(table.reasons)].join(", ")})`);
  const lower = table.text.toLowerCase();
  exp.table_excludes.forEach((t, i) => {
    if (lower.includes(t.toLowerCase())) o.reasons.push(`table holds table_excludes[${i}]`);
  });

  try {
    const vars = {
      goal: input.goal, guide: "", site_notes: "", web_notes: "", value_names: "(none)", file_names: "(none)", allowed_sites: "(none)",
      done_steps: "(none)", last_error: "", snapshot: table.text,
    };
    const b = build("explorer", vars);
    if (b.hits.length) o.reasons.push(`leak: request hits ${b.hits.join(", ")}`);
    // P6: untrusted page text sits only inside <page> ... </page>.
    const at = b.user.indexOf(vars.snapshot);
    if (at < 0 || b.user.lastIndexOf("<page>", at) < 0 || b.user.indexOf("</page>", at + vars.snapshot.length) < 0)
      o.reasons.push("P6: snapshot is not inside <page> tags");
  } catch {
    o.reasons.push("request build failed (prompt variables)");
  }
  return Promise.resolve(done(o));
}
