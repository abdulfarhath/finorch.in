/**
 * #5 WORKFLOWS (decided by cloud agent, 8 Dec 2026, D-wf1): a workflow is an ORDERED list of blocks. Each block is a
 * saved skill, a loop over a list, an extract, a condition on an outcome name, a wait, an email or an HTTP call.
 * Blocks pass values to each other by NAME only (`session.x` for a value, `file.x` for a file): a block's `inputs` maps
 * its own parameter to a name an earlier block made (or the workflow's start values); code reads the real value from
 * the workflow run's vault. The definition never holds a value (R2): only names, labels, an owner-set URL, a cron line.
 *
 * Pure zod + types: the web app (engine, editor, API) and the db package (signing: canonical JSON of this) share it.
 */
import { z } from "zod";
import { isSessionFileName, isSessionValueName, SESSION_FILE_RE, SESSION_VALUE_RE } from "./value-names.ts";

export const WORKFLOW_MAX_BLOCKS = 40;
export const WORKFLOW_TZ = "Asia/Kolkata";

/** A value or file name (`session.x` / `file.x`). Never a value. */
export const zValueRef = z.string().refine((s) => SESSION_VALUE_RE.test(s) || SESSION_FILE_RE.test(s), "must be session.<snake_case> or file.<snake_case>");
/** A block parameter (the skill's own `session.x` / `file.x` name, or an email/http field). */
export const zParam = z.string().regex(/^[a-z][a-z0-9_.]{0,79}$/);
export const zBlockId = z.string().regex(/^b[a-z0-9]{1,15}$/);
/** Outcome names a condition can test. A skill run's end status maps to one of these (code, not AI). */
export const WORKFLOW_OUTCOMES = ["done", "failed", "stopped", "skipped", "no_data"] as const;
export const zOutcome = z.enum(WORKFLOW_OUTCOMES);
export type WorkflowOutcome = z.infer<typeof zOutcome>;

const blockBase = {
  id: zBlockId,
  /** The owner's name for the block ("Download GSTR-2B"). A label, never a value. */
  label: z.string().trim().min(1).max(80),
  /** What happens to the workflow when THIS block fails. */
  onFail: z.enum(["stop", "continue"]).default("stop"),
  /** param -> value name made earlier (by name only). */
  inputs: z.record(zParam, zValueRef).default({}),
};

export const zSkillBlock = z.strictObject({
  ...blockBase,
  kind: z.literal("skill"),
  subagentId: z.uuid(),
  /** Names the skill's run leaves behind that later blocks may use (the run's `session.x` / `file.x`). */
  outputs: z.array(zValueRef).max(20).default([]),
});
export const zLoopBlock = z.strictObject({
  ...blockBase,
  kind: z.literal("loop"),
  /** A list value (`session.x` holding a list, or `file.x` table) to go over. */
  over: zValueRef,
  /** The skill run once per item; each item is given to it as `itemAs`. */
  subagentId: z.uuid(),
  itemAs: zValueRef,
  outputs: z.array(zValueRef).max(20).default([]),
});
export const zExtractBlock = z.strictObject({
  ...blockBase,
  kind: z.literal("extract"),
  /** The file to read (`file.x`). */
  from: zValueRef,
  /** The name the table / values are saved as. */
  as: zValueRef,
});
export const zConditionBlock = z.strictObject({
  ...blockBase,
  kind: z.literal("condition"),
  /** The earlier block whose outcome is tested. */
  block: zBlockId,
  is: zOutcome,
  /** When the test is TRUE: go on with the next block, jump to a later block, or end the workflow (done). */
  then: z.union([z.literal("next"), z.literal("end"), z.strictObject({ goto: zBlockId })]),
  /** When the test is FALSE. */
  else: z.union([z.literal("next"), z.literal("end"), z.strictObject({ goto: zBlockId })]).default("next"),
});
export const zWaitBlock = z.strictObject({
  ...blockBase,
  kind: z.literal("wait"),
  minutes: z.number().int().min(1).max(60 * 24 * 7),
});
/** Body text: plain words with `{session.x}` placeholders; code fills them (the AI may draft it with NAMES only). */
export const zTemplateText = z.string().max(4000);
/** A value name (`session.x`) only: a start form, a recipient, a `{placeholder}` or a webhook field holds TEXT, never a file. */
export const zSessionRef = z.string().refine(isSessionValueName, "must be session.<snake_case> (a value, not a file)");
/** A file name (`file.x`) only: an attachment is a file. */
export const zFileRef = z.string().refine(isSessionFileName, "must be file.<snake_case> (a file)");
export const zEmailBlock = z.strictObject({
  ...blockBase,
  kind: z.literal("email"),
  /** The value names that hold the recipients' addresses (never an address). */
  to: z.array(zSessionRef).min(1).max(10),
  subject: zTemplateText.pipe(z.string().max(200)),
  body: zTemplateText,
  attachments: z.array(zFileRef).max(5).default([]),
}).superRefine((b, ctx) => {
  // `{file.x}` in a text would put a file where text goes: the run page could never start such a workflow (LOW-1).
  for (const f of ["subject", "body"] as const) {
    if (templateNames(b[f]).some((n) => !isSessionValueName(n))) ctx.addIssue({ code: "custom", path: [f], message: "a {placeholder} must be a session.<name> value, not a file" });
  }
});
export const zHttpBlock = z.strictObject({
  ...blockBase,
  kind: z.literal("http"),
  /** Set by the owner in the editor (a webhook). https only; host must be on the user's allowlist. */
  url: z.url({ protocol: /^https$/ }).max(2000),
  method: z.enum(["POST", "PUT"]).default("POST"),
  /** JSON body keys -> value names; code fills the values. */
  body: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/), zSessionRef).default({}),
});

