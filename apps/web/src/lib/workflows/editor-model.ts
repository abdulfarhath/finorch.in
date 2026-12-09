/**
 * #5 WORKFLOWS (D-wf1): the pure model behind the visual editor. A list of blocks with add, move, delete and update
 * reducers, the names a block may read (only names made BEFORE it, by name only), the goto targets a condition may
 * use, cron in plain words, and the mapping of zod issues to the block they belong to. No React, no browser: the
 * components stay thin and this file is unit-tested (editor-model.test.ts).
 */
import {
  WORKFLOW_MAX_BLOCKS, WORKFLOW_UI_TERMS as T, zWorkflowSave,
  type WorkflowBlock, type WorkflowBlockKind, type WorkflowDefinition, type WorkflowSave,
} from "@orchesh/shared";

/** What the editor holds while the owner types. Fields may be empty or wrong until Save: zod says what to fix. */
export interface WorkflowDraft {
  name: string;
  /** 5-field cron in Asia/Kolkata, or null for "only when I press Run now". */
  schedule: string | null;
  startValues: string[];
  blocks: WorkflowBlock[];
}

export const emptyDraft = (): WorkflowDraft => ({ name: "", schedule: null, startValues: [], blocks: [] });

/** A saved workflow's definition as the editor's draft. */
export const draftOf = (name: string, schedule: string | null, d: WorkflowDefinition): WorkflowDraft => ({
  name, schedule, startValues: [...d.startValues], blocks: d.blocks.map((b) => structuredClone(b)),
});

// ── ids ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** A fresh block id: "b" + base36, never one already used (matches zBlockId `^b[a-z0-9]{1,15}$`). */
export function freshBlockId(used: readonly string[], rnd: () => number = Math.random): string {
  const taken = new Set(used);
  for (let n = 0; n < 50; n++) {
    const id = `b${Math.floor(rnd() * 36 ** 6).toString(36).padStart(4, "0")}`;
    if (!taken.has(id)) return id;
  }
  // A stuck random source (a test's) still gets a free id: count up.
  let i = 0;
  while (taken.has(`b${i.toString(36)}`)) i++;
  return `b${i.toString(36)}`;
}

// ── blocks ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Placeholders for a new block. They are NOT valid until the owner fills them (Save shows what is left). */
export function newBlock(kind: WorkflowBlockKind, id: string): WorkflowBlock {
  const base = { id, label: "", onFail: "stop" as const, inputs: {} };
  switch (kind) {
    case "skill": return { ...base, kind, subagentId: "", outputs: [] };
    case "loop": return { ...base, kind, over: "", subagentId: "", itemAs: "", outputs: [] };
    case "extract": return { ...base, kind, from: "", as: "" };
    case "condition": return { ...base, kind, block: "", is: "done", then: "next", else: "next" };
    case "wait": return { ...base, kind, minutes: 5 };
    case "email": return { ...base, kind, to: [], subject: "", body: "", attachments: [] };
    case "http": return { ...base, kind, url: "https://", method: "POST", body: {} };
  }
}

export function canAddBlock(blocks: readonly WorkflowBlock[]): boolean {
  return blocks.length < WORKFLOW_MAX_BLOCKS;
}

/** Adds a block of `kind` at the end (or at `at`). A full list is returned unchanged. */
export function addBlock(blocks: readonly WorkflowBlock[], kind: WorkflowBlockKind, id: string, at?: number): WorkflowBlock[] {
  if (!canAddBlock(blocks)) return [...blocks];
  const out = [...blocks];
  const i = at === undefined ? out.length : Math.max(0, Math.min(at, out.length));
  out.splice(i, 0, newBlock(kind, id));
  return out;
}

