import { z } from "zod";
import { HOST_RE } from "../../app/(app)/settings/rules/schema"; // relative: node:test (tsx from the repo root) has no "@/" alias
import { ENUMS } from "./shared-shim";
import { ROUTE_ACTIONS } from "../../lib/route-skill-check";

const zUuid = z.uuid();
/** Same as schemas.ts `Id` (kept here: schemas.ts imports this file for the text card's `buttons`, M10 I2). */
const Id = z.string().min(1).max(128);

/**
 * The v2.1 chat card actions (moved here from the removed components/cards in FX4.4). `start_run`,
 * `confirm_rule` and `check_site` are still accepted from old pages and stored cards.
 */
export const zChatAction = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("start_run"), subagentId: zUuid, sessionId: zUuid.optional() }),
  z.strictObject({ type: z.literal("teach"), agentId: zUuid.nullable() }),
  z.strictObject({ type: z.literal("continue"), runId: zUuid }),
  z.strictObject({ type: z.literal("open_review"), runId: zUuid }),
  z.strictObject({ type: z.literal("open_run"), runId: zUuid }),
  z.strictObject({ type: z.literal("open_evidence"), evidenceId: zUuid }),
  z.strictObject({ type: z.literal("confirm_rule"), ruleId: zUuid, verdict: z.enum(ENUMS.ruleVerdict) }),
  z.strictObject({ type: z.literal("check_site"), domain: z.string().regex(HOST_RE) }), // opens the Settings form
]);

/**
 * What a template button asks the page to do (T6: buttons send actions, never AI text).
 * Reused from the chat cards: `continue`, `open_run`, `open_evidence` (zChatAction).
 * New here (server handlers come in FX4.2–FX5): every other type below.
 * This union is also the zod schema for the trust boundary when an action is posted to the server.
 */
const runId = { runId: Id };

