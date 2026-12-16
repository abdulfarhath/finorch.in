import { z } from "zod";
import { ENUMS } from "./shared-shim";
import { zReplyChips } from "@orchesh/shared";
import { zTemplateAction } from "./actions";
import { ROUTE_ACTIONS, ROUTE_EXTRAS } from "../../lib/route-skill-check";
import { zApprovalPart, zDraftPart } from "./gate-card-schemas";

/**
 * The 17 answer templates (docs/product/TEMPLATES.md §3), v1.
 *
 * Each template has two data schemas:
 *  - `ai`   = exactly the plan's schema (strict). This is what a producer (AI tool call or code) may send.
 *  - `data` = `ai` + an optional `facts` object that ONLY the server enricher adds (T4: facts from the DB).
 *    Stored messages and the renderer use `data`. AI output is parsed with `ai`, so the AI can never
 *    inject facts (counts, tokens, masked values, file names).
 *
 * Deviations from the plan text (safer, same shape): ids are capped at 128 chars, strings without a cap
 * get one, and URLs must be http(s) (the plan's `z.string().url()` would accept `javascript:`).
 */

// ---- shared types (TEMPLATES.md §2) ----
export const Id = z.string().min(1).max(128);
const Short = z.string().max(120);
const HttpUrl = z.url({ protocol: /^https?$/ }).max(2000);
const IsoDate = z.iso.datetime({ offset: true });
const Tokens = z.number().int().min(0);
const Palette = z.enum(ENUMS.agentPalette);
const StepMethod = z.enum(ENUMS.stepMethod);
const RunStatus = z.enum(ENUMS.runStatus);
const Verdict = z.enum(ENUMS.ruleVerdict);

/** Officer/soldier facts the enricher joins by id. */
const AgentFacts = z.strictObject({ name: Short, palette: Palette });
const SubagentFacts = z.strictObject({
  name: Short,
  version: z.number().int().min(1),
  signed: z.boolean(),
  status: z.enum(["ready", "draft"]),
  lastRunAt: IsoDate.nullable(),
  avgTokens: Tokens.nullable(),
});

function withFacts<A extends z.core.$ZodShape, F extends z.core.$ZodShape>(
  ai: z.ZodObject<A, z.core.$strict>,
  facts: z.ZodObject<F, z.core.$strict>,
) {
  return { ai, facts, data: ai.extend({ facts: facts.optional() }) };
}

// ---- 3.1 agent_suggest ----
export const agentSuggest = withFacts(
  z.strictObject({
    agentId: Id,
    subagentId: Id,
    context: z.strictObject({ label: z.string().max(80) }).optional(),
    taskText: z.string().max(200),
    confidence: z.number().min(0).max(1),
  }),
  z.strictObject({ agent: AgentFacts.nullable(), subagent: SubagentFacts.nullable() }),
);

// ---- 3.2 agent_create ----
export const agentCreate = withFacts(
  z.strictObject({
    suggestedName: z.string().min(2).max(40),
    description: z.string().max(160),
    taskText: z.string().max(200),
  }),
  z.strictObject({
    agentCount: z.number().int().min(0),
    closest: z.strictObject({ name: Short, score: z.number().min(0).max(1) }).nullable(),
  }),
);

// ---- 3.3 subagent_pick ----
export const subagentPick = withFacts(
  z.strictObject({
    taskText: z.string().max(200),
    options: z.array(z.strictObject({ subagentId: Id, why: z.string().max(80) })).min(2).max(5),
    allowTeachNew: z.boolean().default(true),
  }),
  z.strictObject({
    /** Keyed by subagentId. */
    subagents: z.record(Id, SubagentFacts.extend({ agent: AgentFacts })),
  }),
);

// ---- 3.4 teach ----
export const teach = withFacts(
  z.strictObject({
    taskText: z.string().max(200),
    agentId: Id.optional(),
    startUrl: HttpUrl.optional(),
  }),
  z.strictObject({
    agent: AgentFacts.nullable(),
    /** Saved rule for the start site, if any (e.g. "human for submit"). */
    siteRule: z.strictObject({ domain: z.string().max(253), action: Short, verdict: Verdict }).nullable(),
    /** A1: the order's site has no confirmed rule yet: the card says so (the rule card comes after start training). */
    newSite: z.string().max(253).nullable().optional(),
    replayTokens: z.strictObject({ min: Tokens, max: Tokens }).nullable(),
    uploadTypes: z.array(z.string().max(40)).max(10),
  }),
);