/** Moves the block at `i` one place up (-1) or down (+1). At an end it stays. */
export function moveBlock(blocks: readonly WorkflowBlock[], i: number, dir: -1 | 1): WorkflowBlock[] {
  const j = i + dir;
  if (i < 0 || i >= blocks.length || j < 0 || j >= blocks.length) return [...blocks];
  const out = [...blocks];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/** Deletes a block. A condition that pointed at it (tested it, or jumped to it) is reset, never left dangling. */
export function deleteBlock(blocks: readonly WorkflowBlock[], id: string): WorkflowBlock[] {
  return blocks.filter((b) => b.id !== id).map((b) => {
    if (b.kind !== "condition") return b;
    const fix = (t: typeof b.then): typeof b.then => (typeof t === "object" && t.goto === id ? "next" : t);
    return { ...b, block: b.block === id ? "" : b.block, then: fix(b.then), else: fix(b.else) };
  });
}

/** Changes fields of one block. `kind` and `id` never change. */
export function updateBlock(blocks: readonly WorkflowBlock[], id: string, patch: Record<string, unknown>): WorkflowBlock[] {
  return blocks.map((b) => (b.id === id ? ({ ...b, ...patch, kind: b.kind, id: b.id } as WorkflowBlock) : b));
}

// ── names (by NAME only) ──────────────────────────────────────────────────────────────────────────────────────

/** A skill's own names (its `session.x` / `file.x`) a block may leave behind are what later blocks may read. */
const madeBy = (b: WorkflowBlock): string[] => {
  switch (b.kind) {
    case "skill": return b.outputs;
    case "loop": return [b.itemAs, ...b.outputs];
    case "extract": return [b.as];
    default: return [];
  }
};

/**
 * The names block number `i` may read: the start values and what the blocks BEFORE it make (a loop's item name
 * counts for the blocks after it, as zWorkflowDefinition checks). Valid names only, in order, no duplicates.
 */
export function namesAvailable(startValues: readonly string[], blocks: readonly WorkflowBlock[], i: number): string[] {
  const out: string[] = [];
  const add = (n: string) => { if (n && !out.includes(n)) out.push(n); };
  startValues.forEach(add);
  blocks.slice(0, Math.max(0, i)).forEach((b) => madeBy(b).forEach(add));
  return out;
}

/** Only `file.x` names (for the attach and extract pickers). */
export const fileNames = (names: readonly string[]): string[] => names.filter((n) => n.startsWith("file."));

/** Only `session.x` names (start form, recipients, `{placeholders}`, webhook fields: text, never a file). */
export const sessionNames = (names: readonly string[]): string[] => names.filter((n) => n.startsWith("session."));

/** The blocks a condition may test: those before it. */
export const conditionTargets = (blocks: readonly WorkflowBlock[], i: number): WorkflowBlock[] => blocks.slice(0, Math.max(0, i));

/** The blocks a condition may jump to: those after it (zWorkflowDefinition: "goto must name a LATER block"). */
export const gotoTargets = (blocks: readonly WorkflowBlock[], i: number): WorkflowBlock[] => blocks.slice(i + 1);

/** A name that is a value or file name the schema accepts (`session.x` / `file.x`, snake_case). */
export const isValueName = (s: string): boolean => /^(session|file)\.[a-z][a-z0-9_]{0,59}$/.test(s);

/** A value name only (`session.x`): what a start value, a recipient or a webhook field may be. */
export const isSessionName = (s: string): boolean => /^session\.[a-z][a-z0-9_]{0,59}$/.test(s);

/** Keeps what a person types as a name tidy: spaces out, lower case. */
export const tidyName = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, "_");

/** "session.pan" is the example shown in an empty box; it lives here, not in terms.ts, because it is a code name. */
export const NAME_EXAMPLE = "session.pan";
export const FILE_EXAMPLE = "file.gstr2b";

// ── text with names ───────────────────────────────────────────────────────────────────────────────────────────

/** Inserts `{name}` into a template text at `at` (the cursor), or at the end. Only a valid `session.x` name is inserted (a `{file.x}` in a text is refused by the schema). */
export function insertName(text: string, name: string, at?: number): { text: string; cursor: number } {
  if (!isSessionName(name)) return { text, cursor: at ?? text.length };
  const i = at === undefined ? text.length : Math.max(0, Math.min(at, text.length));
  const token = `{${name}}`;
  return { text: text.slice(0, i) + token + text.slice(i), cursor: i + token.length };
}

/** One name per line (or comma) to a list of valid names; the rest is dropped. Used by outputs, to, attachments. */
export function parseNames(text: string): string[] {
  const out: string[] = [];
  for (const p of text.split(/[\n,]/)) {
    const n = tidyName(p);
    if (isValueName(n) && !out.includes(n)) out.push(n);
  }
  return out;
}

// ── cron in plain words ───────────────────────────────────────────────────────────────────────────────────────

export const CRON_PRESETS = [
  { id: "none", cron: null },
  { id: "daily", cron: "0 9 * * *" },
  { id: "weekdays", cron: "0 9 * * 1-5" },
  { id: "weekly", cron: "0 9 * * 1" },
  { id: "monthly", cron: "0 9 1 * *" },
] as const satisfies readonly { id: keyof typeof T.presets; cron: string | null }[];

/** The preset id a cron line equals, or "custom". */
export function presetOf(cron: string | null): keyof typeof T.presets | "custom" {
  const p = CRON_PRESETS.find((x) => x.cron === (cron?.trim() || null));
  return p ? p.id : "custom";
}

const pad = (n: number) => String(n).padStart(2, "0");
const isInt = (s: string, lo: number, hi: number) => /^\d{1,2}$/.test(s) && Number(s) >= lo && Number(s) <= hi;

