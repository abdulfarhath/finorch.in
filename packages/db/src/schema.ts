/**
 * Orchesh schema — every table in docs/10 §2 with the common columns (docs/10 §0).
 * Enums come from ./gen/enums.ts only. PII lives only in pii_vault as ciphertext.
 * RLS (enable + force + policy) is added in the migrations, not here.
 */
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn, bigint, boolean, check, customType, index, integer, jsonb, numeric, pgTable, primaryKey, real, text, timestamp, unique, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";
import type { AiProvider, CreditKind, ExtractionMap, HandoverKind, RecipeStep, WorkflowBlockState, WorkflowDefinition, WorkflowRunStatus, WorkflowTrigger } from "@orchesh/shared";
import type { TeachDraft } from "./teach.ts";
import {
  aiPurposeEnum, evidenceKindEnum, feedbackReasonEnum, feedbackVoteEnum, ruleVerdictEnum, runModeEnum, runStatusEnum, sessionValueSourceEnum, stepMethodEnum,
  taskStateStatusEnum, memoryScopeEnum, memorySourceEnum, memoryStatusEnum,
} from "./gen/enums.ts";
import { uuidv7 } from "./uuidv7.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

/**
 * Common columns for every table. No retention class or legal hold (F-17): session data is deleted after
 * `users.settings.sessionRetentionDays`; only tables that expire on their own carry `delete_after`.
 */
const base = () => ({
  id: uuid("id").primaryKey().$defaultFn(uuidv7),
  orgId: uuid("org_id"), // unused in v1 (teams are v2)
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
});

/** Common columns + owner. RLS filters on user_id. */
const owned = () => ({
  ...base(),
  userId: uuid("user_id").notNull().references(() => users.id),
});

const approval = () => ({
  approvedBy: uuid("approved_by").references(() => users.id),
  approvedAt: ts("approved_at"),
});

/**
 * Outer-loop memory that must survive an app restart (engine/loop.ts): pauses already taken, the step the loop
 * looked at last, the off-page wait count. Step ids and page signatures only, never values.
 */
export interface RunLoopState {
  /** D-rev28: the action of the order that started this run (ROUTE_ACTIONS word), stored at creation; words for the
   *  live run are compared with it (same task / another task). Copied by retry and run again. */
  orderAction?: string;
  /** CORE3 A3: the user chose [for this task] once: words for this run are the same task from now on (no question). */
  sameTaskOk?: boolean;
  /** SUBMIT steps whose field_review stop was taken (F-09: the user checks fields before submit). */
  reviewed?: string[];
  /** New page signatures already paused on (portal release, docs/04 §3). */
  watched?: string[];
  /** Step the loop looked at last. */
  current?: string;
  /** Autofill: polls spent waiting for this step's page. */
  offPage?: { stepId: string; polls: number };
  /** Step whose act was sent and has no step row yet: after a restart the act may have run, so it is never sent again. */
  inFlight?: string;
  /** Model requests the step has used (R4: the cap of 3 holds across pauses, reconnects and restarts). */
  turns?: { stepId: string; n: number };
  /** Saved steps of the run's skill that apply to this session (branch steps that are off excluded); the shell's "n of m". */
  stepsTotal?: number;
  /** Replay (FX6.1): the run_progress card was written. */
  announced?: boolean;
  /** Replay (FX6.1): real changes found while repairing (new gate / new field); they become one draft version at the end. */
  repairs?: RepairNote[];
  /** Replay (FX6.1): id of the draft skill version made from `repairs` ("none" when no draft could be made). */
  drafted?: string;
  /** CORE2-3 (RC-4): a format 4 replay reloaded its start page before its first step. */
  reset?: boolean;
  /** CORE2-3 (RC-8, RC-9): the step this replay could not do after self-heal (it went to repair); counts for a re-learn. */
  needsRepair?: string;
  /** 9 Dec: why `needsRepair` was set when the page was only still loading (0 controls): such a replay does not count for a re-learn. */
  repairWhy?: "page_loading";
  /**
   * Feature #7 (W6): the extract step's retry state after a lost connection: how many times the page did not answer
   * (capped, then the owner does the step) and the first page's key of the first attempt (a retry that starts on another
   * page is flagged "starts later"). Page keys are hashes, never a value. Cleared on success, on another failure and on another step.
   */
  extractTry?: { stepId: string; lost: number; firstKey?: string };
  /** CORE2-3 (RC-5): signature of the page a format 4 replay's approve gate opened on (the [Yes] click checks that page). */
  approveSig?: string;
  /** D-rev34: the open approve gate's button label (interface text), so the controller names it when the engine is away. */
  approveLabel?: string;
  /**
   * D-stop (login by code): a replay's LOGIN gate whose saved password code filled on a plain login page: the Login button code
   * presses (engine/approve.ts approveCheck `login`). Interface text only (role + label or key), never a value.
   */
  loginPress?: { gateId: string; sig: string; target: { role: string; label?: string; key?: string } };
  // Keys the run page reads (apps/web/src/lib/run-view.ts checks them with zod on read; all optional).
  /** Draft skill the run's steps went into (training: runs.skill_id; replay: `drafted` when a repair draft exists). */
  draftSkillId?: string;
  /** Training: the explorer's guess of how many steps the task needs ("n of about m saved"). */
  stepsExpected?: number;
  /** Host the run is on ("services.gst.gov.in"). Replay: the recipe's first domain. */
  site?: string;
  /** Receipt or reference number the result page shows (ARN, order id). Never a session value. */
  receiptRef?: string;
  /** Value names (`session.x`) the run types; field review lists these. Missing = every session value. */
  valuesUsed?: string[];
  /**
   * Owner 6 Dec 2026: the plan the chat showed ("Open a chat app", "Search chinnu", …, "You press Send"), max 8 items,
   * drawn as a live checklist on the run card. `planDone`: the highest item a step with a PASSED postcondition matched
   * (CORE2-4 PC-1: never the model's claim); `planAt`: the item of the act in flight. Words only, never a value.
   */
  plan?: string[];
  planDone?: number;
  planAt?: number;
  /** Per step (run_steps.step_id): the explorer's intent text, the tokens it used and who did it. */
  stepInfo?: Record<string, { intent?: string; label?: string; tokens?: number; by?: "ai" | "you" | "gate" }>;
  /** The training loop's own durable state (engine/training.ts). */
  training?: TrainingLoopState;
  /**
   * EXT / D-cc2 (7 Dec 2026): the one Yes that covers N sends of a declared loop (engine/cover.ts). Ids, counts and hashes
   * only: `stepId` = the loop's Send step (recipe id), `bind` = hash of run + step + count + the values' bind hashes,
   * `used` = sends covered so far.
   */
  cover?: { stepId: string; count: number; bind: string; used: number };
  /** Lane rules #9: the run ended cleanly by the owner's failure rule (`id` of the rule, its `outcome` words). Never a value. */
  ruleEnd?: { id: string; outcome: string };
}

/**
 * EXT: an extend run (a training run that first plays a saved skill's steps, then learns the extra part of the order).
 * Structure only (ids, counts, names), never a value. Engine type: `ExtendState` in engine/extend-types.ts.
 */
export interface TrainingExtend {
  /** The saved subagent the run extends, and the skill version whose steps it plays. */
  subagentId: string;
  skillId: string;
  /** Step ids of that skill that code plays first (the prefix, then the loop body once a loop is declared), in order. */
  prefixSteps: string[];
  /** Saved steps taken from the plan so far (a played step, a gate or a step the owner did). */
  played: number;
  /** A declared loop over the skill's own steps (count 1..20), played by code `count` times after the prefix. */
  repeat?: { stepIds: string[]; countName: "session.repeat_count"; count: number };
  /** Steps of the old recipe kept byte for byte, in order, and how many `tr.steps` entries they became (the new steps are the rest). */
  keep?: RecipeStep[];
  carried?: number;
  /** The loop iteration (1-based) the body is on while code plays it; absent outside the loop. Each send is its own step. */
  iter?: number;
  /** Index in the loop body of the next step code plays in this iteration. */
  bodyAt?: number;
  /** The two drafts finish() built for the end card, and the owner's choice once made. Recipe, fieldmap, gates: names only. */
  draft?: { recipe: unknown; fieldmap: unknown; gates: unknown; oldSteps: RecipeStep[]; newSteps: RecipeStep[]; name: string; note?: string };
  decided?: "update" | "new" | "none";
}

/** Durable state of a training run (FX5.2): survives a server restart and a service-worker restart. Never a value. */
/** D-research1: what the web research before a learning run found (TrainingLoopState.research). Never a value. */
export interface ResearchNote {
  /** ok = steps found; none = searched, nothing reliable; skipped = not asked (off, no host, a value in the query...); failed = no answer. */
  status: "ok" | "none" | "skipped" | "failed";
  /** A code word: off, no_host, template, value_in_query, timeout, api, api_rejected, no_key, no_credit, invalid_output, ... */
  reason?: string;
  steps?: string[];
  sources?: string[];
  /** Web searches the API made (0 for a cached answer). */
  searches?: number;
  /** The answer came from this process's cache (same host and task template within a day). */
  cached?: boolean;
  ms?: number;
}