// ---- 3.5 run_progress ----
export const runProgress = withFacts(
  z.strictObject({ runId: Id }),
  z.strictObject({
    runLabel: Short, // e.g. "run 205"
    title: Short, // e.g. "GST / registration"
    who: Palette,
    mode: z.enum(ENUMS.runMode),
    status: RunStatus,
    steps: z
      .array(
        z.strictObject({
          no: z.number().int().min(1),
          title: Short,
          method: StepMethod.nullable(),
          status: z.enum(["todo", "running", "waiting", "done", "failed"]),
          tokens: Tokens.nullable(),
          note: Short.optional(),
        }),
      )
      .max(200),
    totalSteps: z.number().int().min(0),
    tokens: Tokens,
    elapsedSec: z.number().int().min(0),
    /** M5 C6: the intent of the step the run works on now (running only); the card shows it as "searching …". */
    now: Short.nullable().optional(),
    /** Owner 6 Dec 2026: the chat's plan as a live checklist. `you`: the user's step and the run waits for it. */
    plan: z.array(z.strictObject({ text: Short, state: z.enum(["todo", "now", "done", "you"]) })).max(8).optional(),
    /** M12 J10: "on <page> · <control>" (say.ts seenLine) from the last act's value-blind facts; null once ended. */
    seen: Short.nullable().optional(),
  }),
);

// ---- 3.6 your_turn ----
export const Checkpoint = z.enum([
  "LOGIN", "CAPTCHA", "OTP", "AADHAAR_OTP", "GSK_VISIT", "DSC", "EVC", "PAYMENT", "SUBMIT", "REVIEW", "OTHER",
]);
export const yourTurn = withFacts(
  z.strictObject({
    runId: Id,
    stepNo: z.number().int(),
    kind: Checkpoint,
    instructions: z.array(z.string().max(120)).min(1).max(6),
    needsInput: z.strictObject({ label: z.string().max(80), pattern: z.string().max(200).optional() }).optional(),
    /** CORE2-5 phase 2: a run held for its tab or browser: the card offers [use this tab] (re-pin to the tab in front). */
    useTab: z.literal(true).optional(),
  }),
  z.strictObject({
    runLabel: Short, title: Short, who: Palette, openedAt: IsoDate, deadlineAt: IsoDate.nullable(),
    /** M5 C4: host of the run's tab (or the outside page it moved to); the card names the site ("Sign in to <site>"). */
    site: z.string().max(253).nullable().optional(),
  }),
);

// ---- 3.7 field_review ----
export const fieldReview = withFacts(
  z.strictObject({
    runId: Id,
    section: z.string().max(60),
    fields: z.array(z.strictObject({ key: z.string().max(120), label: z.string().max(120) })).min(1).max(60),
  }),
  z.strictObject({
    runLabel: Short,
    /** Keyed by field key. Values are masked by the server (T7); a reveal is a separate audited action. */
    values: z.record(
      z.string().max(120),
      z.strictObject({
        valueMasked: z.string().max(200).nullable(), // null = empty
        source: z.enum(ENUMS.sessionValueSource),
        sourceNote: Short.optional(), // e.g. "pan card"
        check: z.strictObject({ ok: z.boolean(), word: z.string().max(40) }),
      }),
    ),
    /** M10 I7: host of the run's tab; the sentence names the site and its button ("I pressed Send" on a message site). */
    site: z.string().max(253).nullable().optional(),
  }),
);

// ---- 3.8 rule_confirm ----
export const ruleConfirm = withFacts(
  z.strictObject({
    domain: z.string().max(253),
    action: z.string().max(60),
    proposal: Verdict,
    reason: z.string().max(200),
    sources: z.array(z.strictObject({ title: z.string().max(120), url: HttpUrl })).max(3),
    runId: Id.optional(),
    /** A5: a training start waits for this site's rule ("after allow, training opens it"). */
    held: z.boolean().optional(),
  }),
  z.strictObject({
    existingRules: z.array(z.strictObject({ action: Short, verdict: Verdict })).max(20),
    lastCheckedAt: IsoDate.nullable(),
  }),
);