/**
 * A cron line in plain words, for the common shapes: daily, weekdays, one weekday, one day of the month, every hour,
 * every N minutes. Anything else says "Custom schedule (...)" so the owner sees it was not understood. null / "" = "".
 */
export function cronToWords(cron: string | null): string {
  const c = (cron ?? "").trim();
  if (!c) return "";
  const f = c.split(/\s+/);
  if (f.length !== 5) return T.cron.custom(c);
  const [mi, h, dom, mon, dow] = f as [string, string, string, string, string];
  if (mon !== "*") return T.cron.custom(c);
  const step = /^\*\/(\d{1,2})$/.exec(mi);
  if (step && h === "*" && dom === "*" && dow === "*" && Number(step[1]) >= 1 && Number(step[1]) <= 59) return T.cron.everyN(Number(step[1]));
  if (!isInt(mi, 0, 59)) return T.cron.custom(c);
  if (h === "*" && dom === "*" && dow === "*") return T.cron.everyHour(Number(mi));
  if (!isInt(h, 0, 23)) return T.cron.custom(c);
  const time = `${pad(Number(h))}:${pad(Number(mi))}`;
  if (dom === "*" && dow === "*") return T.cron.everyDay(time);
  if (dom === "*" && dow === "1-5") return T.cron.everyWeekday(time);
  if (dom === "*" && isInt(dow, 0, 7)) return T.cron.everyWeek(T.cron.days[Number(dow) % 7]!, time);
  if (dow === "*" && isInt(dom, 1, 31)) return T.cron.everyMonth(Number(dom), time);
  return T.cron.custom(c);
}

// ── validation ────────────────────────────────────────────────────────────────────────────────────────────────

/** Issues grouped by the block they belong to; the rest are about the workflow as a whole. */
export interface DraftErrors {
  /** block id -> plain lines (the zod message). */
  byBlock: Record<string, string[]>;
  /** name, schedule, start values, the list. */
  general: string[];
  count: number;
}

const FIELD_WORDS: Record<string, string> = {
  subagentId: "Choose a skill", label: "Give the step a name", over: "Choose the list", itemAs: "Name each item",
  from: "Choose the file", as: "Name the table", to: "Add at least one recipient name", subject: "Write a subject",
  url: "Type a web address starting with https://", block: "Choose an earlier step", minutes: "Minutes must be 1 or more",
};

/** zod's own messages are for developers; the common ones get a plain line, the rest keep zod's text. */
function plainIssue(path: readonly PropertyKey[], message: string): string {
  const field = String(path[path.length - 1] ?? "");
  if (/is not made by an earlier block/.test(message)) return message.replace(/^(\S+) is not made by an earlier block$/, "$1 is not made by a step above or a start value");
  if (path.length >= 3 && FIELD_WORDS[field] && /Invalid|Too small|must be|expected|at least/i.test(message)) return FIELD_WORDS[field]!;
  return message;
}

/** Validates the draft the way the server will (zWorkflowSave) and maps each issue to its block. */
export function validateDraft(d: WorkflowDraft): { ok: true; save: WorkflowSave } | { ok: false; errors: DraftErrors } {
  const r = zWorkflowSave.safeParse({
    name: d.name, schedule: d.schedule?.trim() ? d.schedule.trim() : null,
    definition: { blocks: d.blocks, startValues: d.startValues },
  });
  if (r.success) return { ok: true, save: r.data };
  return { ok: false, errors: groupIssues(d.blocks, r.error.issues) };
}

export function groupIssues(blocks: readonly WorkflowBlock[], issues: readonly { path: readonly PropertyKey[]; message: string }[]): DraftErrors {
  const byBlock: Record<string, string[]> = {};
  const general: string[] = [];
  const add = (list: string[], line: string) => { if (!list.includes(line)) list.push(line); };
  for (const is of issues) {
    const p = is.path;
    const line = plainIssue(p, is.message);
    if (p[0] === "definition" && p[1] === "blocks" && typeof p[2] === "number") {
      const b = blocks[p[2]];
      if (b) { add((byBlock[b.id] ??= []), line); continue; }
    }
    const where = p[0] === "name" ? "Give the workflow a name" : p[0] === "schedule" ? "The schedule line is not valid" : line;
    add(general, p[0] === "name" || p[0] === "schedule" ? where : line);
  }
  const count = Object.values(byBlock).reduce((n, l) => n + l.length, 0) + general.length;
  return { byBlock, general, count };
}

/** A block's label for buttons and lists: its own name, else its kind. */
export const blockTitle = (b: WorkflowBlock): string => b.label.trim() || T.kinds[b.kind];
