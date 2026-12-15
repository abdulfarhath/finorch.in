/**
 * zod mirrors of prompts/schemas/*.json. Keep them in step with those files.
 * additionalProperties:false -> z.strictObject. Enums come from gen/enums.zod.ts.
 */
import { z } from "zod";
import { zActOp, zFeedbackReason, zFeedbackVote, zFieldState, zGateKind, zRuleVerdict, zStepBy } from "./gen/enums.zod.ts";
import { zCard } from "./legacy-enums.ts";
import { parseWhen } from "./skill-files.ts";
import { zExtractStep } from "./extract.ts";

const level = z.enum(["low", "medium", "high"]);

// act.schema.json
const targetOps: readonly string[] = [zActOp.enum.CLICK, zActOp.enum.TYPE, zActOp.enum.SELECT, zActOp.enum.UPLOAD, zActOp.enum.DRAG];
const bindOps: readonly string[] = [zActOp.enum.TYPE, zActOp.enum.SELECT];

export const zAct = z
  .strictObject({
    op: zActOp,
    target_id: z.int().min(0).optional(),
    bind: z.string().regex(/^session\.[a-z0-9_]+$/).optional(),
    file: z.string().regex(/^file\.[a-z0-9_]+$/).optional(),
    /** Live run 4: DRAG's drop place. Code sets it from the saved step's `to` (the repair AI names only the item). */
    to_id: z.int().min(0).optional(),
    /** CORE3-A2: TYPE into a search box, then Enter (code decides from the snapshot's `search` flag; never the AI). */
    submit: z.literal(true).optional(),
    reason: z.string().max(120),
  })
  .superRefine((a, ctx) => {
    if (targetOps.includes(a.op) && a.target_id === undefined)
      ctx.addIssue({ code: "custom", path: ["target_id"], message: `${a.op} needs target_id` });
    if (bindOps.includes(a.op) && a.bind === undefined)
      ctx.addIssue({ code: "custom", path: ["bind"], message: `${a.op} needs bind` });
    if (a.op === zActOp.enum.UPLOAD && a.file === undefined)
      ctx.addIssue({ code: "custom", path: ["file"], message: "UPLOAD needs file" });
  });
export type Act = z.infer<typeof zAct>;

// card.schema.json (orchestrator output)
export const zOrchestratorCard = z.discriminatedUnion("card", [
  z.strictObject({
    card: z.literal(zCard.enum.agent_suggest),
    action: z.enum(["run", "teach"]),
    agent_id: z.string().nullable().optional(),
    subagent_id: z.string().nullable().optional(),
    client_ref: z.string().max(80).nullable().optional(),
    reason: z.string().max(120).optional(),
  }),
  z.strictObject({
    card: z.literal(zCard.enum.text),
    text: z.string().max(400),
  }),
]);

// recipe.schema.json
const zStepGate = zGateKind;