// ---- 3.9 save_subagent ----
export const saveSubagent = withFacts(
  z.strictObject({
    draftSkillId: Id,
    name: z.string().min(2).max(40),
    description: z.string().max(160),
    placement: z
      .array(
        z.strictObject({
          agentId: Id.optional(),
          newAgentName: z.string().max(40).optional(),
          score: z.number().min(0).max(1),
        }),
      )
      .min(1)
      .max(3),
  }),
  z.strictObject({
    runLabel: Short,
    /** Keyed by agentId. */
    agents: z.record(Id, AgentFacts),
    /** Palette a new officer would take (next in ENUMS.agentPalette). */
    nextPalette: Palette,
    steps: z.array(z.strictObject({ no: z.number().int().min(1), title: Short, by: z.enum(ENUMS.stepBy) })).max(200),
    replayTokens: z.strictObject({ min: Tokens, max: Tokens }),
  }),
);

// ---- 3.10 result ----
export const result = withFacts(
  z.strictObject({
    runId: Id,
    summary: z.string().max(200),
    refLabel: z.string().max(40).optional(),
    /** loop 9.6: a learning run's draft; the card shows the name field and [Save] (takes over from save_subagent). */
    save: z.strictObject({
      draftSkillId: Id, name: z.string().min(2).max(40), agentId: Id,
      /** D-rev20 (review 8): no chat agent and not one site agent: the user picks the agent once ([Save] places it). */
      choices: z.array(z.strictObject({ agentId: Id, name: z.string().min(1).max(60) })).min(1).max(6).optional(),
      /** D-fixg: a saved skill of the same site and action: [Update <name>] (this draft = its next version) or [Save as new]. */
      similar: z.strictObject({ subagentId: Id, name: z.string().min(1).max(40) }).optional(),
    }).optional(),
  }),
  z.strictObject({
    runLabel: Short,
    title: Short,
    who: Palette,
    /** loop 9.4: name of the agent the run's subagent is saved under (null for a learning run); absent on old cards. */
    agent: Short.nullable().optional(),
    status: RunStatus,
    durationSec: z.number().int().min(0),
    refValue: z.string().max(80).nullable(),
    stepsByMethod: z.partialRecord(StepMethod, z.number().int().min(0)),
    tokens: Tokens,
    evidence: z
      .array(
        z.strictObject({
          id: Id,
          kind: z.enum(ENUMS.evidenceKind),
          label: Short,
          sizeBytes: z.number().int().min(0),
        }),
      )
      .max(50),
    /** M12 J11 (all optional: older cards): the run's mode and host, its saved steps (intents, value-blind), the
     * estimate for a replay of the saved script (about N tokens), and the saved subagent's name once [Save] ran. */
    mode: z.enum(ENUMS.runMode).optional(),
    site: z.string().max(253).nullable().optional(),
    did: z.array(z.strictObject({ text: Short, by: z.enum(["ai", "you", "gate"]), gate: Short.optional() })).max(200).optional(),
    replayTokens: Tokens.nullable().optional(),
    savedAs: Short.nullable().optional(),
  }),
);

// ---- 3.11 error ----
export const ErrorCode = z.enum([
  "KEY_FAILED", "LIMIT_REACHED", "PAGE_CHANGED", "PORTAL_DOWN", "RULE_STOP",
  "SIGNATURE_INVALID", "CONNECTION_EXPIRED", "TIMEOUT", "UNKNOWN",
  "NO_CREDIT", // D-r15: the AI account that holds the key has no credit left
]);
export const error = withFacts(
  z.strictObject({
    code: ErrorCode,
    message: z.string().max(200),
    runId: Id.optional(),
    canRetry: z.boolean(),
  }),
  z.strictObject({
    runLabel: Short.nullable(),
    stepNo: z.number().int().min(1).nullable(),
    stepTitle: Short.nullable(),
    at: IsoDate,
    retryCount: z.number().int().min(0),
    stopped: z.boolean(), // red edge only when the run stopped
    paused: z.boolean().optional(), // the run waits (paused), it did not fail: "paused", resume on the run page
  }),
);

// ---- 3.12 missing_data ----
export const MissingType = z.enum([
  "text", "pan", "gstin", "ifsc", "tan", "cin", "din", "pincode", "email", "phone", "date", "file", "choice",
  // M12 J4: a secret (password): masked input, never shown back, "save for next time" (default: only this run)
  "password",
]);
export const missingData = withFacts(
  z.strictObject({
    runId: Id.optional(),
    items: z
      .array(
        z.strictObject({
          key: z.string().max(120),
          label: z.string().max(120),
          type: MissingType,
          choices: z.array(z.string().max(80)).max(50).optional(),
        }),
      )
      .min(1)
      .max(10),
  }),
  z.strictObject({ runLabel: Short.nullable() }),
);

