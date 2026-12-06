# Decisions

Every major choice the spec did not make. The owner reads this at each milestone.

| # | Date | Choice | Reason | How to undo |
|---|---|---|---|---|
| 1 | 2026-12-06 | The explorer table builder (`explorerTable`) and the page guard live in `@orchesh/ai-proxy` (new dep on `@orchesh/snapshot`), not in `@orchesh/snapshot` | The guard needs ai-proxy's `flagInjection`; snapshot must stay free of ai-proxy. Explorer eval cases make no AI call (the check is the table code builds; `zExploreAct` stays in apps/web) | Move `page-guard.ts` back to apps/web, drop the dep + lockfile lines, drop the explorer branch in evals |
| 2 | 2026-12-06 | Reach bench: "found" = a snapshot control at the element or inside it, never around it; page walk moved from `sigs.ts` to `walk.ts` (shared, same steps) | A click on an outer row never reaches an inner click handler (chat fixture); one walk keeps sigs and bench on the same pages | Inline `walk.ts` back into `sigs.ts`; widen `found` in `bench/reach.ts` |
| 3 | 2026-12-06 | M12.2: `fromDom` takes an optional `isPointer` hook; only a `row` / `gridcell` / `listitem` that sets `cursor:pointer` itself becomes a row button (markup name), not any pointer element | The bench's only miss (read from the fixtures, no sim run) is the chat cell; a generic pointer card would hide its text behind one markup name. Page signatures change on pages with such cells | Drop the third `fromDom` argument in `apps/extension/src/page/snapshot.ts` and `bench/reach.ts` (dom.ts then behaves as before) |
| 4 | 2026-12-06 | M13.1: a screenshot is a step thumbnail when its `x-step-id` names a step the run saved (`run_steps.saved_step_id`); no new evidence kind. Migration 0015 (0014 on the loop branch, renumbered at merge D-merge-m11) = partial unique index (run_id, step_id) for screenshots with a step id (the column already existed) | Keeps one enum, keeps the before-submit slot free, stops a retried upload storing two thumbnails | Drop index `evidence_one_screenshot_per_step` + 0015, drop the `stepId` argument of `evidenceSlotFree` |
| 5 | 2026-12-06 | M13.2: the server names the step to thumbnail in the `progress` frame (`thumb_step`, optional) instead of a new frame; a lost thumbnail is quiet (no missed count, no `evidence/missing` audit row) | One optional field keeps old extensions working; reporting every lost thumbnail would flood the run's missing-evidence list, which is for the two FX7.4 moments | Drop `thumb_step` from `zServerFrame` progress and `progressFrame`, and the progress-handler branch in `background.ts` |
| 6 | 2026-12-06 | M14.1: Recorder export writes your-turn steps as `customStep` rows named `finorch.your_turn` ({gate, intent}); selectors are `aria/<label>[role="<role>"]`; a SELECT saved with a fixed `option` (no `session.x`) exports that option text | JSON has no comments and Recorder replay skips custom steps; the role in the selector lets import (14.2) tell TYPE / SELECT / UPLOAD apart and give back the same steps; the option is a site constant already in the signed recipe, not a session value | Drop gates from `toStep` (or export them as nothing), drop the `[role=...]` suffix in `ariaSelector`, return null for option-only SELECT in `changeValue` (`apps/web/src/lib/recorder-json.ts`) |
| 7 | 2026-12-06 | M14.2: export adds a `finorch` note per step (id, intent, page, op, expect, by; Recorder ignores unknown keys); import uses it when present. A foreign recording's steps get page `imported`, by "you", and any typed text becomes `UNBOUND` (named and asked by the demo path). Import runs as a `demo` run in a new chat and reuses the demo path's end (`stepsToDraft`, factored out of `demoToDraft`); the start page is kept only if its site already has a confirmed allow rule | Without page signatures and ids an import cannot give back "the same steps"; the demo path already turns unnamed steps into asked values and ends on the result card; a foreign file is untrusted so no raw text is kept (R2, R3) and `checkSavedSteps` turns login / pay / submit controls into your-turn steps (R4) | Drop `metaOf` from `toStep` in `apps/web/src/lib/recorder-json.ts`; delete `app/(app)/library/{actions.ts,ImportRow.tsx}` and the row in `library/page.tsx`; inline `stepsToDraft` back into `demoToDraft` |
| 8 | 2026-12-06 | CORE2-2 (D-core2-2a..c, D-rev19, D-rev22): the controller (`apps/web/src/lib/controller/`) is the one path for user events. Phase 1 built and tested it with fakes; phase 2 moved the chat words, the chat card buttons (`continue`, `done_anyway`, `field_review_confirm`, `load_retry`/`load_opened`, `confirm_rule`/`rule_save`, `run_retry`, pause/stop, approve/reject), the run page, `/api/runs` control, the side panel frames, `/api/extension/runs` and `take_over` (D-core2-2d) onto `handleUserEvent` and deleted the word-list paths in the list below (SPEC-5 §6.5). A run page "I did it" for a run that is not its chat's task closes nothing (no `closeGate` fallback). `check_wait` = `controller/check-wait.ts checkWait` (ok today; CORE2-4 adds postconditions there) | The bench is the gate for changes to the live chat paths; the table, the R2 guard, the gate-id check and the lock are proved first; one path means a button and the same words do the same thing, and a closed SUBMIT wait is never a send (D-cc2) | Revert the phase 2 commits (call sites back to their old bodies); delete `apps/web/src/lib/controller/` only after that |

