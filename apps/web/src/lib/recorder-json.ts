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
import { z } from "zod";
import { scanPii } from "@orchesh/ai-proxy";
import { isSessionFileName, isSessionValueName, zFieldState, zGateKind, zStepBy, type Recipe, type RecipeStep } from "@orchesh/shared";
import { fileSlotFromLabel } from "./file-slot-name";
import { gateStep, stepIdOf } from "./engine/step-saver";

type Selectors = string[][];
/**
 * FINORCH's own note on a step (M14.2): the saved step's id, intent, page signature, check and who did it, so an
 * import of an export gives the same steps back. Recorder ignores unknown keys. Value-blind like the rest.
 */
type Meta = { finorch?: { id: string; intent: string; page: string; op?: RecipeStep["op"]; expect?: RecipeStep["expect"]; by?: RecipeStep["by"] } };
type RecorderStep =
  | { type: "navigate"; url: string }
  | ({ type: "click"; target: "main"; selectors: Selectors; offsetX: number; offsetY: number } & Meta)
  | ({ type: "change"; target: "main"; selectors: Selectors; value: string } & Meta)
  | ({ type: "scroll"; target: "main"; selectors: Selectors } & Meta)
  | ({ type: "waitForElement"; target: "main"; selectors: Selectors } & Meta)
  | ({ type: "customStep"; target: "main"; name: typeof YOUR_TURN; parameters: { gate: string; intent: string } } & Meta);
type RecorderFlow = { title: string; steps: RecorderStep[] };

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

const metaOf = (s: RecipeStep): Meta => ({
  finorch: {
    id: s.id, intent: s.intent, page: s.page, ...(s.op ? { op: s.op } : {}), ...(s.expect ? { expect: s.expect } : {}), ...(s.by ? { by: s.by } : {}),
  },
});

function toStep(s: RecipeStep): RecorderStep | null {
  if (s.gate != null) {
    return { type: "customStep", target: "main", name: YOUR_TURN, parameters: { gate: s.gate, intent: s.intent }, ...metaOf(s) };
  }
  if (!s.target || !s.op) return null;
  const selectors = s.target.label.map((l) => [ariaSelector(l, s.target!.role)]);
  switch (s.op) {
    case "CLICK":
      return { type: "click", target: "main", selectors, offsetX: 1, offsetY: 1, ...metaOf(s) };
    case "TYPE":
    case "SELECT":
    case "UPLOAD": {
      const value = changeValue(s);
      return value === null ? null : { type: "change", target: "main", selectors, value, ...metaOf(s) };
    }
    case "SCROLL":
      return { type: "scroll", target: "main", selectors, ...metaOf(s) };
    case "WAIT":
      return { type: "waitForElement", target: "main", selectors, ...metaOf(s) };
    default:
      return null; // OPEN / DRAG have no Recorder row here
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

// ── Import (M14.2): an untrusted Recorder file -> saved steps for the draft path ─────────────────────────────

export { RECORDER_MAX_BYTES } from "./recorder-json-size";
const MAX_STEPS = 500;

const zSelectors = z.array(z.array(z.string().max(500)).max(10)).max(20);
const zSig = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const zMeta = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_.-]{1,40}$/),
  intent: z.string().max(80),
  page: zSig,
  op: z.enum(["CLICK", "TYPE", "SELECT", "UPLOAD", "SCROLL", "WAIT"]).optional(),
  expect: z.strictObject({
    state: zFieldState.optional(), no_field_error: z.boolean().optional(), next_page: zSig.optional(), visible_label: z.string().max(200).optional(),
  }).optional(),
  by: zStepBy.optional(),
});
/** One Recorder step as read from a file. Foreign keys (assertedEvents, timeout, frame ...) are dropped. */
const zImportStep = z.discriminatedUnion("type", [
  z.object({ type: z.literal("navigate"), url: z.string().max(2048) }),
  z.object({ type: z.literal("click"), selectors: zSelectors, finorch: zMeta.optional() }),
  z.object({ type: z.literal("change"), selectors: zSelectors, value: z.string().max(2000), finorch: zMeta.optional() }),
  z.object({ type: z.literal("scroll"), selectors: zSelectors.optional(), finorch: zMeta.optional() }),
  z.object({ type: z.literal("waitForElement"), selectors: zSelectors, finorch: zMeta.optional() }),
  z.object({
    type: z.literal("customStep"), name: z.string().max(100),
    parameters: z.object({ gate: z.string().max(40), intent: z.string().max(200).optional() }).optional(),
    finorch: zMeta.optional(),
  }),
]);
/** The file: a title and a list of steps. A step this importer does not know is skipped, not refused. */
const zRecorderImport = z.object({ title: z.string().max(500).optional(), steps: z.array(z.unknown()).min(1).max(MAX_STEPS) });

/** Snapshot roles a saved step may target (zTraceRole). */
const ROLES = new Set(["textbox", "combobox", "checkbox", "radio", "file", "button", "tab", "link", "heading", "error", "text"]);
const ARIA = /^aria\/(.+?)(?:\[role="([a-z]+)"\])?$/s;
const clean = (t: string) => t.replace(/\s+/g, " ").trim();
/** A text that looks like personal data never enters a step (R2, R3): the file is untrusted. */
const clear = (t: string) => scanPii([t]).length === 0;