const zTemplateOwnAction = [
  // taskText: the order that names the soldier (its values are taken from it first, lib/order-values.ts).
  // loop 9.4: no agent choice in the chat; `open_officer`, `pick_another` and `agent_create` are gone.
  z.strictObject({
    type: z.literal("run_start"), subagentId: Id, contextLabel: z.string().max(80).optional(), taskText: z.string().max(200).optional(),
    /** D-rev28: the order's action the router read ("I know this one"), stored on the run at creation. */
    orderAction: z.enum(ROUTE_ACTIONS).optional(),
  }),
  // teach (start training = main path, F-02; demo = "i will show you" fallback, F-03)
  z.strictObject({
    type: z.literal("teach_start"),
    mode: z.enum(["training", "demo"]),
    taskText: z.string().max(200),
    agentId: Id.optional(),
    startUrl: z.url({ protocol: /^https?$/ }).max(2000).optional(),
    /** D-rev25: re-learn this saved skill (its old steps as the guide; a save is its next version). */
    relearn: Id.optional(),
    /** D-rev32 (5): the order's action the router read, stored on the learning run. */
    orderAction: z.enum(ROUTE_ACTIONS).optional(),
  }),
  // FIND (layer 4): the answer to "Use <skill>?". The server reads the order, the candidate and the list from the stored card;
  // the client sends only its choice and, for [Other skill], one id (checked against the card's own list).
  z.strictObject({ type: z.literal("skill_pick"), choice: z.enum(["yes", "other", "new"]), subagentId: Id.optional() }),
  // EXT (lane X): the extend card's [Use skill + learn the extra]. The card (stored by the server) holds the order, the kinds of
  // "more" and the count: nothing of it comes from the client. [Learn from scratch] is teach_start, [Just replay] is run_start.
  z.strictObject({ type: z.literal("extend_start"), subagentId: Id }),
  // EXT (lane X): the end card of an extend run: update the skill, save a new one (`name`), or save nothing.
  z.strictObject({ type: z.literal("extend_finish"), ...runId, choice: z.enum(["update", "new", "none"]), name: z.string().trim().min(2).max(40).optional() }),
  // #6 loop over a list: the list card's buttons (the list id only; the server reads the stored list under RLS). list_next is
  // sent by the card itself while the list runs and no row is live (the next row's run starts like [run it]).
  z.strictObject({ type: z.literal("list_start"), listId: Id, stopOnFail: z.boolean().optional() }),
  z.strictObject({ type: z.literal("list_next"), listId: Id }),
  z.strictObject({ type: z.literal("list_control"), listId: Id, control: z.enum(["pause", "resume", "stop", "cancel"]) }),
  z.strictObject({ type: z.literal("teach_upload_guide"), taskText: z.string().max(200), agentId: Id.optional() }),
  // run_progress / your_turn
  z.strictObject({ type: z.literal("focus_tab"), ...runId }),
  z.strictObject({ type: z.literal("use_tab"), ...runId }), // CORE2-5 phase 2: re-pin a held run to the tab in front
  z.strictObject({ type: z.literal("run_pause"), ...runId }),
  z.strictObject({ type: z.literal("run_stop"), ...runId }),
  // M6 E4: an old other-chat card's [go to it] opens that chat (navigation). Its [stop it] is gone (RN-4, CORE2-2).
  z.strictObject({ type: z.literal("open_chat"), chatId: Id }),
  // M3 C3: "I can't read this page yet" card: try again (start sent again + look) / I opened it (look again)
  z.strictObject({ type: z.literal("load_retry"), ...runId }),
  z.strictObject({ type: z.literal("load_opened"), ...runId }),
  // M8 F3: "I see no change on the page. Continue anyway?" [yes]: save the user's step as it is and go on
  // Review 6 Dec: `stepId` ties [yes] to the step it asked about; an old [yes] for another step only checks the page.
  z.strictObject({ type: z.literal("done_anyway"), ...runId, stepId: z.string().min(1).max(64).optional() }),
  // M5 D3: text card of a taught rule: [forget] deletes it, [keep this] approves a rule proposed from a hint
  z.strictObject({ type: z.literal("memory_forget"), memoryId: Id }),
  z.strictObject({ type: z.literal("memory_keep"), memoryId: Id }),
  z.strictObject({ type: z.literal("gate_input_save"), ...runId, stepNo: z.number().int(), value: z.string().max(200) }),
  // field_review
  z.strictObject({ type: z.literal("vault_reveal"), ...runId, key: z.string().max(120) }),
  z.strictObject({ type: z.literal("field_edit"), ...runId, key: z.string().max(120) }),
  z.strictObject({ type: z.literal("field_review_confirm"), ...runId }),
  // rule_confirm (the old `confirm_rule` needs a stored rule id; this card has domain + action only)
  z.strictObject({
    type: z.literal("rule_save"),
    domain: z.string().max(253),
    action: z.string().max(60),
    verdict: z.enum(ENUMS.ruleVerdict),
    runId: Id.optional(),
  }),
  // save_subagent
  z.strictObject({
    type: z.literal("subagent_save"),
    draftSkillId: Id,
    name: z.string().trim().min(2).max(40),
    place: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("agent"), agentId: Id }),
      z.strictObject({ kind: z.literal("new"), name: z.string().trim().min(2).max(40) }),
    ]),
  }),
  // D-fixg: the result card's [Update <skill>]: the draft becomes the next version of that saved skill (never a second skill).
  z.strictObject({ type: z.literal("subagent_update"), draftSkillId: Id, subagentId: Id }),
  z.strictObject({ type: z.literal("open_draft"), draftSkillId: Id }),
  z.strictObject({ type: z.literal("draft_discard"), draftSkillId: Id }),
  // result / error
  z.strictObject({ type: z.literal("run_again"), ...runId }),
  // loop 8.5: thumbs on the result card, codes only (zRunFeedback checks it again on the server)
  z.strictObject({ type: z.literal("result_feedback"), ...runId, vote: z.enum(ENUMS.feedbackVote), reason: z.enum(ENUMS.feedbackReason).optional() }),
  z.strictObject({ type: z.literal("run_retry"), ...runId, fromStep: z.number().int().min(1).optional() }),
  z.strictObject({ type: z.literal("edit_steps"), ...runId, stepNo: z.number().int().min(1).optional() }),
  z.strictObject({ type: z.literal("take_over"), ...runId }),
  z.strictObject({ type: z.literal("open_settings"), page: z.enum(["keys", "rules"]) }),
  // missing_data: typed values go to the session vault through the app, never to the AI (R2/R3).
  // Files are passed out of band (OnTemplateAction `extra.files`) and uploaded by the page.
  z.strictObject({
    type: z.literal("missing_data_submit"),
    runId: Id.optional(),
    values: z.array(z.strictObject({ key: z.string().max(120), value: z.string().max(500) })).max(10),
    fileKeys: z.array(z.string().max(120)).max(10),
    // M12 J4 (D-cc1): a password (secret) value: true = "save for next time"; absent / false = only this run.
    keep: z.boolean().optional(),
  }),
  // file_card
  z.strictObject({ type: z.literal("file_open"), fileId: Id }),
  z.strictObject({ type: z.literal("file_download"), fileId: Id }),
  // client only: hide the card (agent_create "cancel")
  z.strictObject({ type: z.literal("dismiss") }),
  // M12 J8: an ask_choice option: its text goes as the user's message through the normal order path (same checks
  // as a typed message: 1-400 chars, PII scan, the brain). Code builds it from the checked options.
  z.strictObject({ type: z.literal("say"), text: z.string().trim().min(1).max(400) }),
  // D-startcard1: the chat-start card's answer: where the held task runs (the server reads the held start and the card's own
  // places; a place the card drew off is refused). `remember` = "Remember my choice" (users.settings.defaultWhere).
  z.strictObject({ type: z.literal("where_pick"), where: z.enum(["local", "server"]), remember: z.boolean().optional() }),
  /** D-rev28: "Is this for the running … task, or a new task?": the user's words again, for the run or as a new order. */
  z.strictObject({ type: z.literal("task_words"), runId: Id, as: z.enum(["steer", "answer", "new"]), text: z.string().trim().min(1).max(400) }),
  // ── M12 hands lane (J3, D-cc2): the approve gate "Click <label> on <site>?" (code-built buttons only) ──
  // Yes: the server checks the gate is still open and SUBMIT, then the extension clicks the recorded element.
  // EXT (D-cc2, 7 Dec): `cover` = [Yes, N]: one Yes for the N sends of the run's loop. A flag only: the count is the run's own, never the click's.
  // Panel spec 3: `pageSig` = the page the approval card was made for; a press on another page is refused (a new card is shown).
  z.strictObject({ type: z.literal("approve_click"), ...runId, gateId: Id, cover: z.boolean().optional(), pageSig: z.string().regex(/^[0-9a-f]{16}$/).optional() }),
  // Panel spec 4: the draft card's Send: the words AS SHOWN (the user's edits) and the press id (the card's one press). The server
  // sends only the open draft of this gate, once; a changed body is saved and typed again before the send.
  z.strictObject({
    type: z.literal("draft_send"), ...runId, gateId: Id, pageSig: z.string().regex(/^[0-9a-f]{16}$/),
    pressId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/).optional(), body: z.string().max(4096).optional(), subject: z.string().max(300).optional(),
  }),
  // Owner 15 Dec 2026 ("Switch it on"): a PAYMENT / DSC / EVC card's [Take control]: the tab is the user's for THIS gate on THIS page
  // (takeOverRun: the extension refuses every act). Never a click on Pay / Sign: FINORCH never pays or signs.
  z.strictObject({ type: z.literal("gate_take_control"), ...runId, gateId: Id, pageSig: z.string().regex(/^[0-9a-f]{16}$/) }),
  // ... and its [Hand back]: the run is the agent's again; it reads the tab first and ticks the step only when the page shows it done.
  z.strictObject({ type: z.literal("gate_hand_back"), ...runId, gateId: Id, pageSig: z.string().regex(/^[0-9a-f]{16}$/) }),
  // D-cloudrun7: a DSC card met in the FINORCH live browser: [Continue in my Chrome] pauses the run, stops the live browser and moves the
  // run to the user's own Chrome (their DSC token is there). Never a click on Sign.
  z.strictObject({ type: z.literal("gate_use_my_chrome"), ...runId, gateId: Id }),
  // No, do this instead: the card shows a small text box; `words` (optional) go to steer; the gate closes unclicked.
  z.strictObject({ type: z.literal("reject_click"), ...runId, gateId: Id, words: z.string().trim().max(400).optional() }),
  // ── C1 connectors (D-conn1, D-cc2): "Send <what> with <app>?" for a connector "send" tool (code-built buttons) ──
  // Yes: the server takes the one-time call id (pending -> running) and runs the tool; a replayed Yes does nothing.
  z.strictObject({ type: z.literal("approve_tool"), chatId: Id, callId: Id }),
  // No, do this instead: the call closes unrun; `words` (optional) go to the chat as the user's message.
  z.strictObject({ type: z.literal("reject_tool"), chatId: Id, callId: Id, words: z.string().trim().max(400).optional() }),
  // ── #14 (D-wf1): a workflow's email / web-address block asks about a NEW recipient or URL (code-built buttons) ──
  // Yes / No: the server takes the one-time ask id (pending -> answered) under RLS, stores the answer per workflow and resumes the run.
  z.strictObject({ type: z.literal("wf_ask_answer"), askId: zUuid, yes: z.boolean() }),
  // ── D-integ-review2 (closes SHORTCUTS 378): a government run ended before the owner's Submit (code-built buttons) ──
  // submitted: the owner says it is filed (owner_submit_at); false = nothing to submit (the owed mark is cleared). Once, RLS, audited.
  z.strictObject({ type: z.literal("owner_submit"), ...runId, submitted: z.boolean() }),
] as const;

export const zTemplateAction = z.discriminatedUnion("type", [...zChatAction.options, ...zTemplateOwnAction]);
export type TemplateAction = z.infer<typeof zTemplateAction>;
export type OnTemplateAction = (action: TemplateAction, extra?: { files?: Record<string, File> }) => void;