## CORE2-2 phase 2 list (SPEC-5 §6.5: every path and its fate)

Status 7 Dec 2026 (D-core2-2b, D-core2-2c, D-rev22 part 2, D-core2-2d): every path below is done. D-rev22 part 2
moved `done_anyway` (humanDone force at wait:stuck; at a SUBMIT wait it is a check that fails, never a close),
`field_review_confirm` (learning: the press at wait:review; saved skill: `approve`), `load_retry`/`load_opened`,
`confirm_rule`/`rule_save` (the controller `answer` with the rule choice; its stop of the held run is in the effect),
`run_retry` on the chat's current run (`retry_step`; a named step or an older run keeps `retryRun`), and removed the
run page's fallback `closeGate`. D-core2-2d moved the side panel frames (continue, control, the new `approve` with
its gate id; event id = run id + seq; as the socket's user via `asDeviceUser`), `/api/extension/runs/:id/{pause,stop}`
and `take_over` (= `pause` with its reason); `check_wait` asks `lib/controller/check-wait.ts checkWait` first (the
CORE2-4 hook). Stay data paths: value cards (`missing_data_submit` with a run, R2), `skip`, `manual_step`, the
extension's auto continue and its own continue after an approved click, and [use this tab] (`use_tab`: it only
re-pins a held run and sends its start). `words:buttons-and-side-panel-same-path` passes (knownRed removed).

Line numbers are on 05ff5a4. "→ controller" = the call site sends a `UserEvent` to `handleUserEvent` (with its event
id) and the old body becomes the bound `Effects` member.

### Call sites that move to `handleUserEvent`