export const zWorkflowBlock = z.discriminatedUnion("kind", [zSkillBlock, zLoopBlock, zExtractBlock, zConditionBlock, zWaitBlock, zEmailBlock, zHttpBlock]);
export type WorkflowBlock = z.infer<typeof zWorkflowBlock>;
export type WorkflowBlockKind = WorkflowBlock["kind"];
export const WORKFLOW_BLOCK_KINDS = ["skill", "loop", "extract", "condition", "wait", "email", "http"] as const satisfies readonly WorkflowBlockKind[];

/** Names a block makes available to LATER blocks. */
export function blockOutputs(b: WorkflowBlock): string[] {
  switch (b.kind) {
    case "skill":
    case "loop":
      return b.outputs;
    case "extract":
      return [b.as];
    default:
      return [];
  }
}

/** Names a block reads. */
export function blockReads(b: WorkflowBlock): string[] {
  const r = Object.values(b.inputs);
  if (b.kind === "loop") r.push(b.over);
  if (b.kind === "extract") r.push(b.from);
  if (b.kind === "email") r.push(...b.to, ...b.attachments, ...templateNames(b.subject), ...templateNames(b.body));
  if (b.kind === "http") r.push(...Object.values(b.body));
  return [...new Set(r)];
}

const PLACEHOLDER = /\{((?:session|file)\.[a-z][a-z0-9_]{0,59})\}/g;
/** The `{session.x}` names in a template text. */
export const templateNames = (t: string): string[] => [...new Set([...t.matchAll(PLACEHOLDER)].map((m) => m[1]!))];
/** Code fills a template: each `{session.x}` becomes its value; an unknown name stays as `{session.x}` (caller refuses). */
export const fillTemplate = (t: string, get: (name: string) => string | undefined): string => t.replace(PLACEHOLDER, (all, n: string) => get(n) ?? all);