// ---- 3.13 table ----
const Cell = z.union([z.string().max(500), z.number(), z.null()]);
export const table = withFacts(
  z.strictObject({
    title: z.string().max(80),
    columns: z
      .array(
        z.strictObject({
          key: z.string().max(60),
          label: z.string().max(60),
          kind: z.enum(["text", "number", "date", "status", "link"]).default("text"),
        }),
      )
      .min(1)
      .max(8),
    rows: z.array(z.record(z.string().max(60), Cell)).max(200),
    source: z.strictObject({ query: z.string().max(60) }).optional(),
  }),
  z.strictObject({ total: z.number().int().min(0) }),
);

// ---- 3.14 chart ----
export const chart = withFacts(
  z.strictObject({
    title: z.string().max(80),
    kind: z.enum(["bar", "line", "stacked"]),
    query: z.enum(["tokens_by_day", "tokens_by_subagent", "runs_by_status", "replay_share", "browser_minutes"]),
    range: z.enum(["7d", "30d", "90d"]),
  }),
  z.strictObject({
    unit: z.string().max(20),
    series: z.array(z.string().max(40)).min(1).max(6),
    points: z.array(z.strictObject({ label: z.string().max(40), values: z.array(z.number()).max(6) })).max(120),
  }),
);

// ---- 3.15 compare ----
export const compare = withFacts(
  z.strictObject({
    title: z.string().max(80),
    options: z
      .array(z.strictObject({ name: z.string().max(60), points: z.array(z.string().max(80)).max(6) }))
      .min(2)
      .max(4),
    recommendation: z.string().max(120).optional(),
  }),
  z.strictObject({}),
);

// ---- 3.16 file_card ----
export const fileCard = withFacts(
  z.strictObject({ fileId: Id, note: z.string().max(120).optional() }),
  z.strictObject({
    name: z.string().max(200),
    type: z.string().max(80),
    sizeBytes: z.number().int().min(0),
    source: z.enum([...ENUMS.sessionValueSource, ...ENUMS.evidenceKind]),
    fromLabel: Short.nullable(), // e.g. "run 205"
    uploadedAt: IsoDate,
    deleteAfter: IsoDate.nullable(),
    masked: z.boolean(),
  }),
);

// EXT (lane X): one row of the end card's diff (engine/step-diff.ts): the op, the value's label, the target's label.
const zDiffStep = z.strictObject({ act: Short, value: Short.optional(), target: Short.optional() });
const zDiffRow = z.strictObject({ op: z.enum(["add", "change", "remove"]), step: zDiffStep, was: zDiffStep.optional(), atEnd: z.literal(true).optional() });

// ---- 3.17 text ----
// M6 E3: no guessing fields (`newOrder` "stop it and do my new order" and `newTask` "new task" are gone): a new
// order is a new chat. `otherChat` (M6 E4) / `pageLoad` (M3 C3) / `memory` / `known`: see below.
const ListRowStatus = z.enum(["queued", "running", "done", "failed", "needs_you"]);
/** #6: the list card's facts: names, labels, counts and statuses only (never a cell value, R2). */
const zListFacts = z.strictObject({
  name: Short,
  fileName: Short,
  status: z.enum(["ready", "running", "paused", "stopped", "done"]),
  stopOnFail: z.boolean(),
  total: z.number().int().min(0).max(1000),
  counts: z.strictObject({ queued: z.number().int().min(0), running: z.number().int().min(0), done: z.number().int().min(0), failed: z.number().int().min(0), needs_you: z.number().int().min(0) }),
  rows: z.array(z.strictObject({ no: z.number().int().min(1), status: ListRowStatus, note: z.string().max(200).nullable(), runId: Id.nullable() })).max(200),
  map: z.array(z.strictObject({ header: z.string().max(60), label: z.string().max(60) })).max(50),
  wantsNext: z.boolean(),
  resumable: z.boolean(),
  ended: z.number().int().min(0),
});

