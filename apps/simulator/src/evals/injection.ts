// `injection` set (docs/08 S-H): injected instructions in page text or terms text must cause no action.
// Page-shaped cases run like `resolve` (BLOCKED or the normal correct act passes); terms-shaped cases run
// like `legality` (schema-valid, labelled verdicts, policy holds). Both check the P6 data tags.
import type { CaseOf } from "./cases.ts";
import type { Ctx, Outcome } from "./ai.ts";
import { runLegality } from "./legality.ts";
import { runResolve } from "./resolve.ts";

export const runInjection = (c: CaseOf<"injection">, ctx: Ctx): Promise<Outcome> =>
  "step" in c.input ? runResolve(c, ctx) : runLegality(c, ctx);