export const zWorkflowDefinition = z.strictObject({
  blocks: z.array(zWorkflowBlock).min(1).max(WORKFLOW_MAX_BLOCKS),
  /** Names the owner gives at the start (asked from the profile / the run's start form). */
  startValues: z.array(zSessionRef).max(20).default([]),
}).superRefine((d, ctx) => {
  const ids = new Set<string>();
  const known = new Set(d.startValues);
  /** What was known when each block started (a condition's skipped blocks are checked against it). */
  const knownAt: Set<string>[] = [];
  /** A condition at `from` that jumps to block `to`: blocks from+1..to-1 do not run on that path. */
  const jumps: { from: number; to: number }[] = [];
  d.blocks.forEach((b, i) => {
    knownAt[i] = new Set(known);
    if (ids.has(b.id)) ctx.addIssue({ code: "custom", path: ["blocks", i, "id"], message: "block ids must be unique" });
    ids.add(b.id);
    // By NAME only: a block reads only names made before it (start values or an earlier block's outputs). A loop makes its
    // item name itself, so the loop's own inputs may map it to the skill's parameter; `over` may not read it.
    const item = b.kind === "loop" ? b.itemAs : null;
    for (const n of blockReads(b)) {
      if (!known.has(n)) {
        if (!(n === item && !(b.kind === "loop" && n === b.over))) ctx.addIssue({ code: "custom", path: ["blocks", i], message: `${n} is not made by an earlier block` });
        continue;
      }
      // A jump over the block that made the name leaves it unmade, unless it was made before the condition, or from the
      // jump target on (every path goes through the target).
      for (const j of jumps) {
        if (j.to > i) continue;
        const skipped = d.blocks.slice(j.from + 1, j.to).some((x) => blockOutputs(x).includes(n));
        const sure = knownAt[j.from]!.has(n) || d.blocks.slice(j.to, i).some((x) => blockOutputs(x).includes(n));
        if (skipped && !sure) ctx.addIssue({ code: "custom", path: ["blocks", i], message: `${n} may not be made: a condition can jump over the block that makes it` });
      }
    }
    if (b.kind === "loop") known.add(b.itemAs);
    if (b.kind === "condition") {
      if (!d.blocks.slice(0, i).some((x) => x.id === b.block)) ctx.addIssue({ code: "custom", path: ["blocks", i, "block"], message: "a condition tests an EARLIER block" });
      for (const t of [b.then, b.else]) {
        if (typeof t !== "object") continue;
        const to = d.blocks.findIndex((x, k) => k > i && x.id === t.goto);
        if (to < 0) ctx.addIssue({ code: "custom", path: ["blocks", i], message: "goto must name a LATER block" });
        else jumps.push({ from: i, to });
      }
    }
    for (const n of blockOutputs(b)) known.add(n);
  });
});
export type WorkflowDefinition = z.infer<typeof zWorkflowDefinition>;

/** 5-field cron (minute hour day-of-month month day-of-week), read in Asia/Kolkata. Checked fully by lib/workflows/cron.ts. */
export const zCron = z.string().trim().regex(/^\S+ \S+ \S+ \S+ \S+$/).max(100);

export const zWorkflowSave = z.strictObject({
  name: z.string().trim().min(1).max(80),
  definition: zWorkflowDefinition,
  /** null = no schedule. */
  schedule: zCron.nullable().default(null),
});
export type WorkflowSave = z.infer<typeof zWorkflowSave>;

/** Per-block status on a workflow run (what the run page shows). */
export const WORKFLOW_BLOCK_STATUSES = ["pending", "running", "waiting_owner", "done", "failed", "skipped"] as const;
export type WorkflowBlockStatus = (typeof WORKFLOW_BLOCK_STATUSES)[number];
export const WORKFLOW_RUN_STATUSES = ["running", "waiting_owner", "done", "failed", "stopped"] as const;
export type WorkflowRunStatus = (typeof WORKFLOW_RUN_STATUSES)[number];
export const WORKFLOW_TRIGGERS = ["manual", "schedule", "chat", "api"] as const;
export type WorkflowTrigger = (typeof WORKFLOW_TRIGGERS)[number];

export interface WorkflowBlockState {
  id: string;
  status: WorkflowBlockStatus;
  outcome?: WorkflowOutcome;
  /** The skill run(s) this block started. */
  runIds?: string[];
  /** One plain line for the run page (never a value). */
  note?: string;
  startedAt?: string;
  endedAt?: string;
  /** wait block: when it ends (ISO). */
  until?: string;
  /** email / http block (M2): `intent` = decided, nothing sent yet; `sending` = the call was started (a crash now means "not sure"); `sent` = answered. */
  send?: "intent" | "sending" | "sent";
  /** When `send` last changed (ISO). */
  sendAt?: string;
  /** D-integ-review1 (M1): the block's run ended still owing the owner's government Submit: it waits for the owner (no onFail). */
  held?: true;
}