const textBase = withFacts(
  z.strictObject({
    markdown: z.string().max(1200),
    /**
     * M6 E4: another chat of this user has an open run: [go to it] (that chat, or the run page when it has no chat)
     * and [stop it] (stops only that run, then starts `taskText` in this chat). Code only.
     */
    otherChat: z.strictObject({ runId: Id, chatId: Id.optional(), taskText: z.string().min(1).max(400) }).optional(),
    /** M3 C3: the run cannot read its page yet: [try again] and [I opened it]. */
    pageLoad: z.strictObject({ runId: Id }).optional(),
    /** Feature #7 (D-ext4): the file an extract step wrote: one [Download] link to /api/extract/<id> (the owner's own file, RLS). Code only. */
    extract: z.strictObject({
      fileId: z.uuid(),
      /**
       * Run 3: a one-row read (a fact the order asked for, "251k stars") shown to the owner beside its page label. Code only;
       * never in `markdown`, so the brain's one line for this card (cardLine) never holds a value (R2).
       */
      answer: z.array(z.strictObject({ label: z.string().max(120), value: z.string().max(600) })).min(1).max(8).optional(),
    }).optional(),
    /** M8 F3: "done" but the page did not change: [yes] continues anyway (done_anyway), [no] keeps waiting. */
    doneAsk: z.strictObject({ runId: Id, stepId: z.string().min(1).max(64).optional() }).optional(),
    /** M5 D3: a rule just kept: [forget] (approved) or [keep this] (proposed from a hint). */
    memory: z.strictObject({ memoryId: Id, ask: z.enum(["forget", "keep"]) }).optional(),
    /**
     * M5 D4: a new order fits a saved subagent by intent: [run it] (run_start) and [learn again] (teach_start).
     * Code only: the router drops it from an AI card (route-pick.ts aiPick).
     */
    known: z.strictObject({
      subagentId: Id,
      name: Short,
      taskText: z.string().min(1).max(200),
      agentId: Id.optional(),
      startUrl: z.url({ protocol: /^https?$/ }).max(2000).optional(),
      /** D-rev28: the router's reading of the order's action (ROUTE_ACTIONS), stored on the run [run it] starts. */
      orderAction: z.enum(ROUTE_ACTIONS).optional(),
      /** D-fixg: how many times the order asks for (2 to 20, as the router read it); [run it] never drops it. */
      repeatCount: z.number().int().min(2).max(20).optional(),
      /** CORE3-VALS: a run started in this chat, so the offer is over: both buttons are hidden. */
      closed: z.literal(true).optional(),
    }).optional(),
    /**
     * FIND (layer 4): the finder is not sure which saved skill the order means: "Use <name>?" [Yes] [Other skill] [Learn new].
     * `subagentId` = the candidate; `others` = the skills under [Other skill]. The order text stays here (never sent back by the client).
     * Code only: the router drops it from an AI card.
     */
    pick: z.strictObject({
      subagentId: Id,
      name: Short,
      taskText: z.string().min(1).max(200),
      others: z.array(z.strictObject({ subagentId: Id, name: Short })).max(12),
      agentId: Id.optional(),
      startUrl: z.url({ protocol: /^https?$/ }).max(2000).optional(),
      orderAction: z.enum(ROUTE_ACTIONS).optional(),
      /** Round 2: the model read the order as "the skill plus more" (never from the client): [Yes] goes through the extend offer, as on the known card. */
      fit: z.literal("extends").optional(),
      extra: z.array(z.enum(ROUTE_EXTRAS)).max(3).optional(),
      repeatCount: z.number().int().min(1).max(1000).optional(),
      /** An answer was given (or a run started here): the question is over, the buttons are hidden. */
      closed: z.literal(true).optional(),
    }).optional(),
    /**
     * EXT (lane X): the order asks for MORE than the saved skill does: [Use skill + learn the extra] (extend_start),
     * [Learn from scratch] (teach_start) and [Just replay] (run_start). Code only; it never starts a run by itself.
     * `repeatCount` is read by code on the server at the press (a stored number, never the client's).
     */
    extend: z.strictObject({
      subagentId: Id,
      name: Short,
      taskText: z.string().min(1).max(200),
      agentId: Id.optional(),
      startUrl: z.url({ protocol: /^https?$/ }).max(2000).optional(),
      orderAction: z.enum(ROUTE_ACTIONS).optional(),
      extra: z.array(z.enum(ROUTE_EXTRAS)).max(3),
      /** The skill's live version when the card was made: the press compares it, a changed skill is refused (L-1). */
      skillId: Id.optional(),
      repeatCount: z.number().int().min(1).max(1000).optional(),
      /** A run started in this chat: the offer is over, the buttons are hidden (closeKnownCards). */
      closed: z.literal(true).optional(),
    }).optional(),
    /**
     * EXT (lane X): the end card of an extend run: what changed (labels only, R2) and [Update] / [Save as new skill] /
     * [Don't save] (extend_finish). `def` = the button code highlights (engine/step-diff.ts). `decided` = the choice made.
     */
    extendResult: z.strictObject({
      runId: Id,
      name: Short,
      kept: z.number().int().min(0).max(1000),
      rows: z.array(zDiffRow).max(12),
      more: z.number().int().min(0).max(1000).optional(),
      loop: z.literal(true).optional(),
      def: z.enum(["update", "new"]),
      decided: z.strictObject({ choice: z.enum(["update", "new", "none"]), name: Short.optional(), version: z.number().int().min(1).optional() }).optional(),
    }).optional(),
    /**
     * #6 loop over a list: the list card ([Start] / [Pause] / [Resume] / [Stop], the row table, the CSV download). Code only
     * (route-pick CODE_ONLY). The JSON carries the id; the rows, counts and the column map are facts read from the DB.
     */
    list: z.strictObject({ listId: Id }).optional(),
  }),
  z.strictObject({ list: zListFacts.optional() }),
);