| Path | Event | Fate |
|---|---|---|
| `app/(app)/chat/actions.ts` placeOrder 177-221 + brainOrder 246-407 | words | → controller; `classify` = brainChat with `intentTool(allowed)` |
| actions.ts brain-off path 183-219 (`isDoneWords`, `answerSite`, `waitingAsk`, `teach`, `chatTurn`, `takeTurn`) | words | → controller ("/" commands + buttons); the path is deleted |
| actions.ts runAction `continue` / `done_anyway` 1157 | button | → controller `confirm_done` (`done_anyway` = humanDone force: a `force` arg on confirm_done or its own effect) |
| actions.ts `field_review_confirm` 1215 | button | → controller `confirm_done` at wait:review (D-152) |
| actions.ts `run_pause` / `run_stop` 1208, `take_over` 1221 | button | → controller `pause` / `stop`; take_over: own intent or `pause` with reason (A1) |
| actions.ts `run_retry` 1237 | button | → controller `resume` (parked) / `retry_step` (ended) |
| actions.ts `load_retry` / `load_opened` 1192 | button | → controller `retry_step` / `confirm_done` at wait:stuck (stuckLoad) |
| actions.ts `approve_click` 1338, `reject_click` 1350 | button | → controller `approve` / `decline` WITH `gateId` (D-rev19) |
| actions.ts `confirm_rule` 1255, `rule_save` 1271 | button | → controller `answer` at wait:answer (A8); `siteRuleDecided` (training.ts 1559) becomes the bound effect |
| actions.ts `missing_data_submit` 1304 | button | → controller `answer`; the button event needs a payload (`values`, `fileKeys`, `keep`) so the typed values are kept (vault path, never in the intent) |
| actions.ts `say` 1230 | button | → controller as words |
| actions.ts `stop_other` 1168, `otherOpenRun` 480-491, `replyOtherChat` | button | DELETE (RN-4; with CORE2-5) |
| `app/(app)/runs/[id]/actions.ts` 44-56 (continue = closeGate only, A10) | button | → controller |
| `app/(app)/runs/[id]/review/actions.ts` 39 ("Run not found") | button | → controller (`summary` in done, never "Run not found") |
| `app/api/runs/[id]/{pause,resume,stop}` → `lib/runs.ts` userRunControl 52 | button | → controller |
| `app/api/extension/runs/[runId]/{pause,stop}` → `lib/runs.ts` deviceRunControl 66 | panel | → controller (D-core2-2d: `[runId]/control.ts`, as the device's user) |
| side panel frames: `continue` (training.ts 1934, loop.ts 1137), `control` (training.ts onControl 1756, gateway.ts defaultControl 153) | panel | → controller (D-core2-2d: gateway → `lib/controller/panel.ts`; the loop's handler is the bound effect; `take_over` = pause, `skip` stays data; new `approve` frame = [Yes]) |
| `manual_step` frame (training.ts 1935, gateway.ts 187) | panel | stays a data frame (the recorded step), not an intent |
| `park.ts` backToParked 50 ("Back to …?" card) | button | its [resume] sends `resume` to the controller |
| `lib/brain/tools.ts` fixed `BRAIN_TOOLS` enum 15 + `runBrainTools`, `hands.control` / `hands.steer` (actions.ts 293-335) | words | replaced by `intentTool(allowed)` + the controller; keep the R2 text checks (`unsafe`, `cleanList`) |
| `lib/brain/context.ts` stateText 251 | - | gets `controllerText(state, allowed)` in a new `<controller>` slot of brain.md |

### Word-list paths that are deleted

| Path | Fate |
|---|---|
| `lib/done-words.ts` DONE_PHRASES / isDoneWords (+ test); uses brain.ts 94, actions.ts 183 | DELETE; move `normaliseDone` into context.ts first (KNOWN_SHORT needs it) |
| actions.ts doneTurn 608-630, D-152 branch 1006 | DELETE (controller `check_wait`) |
| actions.ts takeTurn 499-523 + canned lines 581-591 (`notPassedWords`, `waitingStepWords`, `GOING_ON`, `HINT_TAKEN`), 229-236 | DELETE (one reply from the action result) |
| `lib/brain/brain.ts` code-first block 94-101 (`via: "code"`) | DELETE |
| `lib/chat-answer.ts` looksLikeOrder 33 | DELETE (`/` stays explicit syntax) |
| actions.ts answerSite ORDINAL 839 + prefix match 895-901 | DELETE the word match; the brain gives `answer {option}` |
| `lib/memory/memory.ts` teachingFrom LEAD / NOT_A_RULE 28-30 as a router (actions.ts teach 556) | DELETE as a router; the brain gives `rule`; keepRule (PII check) stays |
| `lib/engine/hints.ts` steerWay `reopen` branch 70-72 ("type it again", D-149) | DELETE (`retry_step` → `redoStep`) |
| hints.ts steerWords 82 | DELETE |
| KNOWN_SHORT + looksLikeSecretReply (context.ts 177-195) | KEEP (A6, R2 guard; used by `secretGuard`) |
| declinedWords, DECLINED_WORDS, closedWords | KEEP (A5: reply texts) |

### Gaps phase 2 must close

| Gap | Note |
|---|---|
| "type it again" in replay | `abortCurrentStep` is training-only (training.ts 1149) and steerRun returns `no` for replay: `redoStep` needs a replay redo (loop.ts) |
| `checkPost` | until CORE2-4: "wait" = closeGate (today's continue), "step" = humanDone; then the postcondition registry |
| event id store | `LockedChat.claim` = `claimVia(claimEvent, tx, chatId)`: lane core2-5 migration 0020 `controller_events` + packages/db `claimEvent(tx, chatId, eventId): Promise<boolean>` (ON CONFLICT DO NOTHING). Ids: the message id for words, card message id + action for buttons, run id + seq for frames |
| facts loader | `ControllerFacts` from load.ts brainRun + chat_task_state + CORE2-5 fields (`needs_repair`, `chats.subagent_id`, pause reason A1) + `secretField` (liveSnap) |
| stale reaper (A3) | `lib/jobs/stale-runs.ts` LIVE 19 must skip waiting_human, paused, needs_repair (CORE2-5 owns the file) |