/** Labels (1-3) and role of the `aria/` selectors; non-aria selectors (css, xpath, pierce, text) are not kept. */
function ariaTarget(selectors: string[][], fallbackRole: string): { role: string; label: string[] } | null {
  const label: string[] = [];
  let role: string | undefined;
  for (const group of selectors) {
    const m = group.length === 1 ? ARIA.exec(group[0]!) : null;
    if (!m) continue;
    const l = clean(m[1]!).slice(0, 200);
    if (!l || !clear(l) || label.includes(l)) continue;
    label.push(l);
    if (m[2] && ROLES.has(m[2])) role ??= m[2];
    if (label.length === 3) break;
  }
  return label.length ? { role: role ?? fallbackRole, label } : null;
}

const defaultExpect = (op: NonNullable<RecipeStep["op"]>): NonNullable<RecipeStep["expect"]> =>
  op === "TYPE" || op === "SELECT" ? { state: "filled", no_field_error: true } : op === "UPLOAD" ? { no_field_error: true } : {};

/** Site of a navigate step: https, or http on localhost (the simulator). Else null. */
function siteOf(url: string): string | null {
  try {
    const u = new URL(url);
    const local = u.hostname === "localhost";
    if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return null;
    return u.hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Page signature of an imported step with no FINORCH note: no snapshot was taken, so replay finds the target by label. */
// shortcut: a foreign recording's steps share one placeholder page signature (no page check at replay) — upgrade: learn the signatures on the first replay run and write them into a new version
export const IMPORTED_PAGE = "imported";

type RecorderImport = { name?: string; steps: RecipeStep[]; domains: string[]; startUrl?: string; skipped: number };

/**
 * An untrusted Recorder flow -> saved steps (value-blind). Only steps with an `aria/` selector (and our your-turn
 * custom steps) are kept. A `change` value is kept only when it is a name (`session.x`, `file.x`, UNBOUND) or a select
 * option with no personal-data shape; any other typed text is dropped and the step types `UNBOUND` (the draft path
 * then names it and asks for it). Returns null when the file is not a Recorder flow.
 */
export function recorderToSteps(input: unknown): RecorderImport | null {
  const flow = zRecorderImport.safeParse(input);
  if (!flow.success) return null;
  const steps: RecipeStep[] = [];
  const domains: string[] = [];
  const ids = new Set<string>();
  let startUrl: string | undefined;
  let skipped = 0;
  for (const raw of flow.data.steps) {
    const p = zImportStep.safeParse(raw);
    if (!p.success) { skipped++; continue; }
    const r = p.data;
    if (r.type === "navigate") {
      const host = siteOf(r.url);
      if (!host) { skipped++; continue; }
      if (!domains.includes(host)) domains.push(host);
      startUrl ??= r.url;
      continue;
    }
    const meta = r.finorch;
    const id = meta && !ids.has(meta.id) ? meta.id : stepIdOf(steps.length + 1);
    const page = meta?.page ?? IMPORTED_PAGE;
    if (r.type === "customStep") {
      const gate = zGateKind.safeParse(r.parameters?.gate);
      if (r.name !== YOUR_TURN || !gate.success) { skipped++; continue; }
      const intent = clean(meta?.intent ?? r.parameters?.intent ?? "");
      const g = gateStep(id, gate.data, page);
      steps.push(intent && clear(intent) ? { ...g, intent: intent.slice(0, 80) } : g);
      ids.add(id);
      continue;
    }
    const target = ariaTarget(r.selectors ?? [], r.type === "change" ? "textbox" : r.type === "click" ? "button" : "text");
    if (!target) { skipped++; continue; }
    // A change step: our note's op when it is a change op (TYPE into a combobox), else the role decides.
    const noted = meta?.op === "TYPE" || meta?.op === "SELECT" || meta?.op === "UPLOAD" ? meta.op : undefined;
    const op: NonNullable<RecipeStep["op"]> =
      r.type === "click" ? "CLICK" : r.type === "scroll" ? "SCROLL" : r.type === "waitForElement" ? "WAIT"
        : noted ?? (target.role === "file" ? "UPLOAD" : target.role === "combobox" ? "SELECT" : "TYPE");
    const intent = clean(meta?.intent ?? "");
    const step: RecipeStep = {
      id, intent: (intent && clear(intent) ? intent : `${op.toLowerCase()} ${target.label[0]}`).slice(0, 80), page, target, op,
      expect: meta?.expect ?? defaultExpect(op), gate: null, ...(meta?.by ? { by: meta.by } : {}),
    };
    if (r.type === "change") {
      const v = r.value;
      if (op === "UPLOAD") step.file = isSessionFileName(v) ? v : fileSlotFromLabel(target.label[0], () => false, Number(/(\d+)$/.exec(id)?.[1]) || 1) /* fix3 L-b: no tx here; identifier rule only */;
      else if (v === "UNBOUND" || isSessionValueName(v)) step.value = v;
      else if (op === "SELECT" && clean(v) && clear(v)) step.option = clean(v).slice(0, 120); // a fixed site option
      else step.value = "UNBOUND"; // typed text from a foreign recording: never kept
    }
    steps.push(step);
    ids.add(id);
  }
  const title = clean(flow.data.title ?? "").slice(0, 40);
  return { ...(title && clear(title) ? { name: title } : {}), steps, domains, ...(startUrl ? { startUrl } : {}), skipped };
}