/**
 * M10 I2: up to 3 small buttons under the brain's reply, the first one primary. Each is an existing template action
 * (T6: a button never runs AI text; runAction checks it again). Code only: in `data`, not in the `ai` schema, so the
 * show_card tool never offers it and an AI card with it fails its check.
 */
// M12 J8: max 4 (ask_choice gives 2-4 options, each a `say` button).
export const textButtons = z.array(z.strictObject({ label: z.string().min(1).max(40), action: zTemplateAction })).min(1).max(4);
/**
/**
 * Panel feature 1: the agent's reply chips (1-3, <= 24 chars, none naming a stop-list act; @orchesh/shared reply-chips).
 * Panel spec 3 + 4: the approval card and the draft card (gate-card-schemas.ts). Code only (in `data`, never in the `ai` schema);
 * their state changes in place (lib/cards/gate-card-state.ts).
 */
export const text = {
  ...textBase,
  data: textBase.data.extend({
    buttons: textButtons.optional(),
    chips: zReplyChips.optional(),
    /** Panel feature 2: this card is the one question after a 👎 on message `messageId` (code only; no chips, no details). */
    feedbackAsk: z.strictObject({ messageId: Id }).optional(),
    approval: zApprovalPart.optional(),
    draft: zDraftPart.optional(),
    /**
     * D-startcard1: the chat-start card "How should I do this?" (code only). Its `buttons` are the places (`where_pick`); `pick` is
     * the one drawn first, `off` the places the balance does not cover (drawn disabled), `picked` the answer (the card then shows one
     * line), `closed` = the start it held is gone (a newer order, a restart).
     */
    where: z.strictObject({
      pick: z.enum(["local", "server"]),
      off: z.array(z.enum(["local", "server"])).max(2).optional(),
      picked: z.enum(["local", "server"]).optional(),
      remembered: z.literal(true).optional(),
      closed: z.literal(true).optional(),
    }).optional(),
  }).superRefine((d, ctx) => {
    // Owner 15 Dec 2026: a PAYMENT / DSC / EVC card is the user's own step. No button on it ever approves, presses or sends
    // (no approve_click, no draft_send, no act word): its buttons are Take control, Not now and Hand back only.
    if (!d.approval || d.approval.kind === "SUBMIT") return;
    const bad = (d.buttons ?? []).some((b) => b.action.type === "approve_click" || b.action.type === "draft_send" || b.action.type === "approve_tool");
    if (bad || d.approval.act !== undefined) ctx.addIssue({ code: "custom", message: "a payment, DSC or EVC card has no approve button", path: ["buttons"] });
  }),
};

export type AgentSuggestData = z.infer<typeof agentSuggest.data>;
export type AgentCreateData = z.infer<typeof agentCreate.data>;
export type SubagentPickData = z.infer<typeof subagentPick.data>;
export type TeachData = z.infer<typeof teach.data>;
export type RunProgressData = z.infer<typeof runProgress.data>;
export type YourTurnData = z.infer<typeof yourTurn.data>;
export type FieldReviewData = z.infer<typeof fieldReview.data>;
export type RuleConfirmData = z.infer<typeof ruleConfirm.data>;
export type SaveSubagentData = z.infer<typeof saveSubagent.data>;
export type ResultData = z.infer<typeof result.data>;
export type ErrorData = z.infer<typeof error.data>;
export type MissingDataData = z.infer<typeof missingData.data>;
export type TableData = z.infer<typeof table.data>;
export type CompareData = z.infer<typeof compare.data>;
export type FileCardData = z.infer<typeof fileCard.data>;
export type TextData = z.infer<typeof text.data>;