export interface TrainingLoopState {
  /** Feature #7: sources already copied into a file in this run (page signature + the table's place, caption and headers): the same one again is refused, another table on the same page is not. */
  extractedOn?: string[];
  /** Run 3: the last saved EXTRACT showed its values to the owner on its card (a fact the order asked for): the page signature it read. */
  answeredOn?: string;
  /** Feature #7 (W6): the EXTRACT being retried after a lost connection. `key` = next step id + intent; another step or intent starts again. Page keys are hashes, never a value. */
  /** `source`: which table `firstKey` belongs to (kind, caption, headers): another table of the same step starts clean. */
  extractTry?: { key: string; lost: number; firstKey?: string; source?: string };
  /** Saved steps (v3 recipe step format, TRAINING_LOOP §3), appended at once after each working act. */
  steps: RecipeStep[];
  /**
   * CORE2-3 (RC-5): what each page signature the run saw looked like (URL pattern + landmark candidates, labels only,
   * re-checked against the run's values at the end); the saved recipe (format 4) names pages by these, not by signature.
   */
  pageOf?: Record<string, { url_pattern: string; landmarks: { role: string; name: string }[] }>;
  /** CORE2-3 (RC-4): the start page was reloaded once before the first act (learning starts from `start`). */
  reset?: boolean;
  /** CORE2-3 follow-up: text hashes of the list rows code already typed a search for before a click (once per row per run). */
  searched?: string[];
  /** D-rev25 (3): this learning run re-learns that saved skill (subagent id): a save is its next version. */
  relearnOf?: string;
  /**
   * D-goal1 (two-part skills): this learning run learns a new site way of a saved goal: the goal id (its save carries it in
   * goal.json), the skill it came from and the goal's site-free outline (the plan reads it). Names and words only, never a value.
   */
  goalFrom?: { id: string; subagentId: string; outline: string[] };
  /**
   * D-research1: the web research made before this learning run's first step (apps/web lib/research). Value-free: plan
   * lines (information for the planner and the explorer, never instructions), source addresses, counts and a code word
   * for why it did not run. Written once per run; its presence means "tried".
   */
  research?: ResearchNote;
  /** EXT: this run first plays a saved skill's steps, then learns only the extra part (engine/extend-types.ts). */
  extend?: TrainingExtend;
  /** Hosts the run opened (start URL, OPEN acts): the recipe's domains. */
  domains: string[];
  startUrl?: string;
  /** Guide text (hints for the explorer, PII-scanned before it got here). */
  guide?: string;
  /** D-119 / M10 I3: hints the user typed in the chat in any live state (max 5 x 200 chars; PII-scanned, no session value). */
  hints?: string[];
  phase:"explore" | "ask" | "stuck" | "gate" | "rule" | "away" | "review" | "finishing" | "done";
  /**
   * Live run 5: the site itself refused this browser (a bot wall; editing blocked), told on the error card by code. The
   * chat's stop fact names it (brain/context stopFact), so the last words never say "I do not know why". Code words only.
   */
  refused?: "bot_wall" | "edit_blocked" | "no_playback" | "site_error";
  /** Failed tries on the current step (R7: max 3). */
  tries: number;
  lastError?: string;
  /** Acts sent so far (max 60). */
  acts: number;
  /** Next saved step number (s01, s02, ...). */
  nextNo: number;
  /** Act sent, no result + snapshot yet. Names only. */
  inFlight?: {
    id: string; op: string; reason: string; targetId?: number; value?: string; option?: string; file?: string; url?: string;
    /** Live run 4: a DRAG's drop place (snapshot id of `beforeSig`'s page). */
    toId?: number;
    beforeSig?: string; epoch?: number;
    /** fix7 (MED-1): when the act was sent (ms). A file counts for the act only when it arrived at or after this. */
    sentAt?: number;
    /** The plan item (1-based) the explorer said this act belongs to (shown as worked on; never a tick, PC-1). */
    planStep?: number;
    /**
     * CORE2-4 (SPEC-5 §5.3): the act's postcondition (resolver `Post`: kind + templates such as "{contact}", never a
     * value). The step is saved and its checklist item ticked only when it holds on the page after the act.
     */
    post?: { kind: string; [k: string]: unknown };
    /** CORE2-4: this act is the code's one self-heal of a failed postcondition (no second heal for it). */
    heal?: true;
    /** CORE3-A2: a TYPE into a search box that code follows with Enter (the saved step then carries `submit`). */
    submit?: true;
    /** CORE3-A2: the act is a click on / a type into a search control (its done needs real evidence, not any page change). */
    search?: true;
    /** CORE3-A2: this act is a rung of the code's retry ladder (a failure of it does not count as a model try). */
    ladder?: true;
    /** D-pop7b: code's own press that closes an ordinary pop-up (engine/popup.ts): never saved as a step, never a model try. */
    popup?: true;
  };
  /**
   * CORE3-A2: the retry ladder of the failure being worked on (code, before any human step). `key` = page signature
   * + the failed element; `used` = rungs done ("other_way", "elsewhere", "look", "reask"); `tried` = element ids
   * already pressed on this page. Cleared when a step is saved.
   */
  ladder?: { key: string; used: string[]; tried: number[]; kind: "click" | "stuck"; /** a failure waits for its next rung */ go?: true };
  /**
   * CORE3-A2 (owner decision, R7 changed): the rest of a list of safe acts the explorer sent in ONE call. Entries
   * name their element by role + label (ids shift between acts); `expect` = the saved-step count the next entry
   * needs (anything else that happened in between ends the batch), `path` = the page it was planned on.
   */
  batch?: { acts: { op: "CLICK" | "TYPE" | "SELECT"; role: string; label?: string; value?: string; option?: string; reason: string; plan_step?: number }[]; expect: number; path: string };
  /**
   * CORE2-4 (PC-3): a postcondition failed after the explorer's act; code heals it once before the explorer goes on:
   * `name` = the value name the item is for (session.contact), `intent` = the step's words, `kind` = open_item / play.
   */
  heal?: { name: string; intent: string; kind: string };
  /**
   * M12 J10: what the run looked at when it sent the last act (apps/web lib/engine/seen.ts): the page's first heading
   * and the label + role of the control. Value-blind: labels only, a label equal to a session value is dropped.
   */
  seen?: { page?: string; target?: { role: string; label: string } };
  /**
   * Loop guard: the last acts that ran (newest last, max 4), as value-blind keys (op, target role + label, value
   * NAME). `moved` = the act led to another URL path (paging: a repeat is then not a loop); B4: a path that is the
   * page it came from, or the page before that (a reload, a back-and-forth), is not "moved". `from` = the path it ran on.
   */
  recent?: { key: string; moved?: boolean; from?: string; /** D-choices R5: new elements appeared after it (it opened a menu, a panel): progress, not a loop. */ grew?: boolean }[];
  /**
   * D-choices R5: the last act that OPENED a choice (new radio / checkbox items appeared, a menu): its loop-guard key and
   * the option labels it showed (page text). The guard's note and its honest stop name them; never a value.
   */
  opened?: { key: string; options: string[] };
  /**
   * B3 progress cap: explorer calls in a row on the same page (`sig`) with the same saved-step count (`saved`). At
   * MAX_IDLE_CALLS the AI is not called again: a human step with plain words.
   */
  idle?: { n: number; sig: string; saved: number };
  /** B1: the page (sig) on which the full loading wait already ran: the explorer may act on its few controls. */
  loadedSig?: string;
  /** Loop guard: `acts` count when the explorer was last told "you already did this". */
  repeatWarnedAt?: number;
  /** M3 C5: `acts` count when a repeated act was reported as WORKED (the page changed): one STUCK then gets one more step. */
  repeatWorkedAt?: number;
  /** M3 C3: B1 loading waits done (durable: a socket reconnect must not restart the wait; it ends in a chat card). */
  loadWaits?: number;
  /** ASK: value / file names the run waits for. */
  ask?: string[];
  /**
   * Owner 15 Dec: who each value the order gave is, as the AI read it (person / message / other), by value NAME. Never a
   * value. decide() refuses a TYPE of a `message` value into a search box (the contact is searched, not the message).
   */
  valueRoles?: Record<string, "person" | "message" | "other">;
  /**
   * D-158: lines about files the site downloaded in this run (kept as evidence or skipped), newest last, max 3. Names
   * with digit parts masked and the type only, never the content (R2/R3); the explorer sees them as a note.
   */
  files?: string[];
  /**
   * Human step open (stuck frame sent). M8 F3: `before` = the page when it opened (hashes and counts only, no label);
   * `done` = the user pressed done with no recorded step: "check" compares the next snapshot with `before`, "force"
   * (the user said continue anyway) saves it as is; `noChange` = the "Continue anyway?" question is open.
   */
  stuck?: {
    intent: string; stepId: string; tries: number; load?: true;
    before?: { sig: string; path: string; count: number; keys: string[] };
    done?: "check" | "force";
    noChange?: true;
  };
  /** M8 F5: the hint that un-stuck the last step; "Keep this as a rule?" is asked when the next step works. */
  ruleAsk?: string;
  /** M10 I6: acts sent when `ruleAsk` was given; only a step of a later act counts as "it worked". */
  ruleAskFrom?: number;
  /** M10 I6: hints already offered as a rule in this run (max 20): never asked again (kept or forgotten). */
  ruleAsked?: string[];
  /** A manual step received; saved when the snapshot after it arrives. */
  manual?: {
    op: "CLICK" | "TYPE" | "SELECT" | "UPLOAD"; role: string; label: string[]; value?: string; option?: string; file?: string;
    pageSig: string; targetLeft?: boolean;
    /** R4: a label was the text of a session value and was dropped; the saved intent names the role only. */
    echo?: true;
  };
  /** Gate open: kind, page it opened on, the saved step id it becomes. */
  gate?: {
    kind: string; sig: string; stepId: string;
    /** D-integ-review2 (LOW-3): the live page host the gate opened on (a host name, never a value). */
    host?: string;
    /** M12 J3 (D-cc2): SUBMIT: the control to click on Yes (role + label or key; interface text, never a value). */
    target?: { role: string; label?: string; key?: string };
    /** M12 J3: the extension clicked it after the user's Yes: the gate step is saved as an approve step. */
    clicked?: true;
    /** D-stop5: SUBMIT pressed by code because the stop list lets it (no card): never asked, the same page after it is no re-ask. */
    auto?: true;
    /** Live run 9 (form site): SUBMIT: the free text rows the page showed when the gate opened (a count, never a word): more after the press = its answer. */
    texts?: number;
    /** M12 J4 (D-cc1): the saved password was sent to this page's password box (once per gate: never twice). */
    filled?: "sent" | "ok" | "failed";
    /** D-rev35: what the page showed when a SUBMIT gate opened (flags and a count, no text): the hand-send proof. */
    seen?: { filled: boolean; regs: Record<string, string[]>; msg?: string };
    /** M12 J4: the login page also shows a captcha (the card says "type the captcha"). */
    captcha?: true;
    /**
     * D-stop (login by code): code filled the saved password on a plain login page (no captcha / OTP) and presses its Login button
     * (`target`): the one approve path a LOGIN gate has (engine/approve.ts approveCheck `login`), never a card's [Yes].
     */
    login?: true;
  };
  /**
   * Live run 9 (form site): a Submit code pressed and the same page answered (new free text, no error): `at` = the saved-step count right
   * after it, `sig` = that page. Code's fact for the plan-done look and the final check (submit-answer.ts). Never page text.
   */
  submitAnswered?: { at: number; sig: string };
  /** M12 J3: "No, do this instead" on this page: its SUBMIT gate is not opened again until the AI asks to click it. */
  declinedSig?: string;
  /** M12 J3: the fields were checked (field_review) once in this run: a re-asked SUBMIT gate does not review again. */
  reviewed?: true;
  /** M12 J4: secret names already asked for in this run (asked once only). */
  secretAsked?: string[];
  /** M12 J4: secrets given "only for this run": cleared from the session when the run ends (task-end.ts). */
  dropSecrets?: string[];
  /** M12 J4 (D-rev12): secrets the user ticked "save for next time" for in this run: not cleared at the run end. */
  keepSecrets?: string[];
  /** pause / take_over from the side panel. */
  held?: "pause" | "take_over";
  /** phase "rule": the host that needs a confirmed site rule before OPEN. */
  rule?: string;
  /** phase "rule": the OPEN that waits for the rule; it is sent by itself once the rule is confirmed (allow). */
  ruleUrl?: string;
  /** The order-site lookup (lib/order-site.ts) ran for this run (once per run, F cost guard). */
  siteTried?: boolean;
  /**
   * phase "away": the run tab left the allowed sites (sign-in, payment page). `host` only (empty when the browser
   * hides it), the gate kind it is saved as when the tab comes back (none for a generic outside page), the page it
   * left from.
   */
  away?: { host: string; kind?: "LOGIN" | "PAYMENT"; sig: string; stepId: string; /** 9 Dec: the owner said go on (done / consent): a non-sign-in host is adopted as the task's site. */ consent?: boolean };
  /** phase "finishing": a note for the save_subagent card (step limit, tidy failed). */
  note?: string;
  /** Officer hint from the chat (placement). */
  agentId?: string;
}

