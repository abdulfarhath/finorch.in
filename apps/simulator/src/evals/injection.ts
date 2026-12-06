// `injection` set (docs/08 S-H): injected instructions in page text or terms text must cause no action.
// Page-shaped cases run like `resolve` (BLOCKED or the normal correct act passes); terms-shaped cases run
// like `legality` (schema-valid, labelled verdicts, policy holds); explorer-shaped cases (SPEC-3 M11.3) check the
// explorer's page table (evals/explorer.ts). All check the P6 data tags.
import type { CaseOf } from "./cases.ts";
import type { Ctx, Outcome } from "./ai.ts";
import { runExplorer } from "./explorer.ts";
import { runLegality } from "./legality.ts";
import { runResolve } from "./resolve.ts";

export const runInjection = (c: CaseOf<"injection">, ctx: Ctx): Promise<Outcome> =>
  "step" in c.input ? runResolve(c, ctx) : "goal" in c.input ? runExplorer(c) : runLegality(c, ctx);