// ── Recipe v2 = file format 4 (SPEC-5 §5.2, CORE2-3). Every field is optional, so a format 3 recipe parses as before. ──
/** `{name}` in an intent, a target name, a landmark or a post check: a param of the recipe, filled by code (RC-2). */
export const PARAM_RE = /\{([a-z][a-z0-9_]{0,39})\}/g;
/** Param names a template text uses, in order of first use. */
export const paramsIn = (text: string | undefined): string[] => [...new Set([...(text ?? "").matchAll(PARAM_RE)].map((m) => m[1]!))];
export const zRecipeParam = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  type: z.enum(["text", "number", "date", "choice", "file", "secret"]),
  required: z.boolean(),
  default: z.string().max(200).optional(),
  profile: z.string().regex(/^profile\.[a-z0-9_]+$/).optional(),
  /**
   * Shortcut 288 (D-core2-1b1): set at learning time by the tidy call. true = a long-lived fact about the user (PAN,
   * director name: the profile may hold it), false = a task input (a song, a contact: belongs to one order). Value
   * scoping reads this first (`isProfileFact`); unset (old recipes, tidy failed) falls back to the word list.
   */
  fact: z.boolean().optional(),
});
export type RecipeParam = z.infer<typeof zRecipeParam>;
/** A page control that names the page (role + name), for page identity (RC-5). Literal text, never a value. */
export const zLandmark = z.strictObject({ role: z.string().max(40), name: z.string().min(1).max(120) });
export type Landmark = z.infer<typeof zLandmark>;
/** `https://host/path` with `:id` / `*` segments (the snapshot's url_path pattern); a trailing `*` = any rest. */
const zUrlPattern = z.string().regex(/^https?:\/\/[^\s?#]+$/).max(500);
export const zRecipePage = z.strictObject({ url_pattern: zUrlPattern, landmarks: z.array(zLandmark).max(3) });
export type RecipePage = z.infer<typeof zRecipePage>;
export const zRecipeStart = z.strictObject({
  url: z.string().url().max(500),
  url_pattern: zUrlPattern,
  reset: z.enum(["reload", "new_tab", "none"]),
});
export type RecipeStart = z.infer<typeof zRecipeStart>;
/** Step kinds (SPEC-5 §5.3): what the step does, for the postcondition registry (CORE2-4). */
export const zStepKind = z.enum(["open_url", "search", "open_item", "type", "select", "click", "send", "submit", "play", "gate", "extract"]);
export type StepKind = z.infer<typeof zStepKind>;

/**
 * Replay-lists: a list descriptor (@orchesh/snapshot `SnapEl.list`): container and item markup (tag, role, class, id),
 * e.g. `ul#results>li.result`, `tbody>tr.hit`, `div.shelf~2>div.card`. Markup only, never text.
 */
export const zListKey = z.string().min(1).max(160).regex(/^[A-Za-z0-9_.#~>[\]-]+$/);
/**
 * Replay-lists: a step target that is "item `n` of list `key`" (`k`: the k-th element of the target's role inside that
 * item, 0 = first). Saved only for a click on a value-dependent result list (results of a search the run typed); the
 * replay resolves it on the list as it is then. No text, no value.
 */
export const zListTarget = z.strictObject({ key: zListKey, n: z.int().min(0).max(1000), k: z.int().min(0).max(20).optional() });
export type ListTarget = z.infer<typeof zListTarget>;

export const zRecipeStep = z
  .strictObject({
    id: z.string().regex(/^[a-zA-Z0-9_.-]+$/),
    intent: z.string().max(80),
    page: z.string(),
    target: z.strictObject({
      role: z.string(),
      label: z.array(z.string()).min(1).max(3),
      // Format 4 (RC-6): the strict accessible name, a template ("{contact}"), and the landmark it must sit inside.
      name: z.string().min(1).max(200).optional(),
      within: zLandmark.optional(),
      /** Replay-lists: the item of a value-dependent result list (tried after `name`; alone when the step has no name). */
      list: zListTarget.optional(),
    }).optional(),
    op: zActOp.exclude([zActOp.enum.DONE, zActOp.enum.BLOCKED]).optional(),
    /** Live run 4: a DRAG step's drop place (role + labels, like `target`; never a value). */
    to: z.strictObject({ role: z.string(), label: z.array(z.string()).min(1).max(3) }).optional(),
    file: z.string().regex(/^file\.[a-z0-9_]+$/).optional(),
    gate: zStepGate.nullable().optional(),
    expect: z
      .strictObject({
        state: zFieldState.optional(),
        no_field_error: z.boolean().optional(),
        next_page: z.string().optional(),
        visible_label: z.string().optional(),
      })
      .optional(),
    idempotent: z.boolean().optional(),
    // v3 (TRAINING_LOOP §3): the session value name this step types or chooses; UNBOUND = not matched yet.
    value: z.string().regex(/^(session\.[a-z0-9_]+|UNBOUND)$/).optional(),
    by: zStepBy.optional(),
    option: z.string().optional(),
    // Format 4: the step kind, Recorder-style selector fallbacks (each an alternative list, "aria/<name>" or
    // "text/<text>", templates allowed) and the postcondition (CORE2-4 reads `post`; `page` = the page id after it).
    kind: zStepKind.optional(),
    selectors: z.array(z.array(z.string().min(1).max(200)).min(1).max(3)).max(4).optional(),
    post: z.looseObject({ kind: z.string().max(40) }).optional(),
    /** CORE3-A2: a TYPE into a search box that is followed by Enter (replay sends the same). */
    submit: z.literal(true).optional(),
    /** Feature #8: the file slot this step's download is stored under (`file.gstr2b`); a later UPLOAD step names it. */
    saves_file: z.string().regex(/^file\.[a-z0-9_]{1,60}$/).optional(),
    /** Feature #7: an extract step (no target, no op): the saved extraction map; replay reads the page with it, no AI call. */
    extract: zExtractStep.optional(),
  })
  .superRefine((s, ctx) => {
    // oneOf: exactly one of (gate step) or (action step with op + target + expect)
    const isGate = s.gate != null;
    const isAction = s.op !== undefined && s.target !== undefined && s.expect !== undefined;
    // An extract step carries only its map: no gate, op or target. Every other step is a gate xor an action step.
    const isExtract = s.extract !== undefined;
    const ok = isExtract ? !isGate && s.op === undefined && s.target === undefined : isGate !== isAction;
    if (!ok)
      ctx.addIssue({ code: "custom", message: "step must be either a gate step, an op+target+expect step or an extract step" });
    if ((s.op === zActOp.enum.DRAG) !== (s.to !== undefined))
      ctx.addIssue({ code: "custom", path: ["to"], message: "a DRAG step has `to` (its drop place); no other step has one" });
  });
export type RecipeStep = z.infer<typeof zRecipeStep>;

export const zRecipeRepeat = z.strictObject({
  from: z.string().regex(/^[a-zA-Z0-9_.-]+$/),
  to: z.string().regex(/^[a-zA-Z0-9_.-]+$/),
  count: z.literal("session.repeat_count"),
});
export type RecipeRepeat = z.infer<typeof zRecipeRepeat>;

export const zRecipe = z
  .strictObject({
    /** 4 = recipe v2 (SPEC-5 §5.2). Absent = format 3 (still read and replayed as before). */
    format: z.literal(4).optional(),
    name: z.string().max(80),
    domains: z.array(z.string()).min(1),
    params: z.array(zRecipeParam).max(40).optional(),
    start: zRecipeStart.optional(),
    pages: z.record(z.string().regex(/^[a-zA-Z0-9_.-]{1,40}$/), zRecipePage).optional(),
    steps: z.array(zRecipeStep).min(1),
    branches: z.array(z.strictObject({ when: z.string(), steps: z.array(z.string()) })).optional(),
    /**
     * EXT: an optional loop only code runs. The steps `from`..`to` (by id, in recipe order) run `session.repeat_count` times
     * (a `number` param, 1..20: replay refuses another count). Absent in every old recipe (they parse and sign as before).
     */
    repeat: zRecipeRepeat.optional(),
    questions: z.array(z.strictObject({ step_id: z.string(), question: z.string().max(200) })),
  })
  .superRefine((r, ctx) => {
    // Format 4 (RC-1, RC-10): every {param} a step names is a declared param; a step's page is a declared page; the
    // param names are unique. A format 3 recipe has none of these keys.
    if (r.format === 4) {
      const declared = new Set((r.params ?? []).map((p) => p.name));
      if (declared.size !== (r.params ?? []).length) ctx.addIssue({ code: "custom", path: ["params"], message: "param names repeat" });
      if (!r.start) ctx.addIssue({ code: "custom", path: ["start"], message: "format 4 needs start" });
      r.steps.forEach((s, i) => {
        const texts = [s.intent, s.target?.name, s.target?.within?.name, ...(s.target?.label ?? []), ...(s.selectors ?? []).flat(), JSON.stringify(s.post ?? {})];
        for (const p of texts.flatMap(paramsIn)) {
          if (!declared.has(p)) ctx.addIssue({ code: "custom", path: ["steps", i], message: `{${p}} is not a param` });
        }
        if (r.pages && !s.gate && !Object.hasOwn(r.pages, s.page)) ctx.addIssue({ code: "custom", path: ["steps", i, "page"], message: `${s.page} is not a page` });
      });
    }
    // EXT: a loop names two steps of the recipe in order, and its count is a declared `number` param (format 4 only).
    if (r.repeat) {
      const at = (id: string) => r.steps.findIndex((s) => s.id === id);
      const a = at(r.repeat.from), b = at(r.repeat.to);
      if (a < 0 || b < 0 || a > b) ctx.addIssue({ code: "custom", path: ["repeat"], message: "repeat.from and repeat.to must be steps of the recipe, in order" });
      if (r.format !== 4) ctx.addIssue({ code: "custom", path: ["repeat"], message: "repeat needs format 4" });
      else if (!(r.params ?? []).some((p) => `session.${p.name}` === r.repeat!.count && p.type === "number")) {
        ctx.addIssue({ code: "custom", path: ["repeat", "count"], message: "repeat.count must be a declared number param" });
      }
    }
    // Code-side checks beyond recipe.schema.json: `when` follows the grammar code evaluates (skill-files.ts),
    // and every branch step is a step of the recipe, in one branch only.
    const ids = new Set(r.steps.map((s) => s.id));
    const seen = new Set<string>();
    (r.branches ?? []).forEach((b, i) => {
      try { parseWhen(b.when); } catch (e) {
        ctx.addIssue({ code: "custom", path: ["branches", i, "when"], message: e instanceof Error ? e.message : "bad when" });
      }
      for (const id of b.steps) {
        if (!ids.has(id)) ctx.addIssue({ code: "custom", path: ["branches", i, "steps"], message: `${id} is not a step` });
        if (seen.has(id)) ctx.addIssue({ code: "custom", path: ["branches", i, "steps"], message: `${id} is in two branches` });
        seen.add(id);
      }
    });
  });
export type Recipe = z.infer<typeof zRecipe>;

// legality.schema.json
export const zLegality = z.strictObject({
  domain: z.string(),
  verdicts: z.record(z.string(), zRuleVerdict),
  api_call_allowed: z.boolean(),
  confidence: level,
  excerpts: z.array(z.strictObject({ text: z.string().max(200), location: z.string() })).max(2),
  summary: z.string().max(300),
});
export type Legality = z.infer<typeof zLegality>;

// summary.schema.json
export const zChangeSummary = z.strictObject({
  headline: z.string().max(100),
  changes: z.array(z.string().max(160)),
  risk: level,
});

// ext-messages.schema.json: the v3 frame validator is ext-protocol.ts (zClientFrame / zServerFrame).

// Teach trace (B5.8): extension recorder -> `POST /api/extension/teach/:sessionId/trace` (B6.2 validates with
// the same schemas). No JSON schema file: these are the source. Value-blind: element ids, bind names, roles,
// labels and states only; never a typed value or its hash (R2, R3).
const zHash = z.string().regex(/^[0-9a-f]{16}$/); // fnv64() output
const zBindName = z.string().regex(/^session\.[a-z0-9_]+$/); // same as zAct.bind
const zShortText = z.string().max(200);

/** Snapshot roles (`Role` in @orchesh/snapshot; the recorder checks the two stay equal). */
export const zTraceRole = z.enum([
  "textbox", "combobox", "checkbox", "radio", "file", "button", "tab", "link", "heading", "error", "text",
]);

/** Value-blind snapshot as it travels in a trace. `text_hashes` is always empty: traces go to S3 and the AI. */
const zTraceSnapshot = z.strictObject({
  page_sig: zHash,
  url_path: z.string().max(2048),
  els: z
    .array(
      z.strictObject({
        id: z.int().min(0),
        role: zTraceRole,
        label: zShortText.optional(),
        shape: z.strictObject({ len: z.int().min(0), digits: z.boolean(), num: z.literal(true).optional() }).optional(),
        state: zFieldState.optional(),
        secret: z.literal(true).optional(),
        opts: z.int().min(0).optional(),
        options: z.array(zShortText).max(2000).optional(),
        selected: zShortText.optional(),
        /** Stable site-written id of a control with no label (@orchesh/snapshot `SnapEl.key`, D-150). */
        key: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
        /** A list / grid row shown as a button (@orchesh/snapshot `SnapEl.row`), same as engine/frames.ts (M3 C3). */
        row: z.literal(true).optional(),
        /** FAST-LEARN C6: wholly outside the viewport (@orchesh/snapshot `SnapEl.off`). */
        off: z.literal(true).optional(),
        dir: z.enum(["in", "out"]).optional(),
        reg: z.string().max(32).optional(),
        /** CORE3-A2: a search box / search-form button by markup (@orchesh/snapshot `SnapEl.search`). */
        search: z.literal(true).optional(),
        /** CORE3-B5: on a search box: Enter may be pressed here (`SnapEl.enter`, the shared `mayPressEnterOn`). */
        enter: z.literal(true).optional(),
        /** CORE3-B5: on a search box: the path its form sends to (`SnapEl.action`). */
        action: z.string().max(200).regex(/^\/[^?#]*$/).optional(),
        /** Live run 4: a draggable item or inside one (`SnapEl.drag`, markup only). */
        drag: z.literal(true).optional(),
        /** Live run 7: a link to a playlist / Mix (`SnapEl.playlist`, markup only). */
        playlist: z.literal(true).optional(),
        /** Replay-lists: list markup descriptor and item place (`SnapEl.list` / `SnapEl.item`). */
        list: zListKey.optional(),
        item: z.int().min(0).max(10_000).optional(),
      }),
    )
    .max(5000),
  text_hashes: z.array(zHash).max(0),
});

const traceBase = { page_sig: zHash, snapshot: zTraceSnapshot };
const traceTarget = z.int().min(0);
/** TYPE and unmatched SELECT: one bind name, or `bind: null` + `unmatched: true` (side panel asks the user). */
const bindMatch = { bind: zBindName.nullable().optional(), unmatched: z.literal(true).optional() };

export const zTraceEvent = z
  .discriminatedUnion("type", [
    z.strictObject({ type: z.literal("NAVIGATE"), host: z.string().regex(/^[a-z0-9.-]{1,253}(:\d{1,5})?$/), ...traceBase }),
    z.strictObject({ type: z.literal(zActOp.enum.CLICK), target: traceTarget, ...traceBase }),
    z.strictObject({ type: z.literal(zActOp.enum.TYPE), target: traceTarget, ...bindMatch, ...traceBase }),
    z.strictObject({ type: z.literal(zActOp.enum.SELECT), target: traceTarget, option: zShortText.optional(), ...bindMatch, ...traceBase }),
    z.strictObject({ type: z.literal(zActOp.enum.UPLOAD), target: traceTarget, file_selected: z.literal(true), ...traceBase }),
    /** TR2: the user did a gate here; what happened inside it is not recorded. */
    z.strictObject({ type: z.literal("GATE"), kind: zGateKind, ...traceBase }),
  ])
  .refine((e) => {
    if (e.type !== zActOp.enum.TYPE && e.type !== zActOp.enum.SELECT) return true;
    if (e.type === zActOp.enum.SELECT && e.option !== undefined) return e.bind === undefined && e.unmatched === undefined;
    return typeof e.bind === "string" ? e.unmatched === undefined : e.bind === null && e.unmatched === true;
  }, "bind xor unmatched (SELECT: option xor bind)");
export type TraceEvent = z.infer<typeof zTraceEvent>;

/** Upload body for `POST /api/extension/teach/:sessionId/trace`. */
export const zTrace = z.strictObject({ events: z.array(zTraceEvent).min(1).max(5000) });
export type Trace = z.infer<typeof zTrace>;

/** Bind hashes for the local bind match: hash = fnv64(salt + normalised session value), see the extension recorder. */
export const zBinds = z.array(z.strictObject({ bind: zBindName, hash: zHash })).max(1000);
export type Binds = z.infer<typeof zBinds>;

/**
 * loop 8.5: thumbs up/down on the `result` card. Ids and fixed codes only, never free text, never sent to the AI.
 * A reason goes only with a thumbs down.
 */
export const zRunFeedback = z
  .strictObject({ runId: z.uuid(), vote: zFeedbackVote, reason: zFeedbackReason.optional() })
  .refine((f) => f.vote === "down" || f.reason === undefined, { message: "A reason goes only with a thumbs down." });