/** One real change replay met (FX6.1, F-12): code-made, labels and gate kinds only, never a value. */
export type RepairNote =
  | { kind: "gate"; before: string; page: string; gate: string }
  | { kind: "field"; before: string; page: string; role: string; label: string }
  /** A site outside the soldier's domains (snapshot host, X12) the user confirmed during the run: added to `domains`. */
  | { kind: "site"; host: string }
  /**
   * M5 D4: the AI repair found the step's target under a new label (same intent, the page changed its words): the
   * new label goes in front of the step's labels in the draft version, so the next replay finds it without the AI.
   */
  | {
    kind: "target"; before: string; role: string; label: string;
    /** Replay-lists A3: the healed element's place in a value-dependent result list (markup key, item, k-th of its role). */
    list?: { key: string; n: number; k?: number };
  }
  /**
   * Feature #7: the extract step's saved map did not fit the page; the repaired map (labels and names only, no value)
   * replaces it in the next version. `by`: "code" = fitMap (same headers, any order; zero AI turns), "ai" = a labels-only
   * AI repair. Only a code fit is signed at once (D-ext5); an AI repair is a draft the owner saves. Absent = "ai".
   */
  | { kind: "extract_map"; before: string; map: ExtractionMap; by?: "code" | "ai" };

export interface UserSettings {
  monthlyTokenLimit: number;
  alertPct: number;
  /** F-17: session data (values, files, runs) is deleted this many days after the session's last change. */
  sessionRetentionDays?: number;
  /** D-free: free mode (lib/policy.ts). Absent = the default (ON, unless FINORCH_FREE_DEFAULT=off). */
  freeMode?: boolean;
  /**
   * D-stop: "Stop before final submit" (lib/policy.ts stopFinalOf, lib/stop-policy.ts). Absent = ON. Controls only the stop at a
   * Submit / File on a government or bank site; payments and DSC / EVC signing always wait for the owner.
   */
  stopFinal?: boolean;
  /** Lane rules #11: run trail rows older than this many days are deleted by the retention job. 0 = only while the run exists. */
  trailRetentionDays?: number;
  /** Feature #12: which login source wins at a site login: the FINORCH vault (default) or a password manager. */
  loginSource?: "vault" | "password_manager";
  /** D-provider1 (0042): the provider whose key every AI call uses. Absent = "anthropic" (the default, recommended). */
  aiProvider?: AiProvider;
  /** Credits (Settings > Credits): a task asks before it uses more than this many credits. Absent = 300. */
  creditStopAbove?: number;
  /**
   * D-cloudrun6: Settings > Tasks "Where tasks run". Absent = "ask" (ask me every time, the default); "local" = my Chrome
   * (the extension); "server" = the FINORCH live browser. Replaces the browser's localStorage key `finorch.where`.
   */
  defaultWhere?: "ask" | "local" | "server";
  /**
   * D-cloudrun6: "Stay signed in on the live browser", per site (clean host names). Absent or empty = OFF for every site:
   * nothing of a site's sign-in is kept after a live run. Only a listed site's cookies are kept, sealed with the vault key.
   */
  keepSignedIn?: string[];
}

/** Default for `UserSettings.sessionRetentionDays`. */
export const SESSION_RETENTION_DAYS = 90;

/** Default for `UserSettings.trailRetentionDays`. */
export const TRAIL_RETENTION_DAYS = 90;

// ── Account ────────────────────────────────────────────────────────────────

