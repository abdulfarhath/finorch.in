/**
 * Saved subagent -> Chrome DevTools Recorder JSON (SPEC-3 M14, P6).
 *
 * Format: the `@puppeteer/replay` user-flow schema (Apache-2.0, https://github.com/puppeteer/replay). Only the shape
 * is followed; no code is copied. Steps use `aria/<label>[role="<role>"]` selectors (one selector per saved label).
 *
 * Value-blind (R2, R3): a `change` step's value is the session value NAME (`session.x`), the file name (`file.x`),
 * `UNBOUND`, or a fixed option the saved step chooses; never a value from a session. Your-turn steps (gates) are
 * `customStep` rows named `finorch.your_turn`: Recorder replay skips custom steps, so they read as comments.
 */
import type { Recipe, RecipeStep } from "@orchesh/shared";

type Selectors = string[][];
export type RecorderStep =
  | { type: "navigate"; url: string }
  | { type: "click"; target: "main"; selectors: Selectors; offsetX: number; offsetY: number }
  | { type: "change"; target: "main"; selectors: Selectors; value: string }
  | { type: "scroll"; target: "main"; selectors: Selectors }
  | { type: "waitForElement"; target: "main"; selectors: Selectors }
  | { type: "customStep"; target: "main"; name: typeof YOUR_TURN; parameters: { gate: string; intent: string } };
export type RecorderFlow = { title: string; steps: RecorderStep[] };

/** Custom step name of a your-turn (gate) step. */
export const YOUR_TURN = "finorch.your_turn";

/** puppeteer ARIA query: accessible name + role. A quote in the role is dropped (roles are snapshot words). */
export const ariaSelector = (label: string, role: string) => `aria/${label}[role="${role.replace(/"/g, "")}"]`;

/** The one value a change step may carry: a name, never a session value. */
function changeValue(s: RecipeStep): string | null {
  if (s.op === "UPLOAD") return s.file ?? null;
  if (s.value) return s.value; // session.x or UNBOUND (zRecipeStep regex)
  if (s.op === "SELECT" && s.option !== undefined) return s.option; // fixed site option saved in the signed recipe
  return null;
}

function toStep(s: RecipeStep): RecorderStep | null {
  if (s.gate != null) {
    return { type: "customStep", target: "main", name: YOUR_TURN, parameters: { gate: s.gate, intent: s.intent } };
  }
  if (!s.target || !s.op) return null;
  const selectors = s.target.label.map((l) => [ariaSelector(l, s.target!.role)]);
  switch (s.op) {
    case "CLICK":
      return { type: "click", target: "main", selectors, offsetX: 1, offsetY: 1 };
    case "TYPE":
    case "SELECT":
    case "UPLOAD": {
      const value = changeValue(s);
      return value === null ? null : { type: "change", target: "main", selectors, value };
    }
    case "SCROLL":
      return { type: "scroll", target: "main", selectors };
    case "WAIT":
      return { type: "waitForElement", target: "main", selectors };
  }
}

/** A start page for the flow: the subagent's training start page, else the first site of the recipe. */
const startOf = (recipe: Recipe, startUrl: string | undefined) => startUrl ?? `https://${recipe.domains[0]}/`;

/**
 * The saved recipe as a Recorder flow: navigate to the start page, then one row per saved step in order.
 * A step that cannot be written (an action with no target, a TYPE with no value name) is left out.
 */
export function recipeToRecorder(title: string, recipe: Recipe, startUrl?: string): RecorderFlow {
  const steps: RecorderStep[] = [{ type: "navigate", url: startOf(recipe, startUrl) }];
  for (const s of recipe.steps) {
    const r = toStep(s);
    if (r) steps.push(r);
  }
  return { title: title.slice(0, 80), steps };
}

/** A file name for the download: letters, digits and dashes only. */
export const recorderFileName = (name: string) =>
  `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "subagent"}.recorder.json`;