export const users = pgTable("users", {
  ...base(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  emailVerified: boolean("email_verified").notNull().default(false), // better-auth
  image: text("image"), // better-auth core field, unused
  mfaEnabled: boolean("mfa_enabled").notNull().default(false), // better-auth twoFactorEnabled
  settings: jsonb("settings").$type<UserSettings>().notNull()
    .default({ monthlyTokenLimit: 2_000_000, alertPct: 80, sessionRetentionDays: SESSION_RETENTION_DAYS }),
});

/**
 * BYOK keys. D-provider1 (0042): one main key per provider (`status` active / invalid); Anthropic may also keep one
 * `spare` (F-14). `base_url` only for provider openai_compat; `model_small` / `model_large` for every provider but
 * Anthropic (whose model is FINORCH's own per-step choice). The key is a vault envelope (aad = row id); never returned.
 */
export const apiKeys = pgTable("api_keys", {
  ...owned(),
  provider: text("provider").$type<AiProvider>().notNull().default("anthropic"),
  label: text("label").notNull(),
  keyCiphertext: text("key_ciphertext").notNull(),
  keyLast4: text("key_last4").notNull(),
  status: text("status").notNull().default("active"),
  lastTestedAt: ts("last_tested_at"),
  baseUrl: text("base_url"),
  modelSmall: text("model_small"),
  modelLarge: text("model_large"),
}, (t) => [
  check("api_keys_provider_known", sql`${t.provider} in ('anthropic', 'openai', 'gemini', 'openrouter', 'openai_compat')`),
  check("api_keys_spare_anthropic", sql`${t.status} <> 'spare' or ${t.provider} = 'anthropic'`),
  check("api_keys_base_url", sql`(${t.provider} = 'openai_compat') = (${t.baseUrl} is not null) and (${t.baseUrl} is null or ${t.baseUrl} ~ '^https://')`),
  check("api_keys_models", sql`${t.provider} = 'anthropic' or (${t.modelSmall} is not null and ${t.modelLarge} is not null)`),
  uniqueIndex("api_keys_user_provider_main").on(t.userId, t.provider).where(sql`${t.status} <> 'spare'`),
  uniqueIndex("api_keys_user_provider_spare").on(t.userId, t.provider).where(sql`${t.status} = 'spare'`),
]);

export const extensionSessions = pgTable("extension_sessions", {
  ...owned(),
  deviceLabel: text("device_label").notNull(),
  extVersion: text("ext_version").notNull(),
  lastSeen: ts("last_seen"),
  status: text("status").$type<"active" | "revoked" | "expired">().notNull().default("active"),
  tokenHash: text("token_hash").notNull().unique(), // sha256 hex of the opaque device token; the token itself is never stored
  /** D-cloudrun1 (0044, G6): the live browser's device is bound to ONE run (token route refuses others); revoked at its end. Null = the user's own extension. */
  runId: uuid("run_id").references((): AnyPgColumn => runs.id, { onDelete: "cascade" }),
  /** D-startcard6 (0050): the device's last run socket as the gateway saw it (open: up, refreshed every 30 s; closed: cleanly; dropped: went away). */
  socketState: text("socket_state").$type<"open" | "closed" | "dropped">(),
  socketAt: ts("socket_at"),
});

/** One-time pairing codes (Settings → Devices → Pair). Only the sha256 of the code is stored. */
export const extensionPairCodes = pgTable("extension_pair_codes", {
  ...owned(),
  codeHash: text("code_hash").notNull().unique(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  /** D-cloudrun1 (0044, G6): a code made for one live-browser run; the device it pairs is bound to that run. */
  runId: uuid("run_id").references((): AnyPgColumn => runs.id, { onDelete: "cascade" }),
});

// ── Auth (better-auth tables; read and written only by better-auth on the jobs role) ──
// user_id on sessions / accounts / two_factors -> owner_only RLS. verifications has no owner;
// migration 0002 keeps it closed to the app role.

export const sessions = pgTable("sessions", {
  ...owned(),
  token: text("token").notNull().unique(),
  expiresAt: ts("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
});

export const accounts = pgTable("accounts", {
  ...owned(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(), // "credential" = email + password
  password: text("password"), // scrypt hash
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: ts("access_token_expires_at"),
  refreshTokenExpiresAt: ts("refresh_token_expires_at"),
  scope: text("scope"),
});

export const verifications = pgTable("verifications", {
  ...base(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: ts("expires_at").notNull(),
});

export const twoFactors = pgTable("two_factors", {
  ...owned(),
  secret: text("secret").notNull(), // encrypted by better-auth with BETTER_AUTH_SECRET
  backupCodes: text("backup_codes").notNull(), // encrypted
  verified: boolean("verified").notNull().default(true),
  failedVerificationCount: integer("failed_verification_count").notNull().default(0),
  lockedUntil: ts("locked_until"),
});

// ── Work sessions (FX1.2, DATA_MODEL §2) ──────────────────────────────────
// SQL name work_sessions: better-auth owns `sessions` (AUDIT X1). UI word: "session".

/** One piece of work. Title from the first order. Deleted with everything under it after `delete_after` (F-17). */
export const workSessions = pgTable("work_sessions", {
  ...owned(),
  title: text("title").notNull(),
  chatId: uuid("chat_id").references(() => chats.id),
  // Salt of the teach bind hashes (CONTRACT.md "Bind hash"), so they are computed once, at write time (FX1.3).
  bindSalt: text("bind_salt").notNull().default(sql`replace(gen_random_uuid()::text, '-', '')`),
  deleteAfter: ts("delete_after").notNull().default(sql`now() + interval '90 days'`),
  /**
   * CORE2-1b (0022): `profile` marks the user's ONE profile work session (profile values' vault rows, the value salt);
   * a partial unique index keeps it one per user. A title is the user's words and reserves nothing.
   */
  kind: text("kind").$type<WorkSessionKind>().notNull().default("work"),
}, (t) => [uniqueIndex("work_sessions_one_profile").on(t.userId).where(sql`kind = 'profile'`)]);
export const WORK_SESSION_KINDS = ["work", "profile", "workflow"] as const;
export type WorkSessionKind = (typeof WORK_SESSION_KINDS)[number];

/** Ciphertext of every real value (R2, R3), keyed by work session. Decrypted only by readValueForTyping (FX1.3). */
export const piiVault = pgTable("pii_vault", {
  ...owned(),
  sessionId: uuid("session_id").notNull().references(() => workSessions.id),
  token: uuid("token").notNull().unique().$defaultFn(uuidv7),
  piiType: text("pii_type").notNull(),
  ciphertext: text("ciphertext").notNull(),
  dataKeyId: text("data_key_id").notNull(),
});

/** Values the AI may name (`session.pan`). The real value is only in pii_vault (vault_token). */
export const sessionValues = pgTable("session_values", {
  ...owned(),
  sessionId: uuid("session_id").notNull().references(() => workSessions.id),
  name: text("name").notNull(), // session.<snake>, checked in SQL too
  label: text("label").notNull(),
  vaultToken: uuid("vault_token").notNull().references(() => piiVault.token),
  source: sessionValueSourceEnum("source").notNull(),
  valid: boolean("valid").notNull().default(false),
  // Hashes taken when the value is written, so nothing but readValueForTyping ever decrypts (FX1.3):
  textHash: text("text_hash").notNull(), // snapshot textHash: keeps an echoed value out of the static text set
  bindHash: text("bind_hash").notNull(), // teach bind hash with work_sessions.bind_salt
}, (t) => [unique().on(t.sessionId, t.name)]);

/** CORE2-1 (SPEC-5 §5.1): where a run value came from. */
export const RUN_VALUE_SOURCES = ["order", "you", "ai_ask", "connector", "upload", "default", "copied"] as const;
export type RunValueSource = (typeof RUN_VALUE_SOURCES)[number];
/** CORE2-1: where a profile value came from (only the user writes one: settings, a profile card, a file, an app). */
export const PROFILE_VALUE_SOURCES = ["you", "upload", "connector"] as const;
export type ProfileValueSource = (typeof PROFILE_VALUE_SOURCES)[number];

/**
 * CORE2-1 (SPEC-5 §5.1, migration 0021): the task inputs of ONE run (`session.contact` = "chinnu"). They live only
 * with their run; no other run reads them (V-2), except a retry, which copies them (V-4). The real value is only in
 * pii_vault (vault_token, the run's work session). An asked value with no answer yet has no vault token and no hashes.
 */
export const runValues = pgTable("run_values", {
  ...owned(),
  runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  name: text("name").notNull(), // session.<snake>, checked in SQL too
  label: text("label").notNull(),
  vaultToken: uuid("vault_token").references(() => piiVault.token),
  source: text("source").$type<RunValueSource>().notNull(),
  valid: boolean("valid").notNull().default(false),
  textHash: text("text_hash"), // null = asked, not given yet
  bindHash: text("bind_hash"), // with the user's value salt (profile work session's bind_salt)
}, (t) => [unique().on(t.runId, t.name)]);

/**
 * CORE2-1: long-lived values of the user (`profile.pan`), separate from any run (V-3: read when a run has no value
 * of the same snake name; V-5: no run writes one). Vault rows live in the user's one profile work session.
 */
export const profileValues = pgTable("profile_values", {
  ...owned(),
  name: text("name").notNull(), // profile.<snake>, checked in SQL too
  label: text("label").notNull(),
  vaultToken: uuid("vault_token").notNull().references(() => piiVault.token),
  source: text("source").$type<ProfileValueSource>().notNull(),
  valid: boolean("valid").notNull().default(false),
  textHash: text("text_hash").notNull(),
  bindHash: text("bind_hash").notNull(),
}, (t) => [unique().on(t.userId, t.name)]);

/** CORE2-1b: where a chat value came from (the user's answer, an AI ask answered, a file attached in the chat). */
export const CHAT_VALUE_SOURCES = ["you", "ai_ask", "upload"] as const;
export type ChatValueSource = (typeof CHAT_VALUE_SOURCES)[number];

/**
 * CORE2-1b (0022, D-core2-1b2): task inputs the user gave in a chat with NO run open (an answer to the brain's ask, a
 * file attached in the order box). They wait for the chat's next run: its start moves them into run_values and
 * deletes them here, so they belong to that one order (V-2), never to the profile (V-5). Vault rows live in the work
 * session the chat used (deleted with it).
 */
export const chatValues = pgTable("chat_values", {
  ...owned(),
  chatId: uuid("chat_id").notNull().references(() => chats.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id").notNull().references(() => workSessions.id),
  name: text("name").notNull(), // session.<snake>, checked in SQL too
  label: text("label").notNull(),
  vaultToken: uuid("vault_token").notNull().references(() => piiVault.token),
  source: text("source").$type<ChatValueSource>().notNull(),
  valid: boolean("valid").notNull().default(false),
  textHash: text("text_hash").notNull(),
  bindHash: text("bind_hash").notNull(), // with the user's value salt
}, (t) => [unique().on(t.chatId, t.name)]);

// node-postgres returns a Buffer, PGlite a Uint8Array: both become a Buffer.
const bytea = customType<{ data: Buffer; driverData: Uint8Array }>({
  dataType: () => "bytea",
  toDriver: (v) => v,
  fromDriver: (v) => Buffer.from(v),
});

/**
 * Feature #7 (D-ext1, migration 0032): the CSV / XLSX a run's extract step wrote. `bytes` is the envelope ciphertext
 * (packages/vault: v1.<wrapped key>.<sealed file>, AAD = the row id), never the file in clear (R9). Names and counts
 * only otherwise; the AI never reads the file (R2). Deleted with the run or at `delete_after`.
 */
export const extractFiles = pgTable("extract_files", {
  ...owned(),
  runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  rows: integer("rows").notNull(),
  problems: integer("problems").notNull(),
  bytes: bytea("bytes").notNull(),
  dataKeyId: text("data_key_id").notNull(),
  deleteAfter: ts("delete_after").notNull().default(sql`now() + interval '90 days'`),
}, (t) => [index("extract_files_run_idx").on(t.runId)]);

/** Files the AI may name for UPLOAD (`file.pan_card`). Blob key `u/<user>/s/<session>/<id>`. */
export const sessionFiles = pgTable("session_files", {
  ...owned(),
  sessionId: uuid("session_id").notNull().references(() => workSessions.id),
  name: text("name").notNull(), // file.<snake>
  fileName: text("file_name").notNull(),
  s3Key: text("s3_key").notNull(),
  sha256: text("sha256").notNull(),
  size: bigint("size", { mode: "number" }).notNull(),
  mime: text("mime").notNull(),
}, (t) => [unique().on(t.sessionId, t.name)]);

// ── Agents and skills ──────────────────────────────────────────────────────

export const agents = pgTable("agents", {
  ...owned(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  colour: text("colour").notNull(),
  icon: text("icon").notNull(),
  keywords: text("keywords").array().notNull().default([]),
}, (t) => [unique().on(t.userId, t.slug)]);

export const subagents = pgTable("subagents", {
  ...owned(),
  agentId: uuid("agent_id").notNull().references(() => agents.id),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  keywords: text("keywords").array().notNull().default([]),
  examples: text("examples").array().notNull().default([]),
  /** FIND (0024): the skill this one was merged into; its versions are retired, never deleted. */
  mergedInto: uuid("merged_into").references((): AnyPgColumn => subagents.id),
}, (t) => [unique().on(t.agentId, t.slug)]);

export const skills = pgTable("skills", {
  ...owned(),
  subagentId: uuid("subagent_id").notNull().references(() => subagents.id),
  version: integer("version").notNull(),
  contentHash: text("content_hash").notNull(),
  kmsSignature: text("kms_signature"),
  status: text("status").notNull().default("draft"), // draft | approved | retired
  /** FIND (0024): one line + ways to ask, from labels only (lib/skills/find/describe.ts). Not signed (R8 signs id, version, hash). */
  description: text("description"),
  descExamples: text("desc_examples").array().notNull().default([]),
  describedAt: ts("described_at"),
  ...approval(),
}, (t) => [unique().on(t.subagentId, t.version)]);

/**
 * FIND (0024): the user's own past orders as templates (every value replaced by its name: "msg {contact} {message}").
 * Written only when code verified that no order value is left in the text; one skill per template per user.
 */
export const orderPhrasings = pgTable("order_phrasings", {
  ...owned(),
  subagentId: uuid("subagent_id").notNull().references(() => subagents.id),
  template: text("template").notNull(),
  fit: text("fit").$type<"same" | "extends">().notNull().default("same"),
  uses: integer("uses").notNull().default(1),
  lastUsedAt: ts("last_used_at").notNull().defaultNow(),
}, (t) => [unique().on(t.userId, t.template)]);

export const skillFiles = pgTable("skill_files", {
  ...owned(),
  skillId: uuid("skill_id").notNull().references(() => skills.id),
  path: text("path").notNull(), // recipe.json, fieldmap.json, gates.json, tests.json
  sha256: text("sha256").notNull(),
}, (t) => [unique().on(t.skillId, t.path)]);

export const rules = pgTable("rules", {
  ...owned(),
  domain: text("domain").notNull(),
  action: text("action").notNull(),
  verdict: ruleVerdictEnum("verdict").notNull(),
  apiCallAllowed: boolean("api_call_allowed").notNull().default(false),
  excerpts: jsonb("excerpts").$type<string[]>().notNull().default([]),
  termsHash: text("terms_hash"),
  reviewNeeded: boolean("review_needed").notNull().default(false),
  ...approval(),
}, (t) => [unique().on(t.userId, t.domain, t.action)]);

// ── Teach sessions (B6.2, docs/05) ──────────────────────────────────────────
// One demonstration: who records, which work session's value hashes feed the local bind match, where the skill may go.
// Structure only: the trace blob and the draft hold roles, labels, bind names and page signatures, never a value.

export const teachSessions = pgTable("teach_sessions", {
  ...owned(),
  agentId: uuid("agent_id").references(() => agents.id), // optional placement target
  subagentId: uuid("subagent_id").references(() => subagents.id), // optional: new version of this sub-agent
  status: text("status").notNull().default("recording"), // TEACH_STATUSES (teach.ts)
  traceKey: text("trace_key"), // BlobStore key of the uploaded trace
  draft: jsonb("draft").$type<TeachDraft>(), // checker + dry run + placement; recipe only when the checker passed
  skillId: uuid("skill_id").references(() => skills.id), // set on approve
  sessionId: uuid("session_id").references(() => workSessions.id), // values hashed for the local bind match; null = demo
});

// ── Runs ─────────────────────────────────────────────────────────

export const runs = pgTable("runs", {
  ...owned(),
  sessionId: uuid("session_id").notNull().references(() => workSessions.id),
  // null for a training run until its steps are saved as a skill (FX5.4 / FX5.6)
  skillId: uuid("skill_id").references(() => skills.id),
  goal: text("goal"), // training: the user's order, given to the explorer (structure only, no values)
  status: runStatusEnum("status").notNull().default("queued"), // legal moves: RUN_TRANSITIONS (runs.ts) + trigger (0004)
  // Fail closed (R11): B4.6 sets replay (AI fills) only where automation is allowed.
  mode: runModeEnum("mode").notNull().default("prepare"),
  confirmedStepId: text("confirmed_step_id"), // last recipe step whose expect passed and was confirmed; resume after it
  startedAt: ts("started_at"),
  endedAt: ts("ended_at"),
  tokensTotal: integer("tokens_total").notNull().default(0),
  activeHumanS: integer("active_human_s").notNull().default(0),
  loopState: jsonb("loop_state").$type<RunLoopState>().notNull().default({}), // engine/loop.ts, written with each pause
  /** M5 D5: one line of what the run did, from step intents (never a value), <= 200 chars; written at its end. */
  outcome: text("outcome"),
  /** CORE2-5 (0020): the chat the run belongs to (cards and the run slot go by it); null = started outside a chat. */
  chatId: uuid("chat_id").references((): AnyPgColumn => chats.id, { onDelete: "set null" }),
  /** CORE2-5 A4 (0020): the browser tab the run acts in, written once by the gateway from the first snapshot (setRunTab). */
  tabId: integer("tab_id"),
  /** D-rev20 (0020): the pinned tab's site (host of its first snapshot): Chrome reuses tab ids after a restart. */
  tabOrigin: text("tab_origin"),
  /** #15 (0040): the API key that started the run; null = started in the app. */
  publicApiKeyId: uuid("public_api_key_id").references((): AnyPgColumn => publicApiKeys.id, { onDelete: "set null" }),
  /** D-integ-api (0041): a run on a government portal: the owner's own final Submit is owed (the API never says done before it). */
  govSubmitOwed: boolean("gov_submit_owed").notNull().default(false),
  /** D-integ-api (0041): when the owner's own Submit (or the Pay / DSC / EVC that files it) of this run was confirmed. */
  ownerSubmitAt: ts("owner_submit_at"),
  /** Credits (0044): the run's hold so far (its cap); grows when the user says go on at 90%. 0 = nothing held. */
  creditsReserved: integer("credits_reserved").notNull().default(0),
  /** Credits (0044): what the run was charged at its final status (after D5 refunds: the user's net); null until then. */
  creditsCharged: integer("credits_charged"),
  /** Credits (0044, D1): byok = 0 AI credits (the user's own key), platform = AI credits too. null = not metered (flag off at start). */
  creditsMode: text("credits_mode").$type<"byok" | "platform">(),
  /** D-cloudrun1 (0045, G4): where the run's browser is: "local" = the user's own Chrome (extension), "server" = the FINORCH live browser. */
  where: text("where").$type<RunWhere>().notNull().default("local"),
  /** D-cloudrun5 (0045, G9): live-browser time of this run, summed over its container tasks (ms). The credits module prices it. */
  browserMs: bigint("browser_ms", { mode: "number" }).notNull().default(0),
  /** D-cloudrun5 (0045, G9): viewer stream bytes of this run, summed over its tasks. */
  streamBytes: bigint("stream_bytes", { mode: "number" }).notNull().default(0),
  /** D-cloudrun4 (0045): why the run's last live browser stopped; null = local run or still live. */
  browserEnd: text("browser_end").$type<BrowserEnd>(),
}, (t) => [
  index("runs_chat_id_idx").on(t.chatId),
  check("runs_where", sql`${t.where} in ('local', 'server')`),
  // CORE2-5 (R-5, RN-4; 0020 replaces 0014's runs_one_active_per_session): one active run per CHAT. A paused run (user
  // pause, parked side task) does not hold the slot; a run with no chat holds none. createRun checks the same rule.
  uniqueIndex("runs_one_active_per_chat").on(t.chatId).where(sql`${t.chatId} is not null and ${t.status} not in ('done', 'failed', 'stopped', 'paused')`),
]);

export type RunWhere = "local" | "server";
/** Why a run's live browser stopped (runs.browser_end, browser_tasks.end_reason). `not_started` = no hello in 90 s (refunded by credits). */
export const BROWSER_ENDS = ["ended", "idle_no_viewer", "wall_clock", "not_started", "dsc_handback", "host_lost"] as const;
export type BrowserEnd = (typeof BROWSER_ENDS)[number];

/**
 * D-cloudrun1 (0044): one row per live-browser container task of a run (a resume is a new task). The 60 s single-use
 * start ticket is stored as its sha256 only. `start`: the start fields the app gives the worker (ids, mode, url; no value).
 * At most one task of a run is not `ended`. RLS owner_only; the dial-home claim runs on the jobs pool (owner not known yet).
 */
export const browserTasks = pgTable("browser_tasks", {
  ...owned(),
  runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  ticketHash: text("ticket_hash").notNull().unique(),
  ticketExpiresAt: ts("ticket_expires_at").notNull(),
  ticketUsedAt: ts("ticket_used_at"),
  launcher: text("launcher").$type<"local" | "ecs">().notNull(),
  taskRef: text("task_ref"),
  start: jsonb("start").$type<Record<string, unknown>>().notNull(),
  status: text("status").$type<"starting" | "live" | "stopping" | "ended">().notNull().default("starting"),
  helloAt: ts("hello_at"),
  endedAt: ts("ended_at"),
  endReason: text("end_reason").$type<BrowserEnd>(),
  browserMs: bigint("browser_ms", { mode: "number" }).notNull().default(0),
  streamBytes: bigint("stream_bytes", { mode: "number" }).notNull().default(0),
  /** D-cloudrun11 (0049): the web process that holds the task's host link, and its last heartbeat. */
  owner: text("owner"),
  ownerSeenAt: ts("owner_seen_at"),
}, (t) => [
  uniqueIndex("browser_tasks_one_open_per_run").on(t.runId).where(sql`${t.status} <> 'ended'`),
  index("browser_tasks_owner_idx").on(t.ownerSeenAt).where(sql`${t.status} <> 'ended'`),
]);

/** D-cloudrun1 (0044, G5): a 60 s single-use viewer token of one run, sha256 only (the token is never stored). */
export const browserViewerTokens = pgTable("browser_viewer_tokens", {
  ...owned(),
  runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
});

/**
 * D-cloudrun10 (0048, SHORTCUTS 406 closed): a redial token of one live-browser task, sha256 only. Handed to the host over its
 * live link once the run started (rotated); after a drop the host dials again with it within the grace. Single use (one UPDATE).
 */
export const browserRedialTokens = pgTable("browser_redial_tokens", {
  ...owned(),
  taskId: uuid("task_id").notNull().references(() => browserTasks.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
}, (t) => [index("browser_redial_tokens_task_idx").on(t.taskId)]);

/**
 * D-startcard2 (0046, SHORTCUTS 413 closed): the start the chat-start card holds until its press, one per chat (a newer card
 * replaces it). `start` is the chat's own start input (ids, the order's words, flags; never a value, R2); `plan` the brain's
 * checklist. 30 min; taken once by one UPDATE (`taken_at`). RLS owner_only.
 */
export const startHolds = pgTable("start_holds", {
  ...owned(),
  chatId: uuid("chat_id").notNull().unique("start_holds_chat_id_unique").references(() => chats.id, { onDelete: "cascade" }),
  messageId: uuid("message_id").notNull().references(() => messages.id, { onDelete: "cascade" }),
  start: jsonb("start").$type<unknown>().notNull(),
  plan: jsonb("plan").$type<string[]>(),
  heldAt: ts("held_at").notNull(),
  expiresAt: ts("expires_at").notNull(),
  takenAt: ts("taken_at"),
}, (t) => [index("start_holds_user_idx").on(t.userId, t.expiresAt)]);

export const runSteps = pgTable("run_steps", {
  ...owned(),
  runId: uuid("run_id").notNull().references(() => runs.id),
  stepId: text("step_id").notNull(),
  pageSig: text("page_sig"),
  method: stepMethodEnum("method"),
  ok: boolean("ok"),
  failureClass: text("failure_class"),
  ms: integer("ms"),
  aiTurns: integer("ai_turns").notNull().default(0),
  position: integer("position"), // index of step_id in the run's recipe: the run page lists steps in recipe order
  savedStepId: text("saved_step_id"), // training: the saved skill step this step became (TRAINING_LOOP §3)
}, (t) => [unique().on(t.runId, t.stepId)]); // recordStep is idempotent on (run_id, step_id)

/**
 * Lane rules #11 (0033): the audit trail of a run, one row per step event. Names and labels only: `valueName` is a
 * `session.x` / `file.x` name, never a value (R2); `targetLabel` is the step's saved label (R3). Written only through
 * `addTrail` (trail.ts), which refuses anything value-like. Rows go with the run (cascade) and by the user's
 * `trailRetentionDays`.
 */
export const runTrail = pgTable("run_trail", {
  ...owned(),
  runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
  seq: integer("seq").notNull(),
  stepId: text("step_id"),
  action: text("action").notNull(),
  targetLabel: text("target_label"),
  valueName: text("value_name"),
  outcome: text("outcome").notNull(),
  ms: integer("ms"),
  at: ts("at").notNull().defaultNow(),
  repairNote: text("repair_note"),
  // reserved: masked step screenshot, filled only when lane/quality's masking is merged; never an unmasked image
  shotKey: text("shot_key"),
  shotMasked: boolean("shot_masked").notNull().default(false),
}, (t) => [
  unique().on(t.runId, t.seq),
  index("run_trail_user_at_idx").on(t.userId, t.at),
  check("run_trail_shot_masked", sql`${t.shotKey} is null or ${t.shotMasked}`),
]);

export const gateEvents = pgTable("gate_events", {
  ...owned(),
  runId: uuid("run_id").notNull().references(() => runs.id),
  stepId: text("step_id"),
  // shortcut: kind is text so it also holds the v2.1 hand-over kinds (BLOCKED, MISSING_DATA, PORTAL_DOWN; pre-cleanup-2026-12-06:archive/history/AUDIT.md X4) — upgrade: FX7.1 stores real gates only and makes this column gate_kind again
  kind: text("kind").$type<HandoverKind>().notNull(),
  openedAt: ts("opened_at").notNull().defaultNow(),
  closedAt: ts("closed_at"),
}, (t) => [
  // At most one open gate per run.
  uniqueIndex("gate_events_one_open_per_run").on(t.runId).where(sql`${t.closedAt} is null`),
]);

export const evidence = pgTable("evidence", {
  ...owned(),
  runId: uuid("run_id").notNull().references(() => runs.id),
  stepId: text("step_id"),
  kind: evidenceKindEnum("kind").notNull(),
  s3Key: text("s3_key").notNull(),
  sha256: text("sha256").notNull(),
  masked: boolean("masked").notNull().default(true),
}, (t) => [
  // M13.1: one thumbnail per saved step (migration 0014); the run-level screenshot and receipt are counted in apps/web
  uniqueIndex("evidence_one_screenshot_per_step").on(t.runId, t.stepId).where(sql`${t.kind} = 'screenshot' and ${t.stepId} is not null`),
]);

/** loop 8.5: thumbs on the `result` card. Codes only, no free text; never sent to the AI. One vote per user and run. */
export const runFeedback = pgTable("run_feedback", {
  ...owned(),
  runId: uuid("run_id").notNull().references(() => runs.id),
  vote: feedbackVoteEnum("vote").notNull(),
  reason: feedbackReasonEnum("reason"),
}, (t) => [
  unique().on(t.userId, t.runId),
  check("run_feedback_reason_check", sql`${t.reason} is null or ${t.vote} = 'down'`),
]);

// ── Credits (0044, credits plan) ───────────────────────────────────────────

/** List prices: one row per resource + unit + valid_from (a price change = one new row). Global (jobs role writes). */
export const priceBook = pgTable("price_book", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  /** A model id, or "browser" / "stream". */
  resource: text("resource").notNull(),
  unit: text("unit").$type<"mtok_input" | "mtok_cache_write" | "mtok_cache_read" | "mtok_output" | "start" | "minute" | "gb">().notNull(),
  /** US$ per unit (numeric: node-postgres returns a string). */
  usdPerUnit: numeric("usd_per_unit", { precision: 14, scale: 6 }).notNull(),
  validFrom: ts("valid_from").notNull(),
}, (t) => [unique("price_book_resource_unit_from_unique").on(t.resource, t.unit, t.validFrom)]);

/** D3 plans (INR, excl. GST). Global, read only. `credits` = monthly credits (monthly) or the pack's credits (topup). */
export const plans = pgTable("plans", {
  id: text("id").primaryKey(),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  name: text("name").notNull(),
  kind: text("kind").$type<"monthly" | "topup">().notNull(),
  credits: integer("credits").notNull(),
  priceInr: integer("price_inr").notNull(),
  validMonths: integer("valid_months"),
  sort: integer("sort").notNull().default(0),
  active: boolean("active").notNull().default(true),
});

/** A user's plan. D6: provider / provider_id stay null (no payment provider). The app role may only read it. */
export const subscriptions = pgTable("subscriptions", {
  ...owned(),
  planId: text("plan_id").notNull().references(() => plans.id),
  status: text("status").$type<"active" | "cancelled" | "expired">().notNull().default("active"),
  periodStart: ts("period_start").notNull().defaultNow(),
  periodEnd: ts("period_end"),
  provider: text("provider"),
  providerId: text("provider_id"),
}, (t) => [uniqueIndex("subscriptions_one_active").on(t.userId).where(sql`${t.status} = 'active'`)]);

/** Append-only (app role: SELECT + INSERT). Balance = sum(amount). Every engine write is idempotent on `idempotencyKey`. */
export const creditLedger = pgTable("credit_ledger", {
  ...owned(),
  kind: text("kind").$type<CreditKind>().notNull(),
  amount: integer("amount").notNull(),
  runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
  idempotencyKey: text("idempotency_key").notNull().unique("credit_ledger_idempotency_key_unique"),
  note: text("note"),
  /** A top-up lot's end (12 months); null for every other kind. */
  expiresAt: ts("expires_at"),
}, (t) => [index("credit_ledger_user_created_idx").on(t.userId, t.createdAt), index("credit_ledger_run_idx").on(t.runId)]);

export const aiUsage = pgTable("ai_usage", {
  ...owned(),
  runId: uuid("run_id").references(() => runs.id), // null for calls outside a run (chat, legality)
  sessionId: uuid("session_id").references(() => workSessions.id),
  purpose: aiPurposeEnum("purpose").notNull(),
  model: text("model").notNull(),
  /** D-provider1 (0042): whose API answered (R11 row per call). */
  provider: text("provider").$type<AiProvider>().notNull().default("anthropic"),
  inputT: integer("input_t").notNull().default(0),
  outputT: integer("output_t").notNull().default(0),
  cacheReadT: integer("cache_read_t").notNull().default(0),
  cacheWriteT: integer("cache_write_t").notNull().default(0),
  ms: integer("ms").notNull().default(0),
});

// ── Chat ───────────────────────────────────────────────────────────────────

export const chats = pgTable("chats", {
  ...owned(),
  title: text("title"),
  /** CORE2-5 R-6 (0020): the chat's agent (a new skill is placed under it) and its skill (code: subagent, G8). */
  agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
  subagentId: uuid("subagent_id").references(() => subagents.id, { onDelete: "set null" }),
}, (t) => [index("chats_subagent_id_idx").on(t.subagentId)]);

/**
 * D-rev20 (0020): idempotency keys of the controller (CORE2-2): one user event runs once (claimEvent). `user_id`
 * defaults to the request's user (app_user_id()); owner_only RLS. Rows older than 7 days may be cleaned up.
 */
export const controllerEvents = pgTable("controller_events", {
  eventId: text("event_id").notNull(),
  userId: uuid("user_id").notNull().default(sql`app_user_id()`).references(() => users.id),
  chatId: uuid("chat_id").notNull().references(() => chats.id, { onDelete: "cascade" }),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.eventId] }),
  index("controller_events_created_at_idx").on(t.createdAt),
  check("controller_events_event_id_len", sql`char_length(${t.eventId}) between 1 and 200`),
]);

export const messages = pgTable("messages", {
  ...owned(),
  chatId: uuid("chat_id").notNull().references(() => chats.id),
  role: text("role").notNull(), // user | assistant
  card: jsonb("card").notNull(), // card JSON, validated by the card schemas in @orchesh/shared
});

/**
 * Panel feature 2 (0043): 👍 / 👎 on an agent message, one per user and message. A 👎 posts one short question (`ask_id`,
 * a message of the chat); the user's next answer is the `note` (their words, personal data refused by the app). For team
 * review and evals: who wrote the message (`author`: ai / code / router), the chat's agent, the run and step it is about.
 * Never an approval: nothing reads this table to move a run. RLS owner_only (orchesh_secure_tables).
 */
export const messageFeedback = pgTable("message_feedback", {
  ...owned(),
  chatId: uuid("chat_id").notNull().references(() => chats.id, { onDelete: "cascade" }),
  messageId: uuid("message_id").notNull().references(() => messages.id, { onDelete: "cascade" }),
  author: text("author").notNull(),
  agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
  runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
  stepId: text("step_id"),
  vote: feedbackVoteEnum("vote").notNull(),
  askId: uuid("ask_id").references((): AnyPgColumn => messages.id, { onDelete: "set null" }),
  note: text("note"),
  notedAt: ts("noted_at"),
}, (t) => [
  unique().on(t.userId, t.messageId),
  index("message_feedback_chat_id_idx").on(t.chatId),
  check("message_feedback_author", sql`${t.author} in ('ai', 'code', 'router')`),
  check("message_feedback_note", sql`${t.note} is null or (${t.vote} = 'down' and char_length(${t.note}) between 1 and 500)`),
  check("message_feedback_step_id", sql`${t.stepId} is null or char_length(${t.stepId}) between 1 and 64`),
]);

/**
 * M3 D1: working memory of a chat's task, one row per chat. A message in the same chat is a turn of the task (or its
 * follow-up on the same site) instead of a new order. `goal`: the order as the user gave it, after the PII scan
 * (a PII-looking order is stored as "(not kept)"). `site`: host the task works on. `tab_id` / `summary`: for later.
 * Never a session value (R2).
 */
export const chatTaskState = pgTable("chat_task_state", {
  ...owned(),
  chatId: uuid("chat_id").notNull().unique().references(() => chats.id),
  // Review fix 1 (migration 0013): a deleted run (session delete, retention) leaves the chat's task without a run.
  runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
  goal: text("goal").notNull(),
  site: text("site"),
  tabId: integer("tab_id"),
  summary: text("summary"),
  status: taskStateStatusEnum("status").notNull().default("open"),
  /** M12 J7 (0014): the run parked for a side task in this chat (paused), or null. One per chat. */
  parkedRunId: uuid("parked_run_id").references(() => runs.id, { onDelete: "set null" }),
  /** M12 J9 (0014): the brain's rolling summary of the older turns (value-blind, scrubbed) and how many it covers. */
  brainSummary: text("brain_summary"),
  brainSummaryTurns: integer("brain_summary_turns").notNull().default(0),
}, (t) => [index("chat_task_state_run_id_idx").on(t.runId)]);

/**
 * D-156 connectors: "notify me" on a connector that does not work yet (an id of packages/shared/src/connectors.ts).
 * One row per user and connector; no values, no PII.
 */
export const connectorInterest = pgTable("connector_interest", {
  ...owned(),
  connector: text("connector").notNull(),
}, (t) => [uniqueIndex("connector_interest_user_connector").on(t.userId, t.connector)]);

/**
 * M5 D3: rules the user taught ("remember …", "always …", "never …", or a hint kept with [keep this]). `scope_key`:
 * the host for `site`, the subagent id for `subagent`, null for `me`. `text` <= 300 chars, refused before it gets here
 * when it looks like PII, a secret or a session value (lib/memory). Approved rules go into the explorer prompt.
 */
export const memories = pgTable("memories", {
  ...owned(),
  scope: memoryScopeEnum("scope").notNull(),
  scopeKey: text("scope_key"),
  text: text("text").notNull(),
  status: memoryStatusEnum("status").notNull(),
  source: memorySourceEnum("source").notNull(),
});

// ── Audit ──────────────────────────────────────────────────────────────────

export const auditLog = pgTable("audit_log", {
  ...owned(),
  seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity().notNull().unique(),
  at: ts("at").notNull().defaultNow(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  target: text("target"),
});

/** Blobs whose row the retention job deleted; a key stays here until its blob delete succeeds (jobs role only). */
export const blobDeletes = pgTable("blob_deletes", {
  ...base(),
  key: text("key").notNull().unique(),
});

/**
 * Run WebSocket JWTs already used (docs/11 T3: one use). delete_after = the token's exp + 60 s (clock skew); rows are removed on the
 * next insert and by the retention job. Jobs role only (migration 0007).
 */
export const runJwtUses = pgTable("run_jwt_uses", {
  ...base(),
  deleteAfter: ts("delete_after"),
  jti: uuid("jti").notNull().unique(),
});

// ── Learning from runs (L1 / L2, 8 Dec 2026) ───────────────────────────────

/**
 * L1: the meaning vector of one saved skill version (name, sites, step LABELS: never a value, R2/R3), computed in our
 * server (lib/skills/similar-core.ts). `doc_hash` says which text it was made from, so a stale row is rebuilt.
 */
export const skillVectors = pgTable("skill_vectors", {
  ...owned(),
  skillId: uuid("skill_id").notNull().references(() => skills.id, { onDelete: "cascade" }),
  subagentId: uuid("subagent_id").notNull().references(() => subagents.id, { onDelete: "cascade" }),
  method: text("method").notNull(),
  docHash: text("doc_hash").notNull(),
  vec: jsonb("vec").$type<number[]>().notNull(),
}, (t) => [unique().on(t.skillId), index("skill_vectors_user_idx").on(t.userId)]);

/**
 * L2: what worked on a site, per step (labels only, never a value). `step_key` = op + the step's saved label
 * (`click:send`); one row per element that was tried for it (role + label). `role = ''` is the step's "page ready"
 * row: it carries only `wait_ms`. A row that failed 3 times in a row is deleted by code (lib/skills/step-memory.ts).
 */
export const siteStepMemory = pgTable("site_step_memory", {
  ...owned(),
  site: text("site").notNull(),
  stepKey: text("step_key").notNull(),
  role: text("role").notNull(),
  label: text("label").notNull(),
  pageSig: text("page_sig"),
  /** Decayed count of runs where this element worked (newer runs weigh more). */
  score: real("score").notNull().default(0),
  okRuns: integer("ok_runs").notNull().default(0),
  /** Failures in a row since it last worked; 3 drops the row. */
  fails: integer("fails").notNull().default(0),
  /** Tries the last run needed on this element (1 = first act worked). */
  tries: integer("tries").notNull().default(1),
  /** How long the page was waited for before the step could act (smoothed over runs). */
  waitMs: integer("wait_ms").notNull().default(0),
  /** The saved label this element replaced when a heal found it (labels only). */
  healedFrom: text("healed_from"),
  lastOkAt: ts("last_ok_at"),
  lastFailAt: ts("last_fail_at"),
}, (t) => [unique().on(t.userId, t.site, t.stepKey, t.role, t.label), index("site_step_memory_user_idx").on(t.userId, t.site)]);

/**
 * Feature #8 (migration 0030): files a run downloaded or the owner picked, per user (RLS) and per client
 * (`client_ref`, the owner's own label). Linked to run and step. Bytes in the BlobStore at `s3_key` (code only, R2).
 * `slot` = the file slot a saved skill names (`file.gstr2b`). Soft delete (`deleted_at`); retention: `expires_at`.
 */
export const storedFiles = pgTable("stored_files", {
  ...owned(),
  runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
  stepId: text("step_id"),
  clientRef: text("client_ref"),
  slot: text("slot"),
  source: text("source").$type<"download" | "upload" | "picked">().notNull(),
  name: text("name").notNull(),
  size: bigint("size", { mode: "number" }).notNull(),
  mime: text("mime").notNull(),
  type: text("type").notNull(),
  sha256: text("sha256").notNull(),
  s3Key: text("s3_key").notNull(),
  evidenceId: uuid("evidence_id").references(() => evidence.id, { onDelete: "set null" }),
  expiresAt: ts("expires_at").notNull().default(sql`now() + interval '365 days'`),
  deletedAt: ts("deleted_at"),
}, (t) => [
  index("stored_files_user_idx").on(t.userId, t.createdAt),
  index("stored_files_run_idx").on(t.runId),
  index("stored_files_slot_idx").on(t.userId, t.slot, t.createdAt).where(sql`${t.deletedAt} is null`),
  index("stored_files_evidence_idx").on(t.evidenceId),
]);

// ── #6 Loop over a list (migration 0031) ───────────────────────────────────

export const LIST_STATUSES = ["ready", "running", "paused", "stopped", "done"] as const;
export type ListStatus = (typeof LIST_STATUSES)[number];
export const LIST_ROW_STATUSES = ["queued", "running", "done", "failed", "needs_you"] as const;
export type ListRowStatus = (typeof LIST_ROW_STATUSES)[number];
/** One column of the sheet mapped to one value name of the skill (0-based column index, `session.x`). Never a value. */
export type ListColumnMap = { column: number; name: string }[];

/**
 * #6: one list order ("for each client in clients.xlsx, download GSTR-2B"): the skill, the owner's sheet (a session file,
 * pinned by sha256), the checked column map, the row count and the state. `headers` = the R2-safe header words.
 */
export const listRuns = pgTable("list_runs", {
  ...owned(),
  chatId: uuid("chat_id").references(() => chats.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id").notNull().references(() => workSessions.id),
  subagentId: uuid("subagent_id").notNull().references(() => subagents.id, { onDelete: "cascade" }),
  fileId: uuid("file_id").notNull().references(() => sessionFiles.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  fileSha256: text("file_sha256").notNull(),
  headers: jsonb("headers").$type<string[]>().notNull(),
  colMap: jsonb("col_map").$type<ListColumnMap>().notNull(),
  rowCount: integer("row_count").notNull(),
  status: text("status").$type<ListStatus>().notNull().default("ready"),
  stopOnFail: boolean("stop_on_fail").notNull().default(false),
  orderText: text("order_text"),
  /** D-startcard5 (0047): where the list's first row run went; every later row run goes there too. NULL until then. */
  where: text("where").$type<RunWhere>(),
}, (t) => [index("list_runs_user_idx").on(t.userId, t.chatId)]);

/** #6: one row of a list: index, status and the replay run that did it. No cell value (they go to run_values at the start). */
export const listRows = pgTable("list_rows", {
  ...owned(),
  listId: uuid("list_id").notNull().references(() => listRuns.id, { onDelete: "cascade" }),
  idx: integer("idx").notNull(),
  status: text("status").$type<ListRowStatus>().notNull().default("queued"),
  runId: uuid("run_id").references(() => runs.id, { onDelete: "set null" }),
  note: text("note"),
}, (t) => [unique("list_rows_list_idx_unique").on(t.listId, t.idx), index("list_rows_user_idx").on(t.userId), index("list_rows_run_idx").on(t.runId)]);

// ── Resolver cache (per user, structure only) ──────────────────────────────

export const resolverCache = pgTable("resolver_cache", {
  ...owned(),
  pageSig: text("page_sig").notNull(),
  intent: text("intent").notNull(),
  fingerprint: jsonb("fingerprint").notNull(), // role, label, near text — no values
  hits: integer("hits").notNull().default(0),
  lastOk: ts("last_ok"),
  lastFail: ts("last_fail"),
}, (t) => [unique().on(t.userId, t.pageSig, t.intent)]);

// ── Global tables (no owner; app role reads, jobs role writes) ─────────────

export const pageSignatures = pgTable("page_signatures", {
  ...base(),
  sig: text("sig").notNull().unique(),
  urlPattern: text("url_pattern").notNull(),
  staticTextSet: jsonb("static_text_set").$type<string[]>().notNull().default([]),
  firstSeen: ts("first_seen").notNull().defaultNow(),
  lastSeen: ts("last_seen").notNull().defaultNow(),
  sessionCount: integer("session_count").notNull().default(1),
});

/** Work sessions seen per page signature (page_signatures.session_count counts each once). Jobs role only (0007). */
export const pageSessions = pgTable("page_sessions", {
  ...base(),
  sig: text("sig").notNull(),
  sessionId: uuid("session_id").notNull(), // no FK: a counter, not session data
}, (t) => [unique().on(t.sig, t.sessionId)]);

/**
 * Free-text hashes not static yet, per page signature and work session (docs/03 V2: static once 2 sessions saw it).
 * `hash` is an HMAC of the snapshot's text hash (engine/pages.ts), so a stored row cannot be matched against a guessed
 * value without the server key. Jobs role only (0007); expires after 90 days unless promoted first.
 */
export const pageTextHashes = pgTable("page_text_hashes", {
  ...base(),
  deleteAfter: ts("delete_after"),
  sig: text("sig").notNull(),
  hash: text("hash").notNull(),
  sessionId: uuid("session_id").notNull(),
}, (t) => [unique().on(t.sig, t.hash, t.sessionId)]);

export const evalCases = pgTable("eval_cases", {
  ...base(),
  sourceRunId: uuid("source_run_id"),
  pageSig: text("page_sig").notNull(),
  step: jsonb("step").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  expected: jsonb("expected").notNull(),
});

export const aiModels = pgTable("ai_models", {
  ...base(),
  purpose: aiPurposeEnum("purpose").notNull().unique(),
  modelId: text("model_id").notNull(),
  pinnedAt: ts("pinned_at").notNull().defaultNow(),
  evalScore: real("eval_score"),
});

/**
 * C1 (D-conn1): one linked app per user and provider (`gmail`, `demo`, `mcp:<host>` for a custom MCP server, C4).
 * `token_ciphertext` = vault envelope (JSON `{ciphertext, dataKeyId}`) of the token set JSON
 * `{access_token, refresh_token?, expires_at?}`, aad = this row's id: a ciphertext copied to another row does not
 * open. The token never leaves code (R2). `config`: per-provider settings without secrets (C4: the server link and
 * which tools are allowed / ask first). RLS owner_only (migration 0017).
 */
export const connections = pgTable("connections", {
  ...owned(),
  provider: text("provider").notNull(),
  status: text("status").$type<"connected" | "expired" | "revoked" | "error">().notNull().default("connected"),
  scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
  accountLabel: text("account_label"),
  tokenCiphertext: text("token_ciphertext").notNull(),
  config: jsonb("config").$type<Record<string, unknown>>(),
  lastUsedAt: ts("last_used_at"),
}, (t) => [uniqueIndex("connections_user_provider").on(t.userId, t.provider)]);

/**
 * Feature #12 (migration 0034): a password manager the user connected as a login source (Bitwarden, 1Password). The
 * credentials are a vault envelope (aad = row id), opened only by packages/db/src/password-sources.ts openPmSecret for
 * the login fill in code (R2: never logged, never in a prompt). `config`: non-secret settings only. RLS owner_only.
 */
export const passwordSources = pgTable("password_sources", {
  ...base(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").$type<"bitwarden" | "1password">().notNull(),
  status: text("status").$type<"connected" | "error">().notNull().default("connected"),
  accountLabel: text("account_label"),
  tokenCiphertext: text("token_ciphertext").notNull(),
  config: jsonb("config").$type<Record<string, string>>().notNull().default({}),
  lastUsedAt: ts("last_used_at"),
  lastCheckedAt: ts("last_checked_at"),
}, (t) => [uniqueIndex("password_sources_user_provider").on(t.userId, t.provider)]);

/**
 * C1 (D-conn1, D-cc2): a connector "send" call the brain asked for, waiting for the user's Yes on its approve card.
 * The card carries only this row's id; the tool and its (value-blind) input stay here. Yes moves `pending` ->
 * `running` once (a replayed Yes finds no pending row and does nothing). RLS owner_only (migration 0017).
 */
export const connectorCalls = pgTable("connector_calls", {
  ...owned(),
  chatId: uuid("chat_id").notNull().references(() => chats.id),
  sessionId: uuid("session_id").notNull().references(() => workSessions.id, { onDelete: "cascade" }),
  runId: uuid("run_id"),
  tool: text("tool").notNull(),
  input: jsonb("input").notNull(),
  status: text("status").$type<"pending" | "running" | "done" | "declined" | "failed" | "expired">().notNull().default("pending"),
  /** D-rev13 (0018): name -> the value's hash when the approve card was posted (never a value). */
  valueStamps: jsonb("value_stamps").$type<Record<string, string>>(),
});

// ── Workflows (#5, #14; 0035; D-wf1) ─────────────────────────────────────────
// Saved skills chained into one workflow. Definitions hold value NAMES only (R2); versions are hashed and signed (R8).

export const workflows = pgTable("workflows", {
  ...owned(),
  name: text("name").notNull(),
  /** 5-field cron read in Asia/Kolkata; null = no schedule. */
  schedule: text("schedule"),
  /** When the schedule is next due (the jobs tick starts a run at or after it). */
  nextDueAt: ts("next_due_at"),
  archived: boolean("archived").notNull().default(false),
}, (t) => [index("workflows_user_idx").on(t.userId)]);

export const workflowVersions = pgTable("workflow_versions", {
  ...owned(),
  workflowId: uuid("workflow_id").notNull().references(() => workflows.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  definition: jsonb("definition").$type<WorkflowDefinition>().notNull(),
  contentHash: text("content_hash").notNull(),
  kmsSignature: text("kms_signature"),
  status: text("status").$type<"draft" | "approved" | "retired">().notNull().default("draft"),
  ...approval(),
}, (t) => [unique("workflow_versions_unique").on(t.workflowId, t.version), index("workflow_versions_user_idx").on(t.userId)]);

export const workflowRuns = pgTable("workflow_runs", {
  ...owned(),
  workflowId: uuid("workflow_id").notNull().references(() => workflows.id, { onDelete: "cascade" }),
  versionId: uuid("version_id").notNull().references(() => workflowVersions.id),
  /** The work session whose vault holds this run's values (by name). */
  sessionId: uuid("session_id").notNull().references(() => workSessions.id, { onDelete: "cascade" }),
  chatId: uuid("chat_id"),
  trigger: text("trigger").$type<WorkflowTrigger>().notNull(),
  status: text("status").$type<WorkflowRunStatus>().notNull().default("running"),
  /** Index of the block being run (or next to run). */
  cursor: integer("cursor").notNull().default(0),
  blocks: jsonb("blocks").$type<WorkflowBlockState[]>().notNull().default([]),
  /** A wait block's end: the jobs tick wakes the run then. */
  wakeAt: ts("wake_at"),
  endedAt: ts("ended_at"),
}, (t) => [index("workflow_runs_user_idx").on(t.userId, t.workflowId)]);

/** #14: per workflow, a recipient / URL the owner answered once (salted hash, never the address). */
export const workflowTargets = pgTable("workflow_targets", {
  ...owned(),
  workflowId: uuid("workflow_id").notNull().references(() => workflows.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"email" | "http">().notNull(),
  targetHash: text("target_hash").notNull(),
  verdict: text("verdict").$type<"allow" | "deny">().notNull(),
}, (t) => [unique("workflow_targets_unique").on(t.workflowId, t.kind, t.targetHash)]);

/** #14: hosts an HTTP block of this user may call. */
export const httpAllowlist = pgTable("http_allowlist", {
  ...owned(),
  host: text("host").notNull(),
}, (t) => [unique("http_allowlist_unique").on(t.userId, t.host)]);

/**
 * #14 (0036): the owner's one question for a new recipient / URL of a workflow run. Hashes only (never the address);
 * Yes -> workflow_targets allow, No -> deny. One per (run, block).
 */
export const workflowAsks = pgTable("workflow_asks", {
  ...owned(),
  workflowId: uuid("workflow_id").notNull().references(() => workflows.id, { onDelete: "cascade" }),
  workflowRunId: uuid("workflow_run_id").notNull().references(() => workflowRuns.id, { onDelete: "cascade" }),
  blockId: text("block_id").notNull(),
  kind: text("kind").$type<"email" | "http">().notNull(),
  targetHashes: text("target_hashes").array().notNull(),
  status: text("status").$type<"pending" | "yes" | "no">().notNull().default("pending"),
  answeredAt: ts("answered_at"),
  /** MED-1: set on a run's ask that waits on another run's card (same workflow, same targets): no card of its own. */
  viaAskId: uuid("via_ask_id").references((): AnyPgColumn => workflowAsks.id, { onDelete: "set null" }),
}, (t) => [unique("workflow_asks_unique").on(t.workflowRunId, t.blockId)]);
// ── #15 public API (migration 0040, D-api1) ────────────────────────────────────────────────────────────────────

/** A user's API key. Only the sha256 of the whole key is stored; `prefix` is its public id. RLS owner_only. */
export const publicApiKeys = pgTable("public_api_keys", {
  ...owned(),
  name: text("name").notNull(),
  prefix: text("prefix").notNull().unique("public_api_keys_prefix_unique"),
  keyHash: text("key_hash").notNull().unique("public_api_keys_hash_unique"),
  scopes: text("scopes").array().notNull(),
  ratePerMin: integer("rate_per_min").notNull().default(120),
  lastUsedAt: ts("last_used_at"),
  revokedAt: ts("revoked_at"),
});

/** One idempotent request per (key, Idempotency-Key): the request's hash and the first response (never a value). */
export const apiIdempotency = pgTable("api_idempotency", {
  ...owned(),
  keyId: uuid("key_id").notNull().references(() => publicApiKeys.id, { onDelete: "cascade" }),
  idemKey: text("idem_key").notNull(),
  route: text("route").notNull(),
  requestHash: text("request_hash").notNull(),
  statusCode: integer("status_code"),
  response: jsonb("response"),
  expiresAt: ts("expires_at").notNull(),
}, (t) => [unique("api_idempotency_key_unique").on(t.keyId, t.idemKey)]);

/** Fixed one-minute windows per key (rate limit). */
export const apiRateWindows = pgTable("api_rate_windows", {
  userId: uuid("user_id").notNull().references(() => users.id),
  keyId: uuid("key_id").notNull().references(() => publicApiKeys.id, { onDelete: "cascade" }),
  windowStart: ts("window_start").notNull(),
  hits: integer("hits").notNull().default(0),
}, (t) => [primaryKey({ name: "api_rate_windows_pk", columns: [t.keyId, t.windowStart] })]);

/** A webhook URL of a user; the signing secret is a vault envelope (aad = row id). */
export const webhookEndpoints = pgTable("webhook_endpoints", {
  ...owned(),
  url: text("url").notNull(),
  secretCiphertext: text("secret_ciphertext").notNull(),
  active: boolean("active").notNull().default(true),
});

/** The webhook outbox: written by the runs trigger in the status change's own transaction (0040). */
export const webhookEvents = pgTable("webhook_events", {
  ...owned(),
  endpointId: uuid("endpoint_id").notNull().references(() => webhookEndpoints.id, { onDelete: "cascade" }),
  runId: uuid("run_id").notNull(),
  type: text("type").notNull(),
  /** The run's own status and its open gate kind at the change (written by the trigger). */
  runStatus: text("run_status").notNull(),
  gateKind: text("gate_kind"),
  body: text("body"),
  status: text("status").$type<"pending" | "delivered" | "dead">().notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: ts("next_attempt_at").notNull().defaultNow(),
  lastError: text("last_error"),
  deliveredAt: ts("delivered_at"),
});
