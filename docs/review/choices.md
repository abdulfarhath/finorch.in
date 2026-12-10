# lane/choices: page choices as a class (incident run 01a25e4a)

Owner order in the incident: "open github and create a repository". Four things broke in one run. Every one of them
is a CLASS bug: any portal with a menu, select or radio choice (GST return type, MCA form, TRACES quarter, ITR year)
hits the same chain. Each fix sits at the one place every path goes through. There are no word lists, and the AI
still never sees or types a real value (R2/R3). The gates are unchanged.

Decision row: `docs/log/DECISIONS_LOG.md` D-choices. Bench: `apps/web/src/bench/scenarios/choices.bench.ts` (9 rows).
Proof that the rows failed first: `docs/review/choices-proofs/before.txt` (all 9 rows failed on origin/main code).

## Root causes and fixes

| # | Root cause | Fix | Where |
|---|---|---|---|
| R1 | Two askers and no "one open question" rule. The brain asked for the repository name in the order's transaction, using facts read before the run existed, so its card had no run and its answer went to `chat_values`, which the run never read. The explorer then asked the same thing again. | (a) Every need card goes through `appendCard`, which first calls `openQuestion`. A value that is asked and not yet answered is never asked again: the old card moves to the bottom and is bound to the run that asks now. (b) The order-time ask binds to the run made in the same order. (c) An answer to a card with no run goes to the chat's live run, but only when that run asks for the value. (d) A different value name counts as the same question only against the brain's own ask (same words). (e) A choice asked for a value that an open text card asks turns that card into the choice card. | `lib/orchestrator-chat.ts:84`, `lib/open-question.ts:49`, `app/(app)/chat/actions.ts:297` (openRun), `:258` (liveRunOfChat), `lib/engine/training.ts:1903` (askFor adopts the open name) |
| R2 | The explorer could not ask a choice. ASK only had `{name, label}`, and the card was always free text. | ASK takes optional `choices` (page labels; code keeps only the page's own choice-item labels and options, `pageChoices`). `askFor` posts a `choice` card. A typed reply is mapped to an option by code (exact label, any case). The footer depends on the type: a choice card says "FINORCH clicks it on the page for you"; secret and personal cards keep "Only you see it. The AI never does." The explorer prompt says this in rule 4, at no extra length (the cost rows stay green). | `engine/explore-schema.ts:25`, `prompts/schemas/explore-act.schema.json`, `prompts/system/explorer.md` rule 4, `training.ts:1879`, `:1922`, `actions.ts:810` (`optionOf`), `components/templates/missing-footer.ts`, `renderers/run.tsx` |
| R3 | The snapshot hid menu items, so the AI saw no `menuitemradio` and could not act on them. There was also no act that applies a saved answer to a menu or radio group. | (a) The snapshot gives ids to `menuitemradio` (as radio) and `menuitemcheckbox` (as checkbox). They are named by their own text and marked filled when checked. A `role=menu` popup, and an unlabelled listbox, count as a layer. (b) A new explorer op `CHOOSE {target_id, value: session.x}`. It goes to the extension, and into the saved recipe, as a `SELECT` by value name, so no new wire op and no migration are needed. The extension's `choose.ts` opens a menu, or finds the radio group, and clicks the item whose label equals the value. A native select and an ARIA listbox keep their own paths. (c) A short list of **static** select options is shown in the AI table, so the AI can offer them as choices. Dynamic options (client or contact names) stay a count (R3). The server schema accepts the new field and checks it against `options`. | `packages/snapshot/src/core.ts:219`, `:226`, `:276`, `:452`; `apps/extension/src/page/choose.ts:100`; `execute.ts:673`; `training.ts:589`; `engine/frames.ts:33`; bench executor `harness/exec.ts` (the same `choose.ts`) |
| R4 | Words typed mid-run while the run waited for the owner got the which-task question. The steer was then refused (the hint held the saved value "private") and nothing was posted. | (a) While the run waits for the owner (stuck, a question, their turn), words that name no other site and no task of their own go to this run, with no which-task question. A clear other task is still a new order. (b) A hint that holds a saved value gets the value's NAME instead (`click on session.visibility`) and the run resumes; a backstop re-check means a value never reaches the AI. (c) A refused steer posts one plain line saying why and what to do. A button that carries words posts its failure line too. | `lib/route-skill-check.ts` `sameTaskAtWait`, `actions.ts:364`, `controller/handle.ts:497` and `:512`, `engine/hints.ts` `hintWithNames`, `training.ts:2747`, `:2835`, `actions.ts:586`, `packages/shared/src/terms.ts` `CHOICE_TERMS` |
| R5 | The repeat guard stopped the run although the click had opened the menu. Its words blamed repetition. | An act after which two or more new choice items appeared counts as progress (`grew`), and its options are remembered (`opened`). The next note to the explorer says the control already opened its options, and to pick one. When the guard does stop, the card says "I opened the menu but could not pick an option." It has one button per option (a steer that tells the run to choose it) and the do-it-yourself line. | `training.ts:1724`, `:1055`, `:1081` |

Hard rules that did not change: payment, OTP, captcha, DSC/EVC, government Submit and sign-in pages stay the owner's.
CHOOSE never clicks an item whose label names a gate. A plain `menuitem` is an action (Preview / Submit / File), not a
choice, so CHOOSE never picks one (`choose.ts:55`).

## Not done as written (on purpose)

- **Mask:** "a choice value equal to one of the page's options is not masked away from the option list". This was
  not done: `withoutSessionText` still drops an option equal to a saved value. The reason is that its place in an
  ordered list shows the value (R2), and two privacy tests hold this rule. CHOOSE matches the value on the LIVE page by
  code, so the mask never hides an option from the executor; the rows prove it.
- **Lone `role=option`** (an option outside a listbox) gets no id. Such lists are typeahead suggestions that can echo
  typed text (V4), and giving them ids broke the YouTube suggestion bench row. Real option lists are listboxes, whose
  options are read separately and kept only when static.
- **"A plan 'your turn: pick X' step becomes the same choice card":** there is no code path that turns a plan step into
  a card. The plan checklist is words only. This case is covered by the explorer prompt rule ("never ask a choice as
  free text": ASK with `choices`).
- `lib/chat-answer.ts answerWaiting` maps a typed choice too, but nothing calls it any more (the controller uses
  `answerValue`). It is kept the same as `answerValue`.
- `values:same-task-answer-remembered` (CORE3 A3b) checked the which-task question on a STUCK run. The owner's new rule
  (R4) removes that question at owner waits. The row now pauses the run first: a live run that does not wait for the
  owner's words, where the question still applies. It checks the same three things: the question is asked once, the
  answer is remembered, and another task is a new chat.

## Proofs

Bench rows (each failed on origin/main code; see `choices-proofs/before.txt`): `ask:one-card-per-value`,
`ask:order-time-ask-binds-to-run`, `choice:menu-visibility`, `choice:native-select-and-radio`,
`choice:typed-answer-maps-to-option`, `steer:at-stuck-no-which-task`, `steer:hint-with-saved-value-resumes`,
`steer:refused-says-why`, `guard:menu-open-is-progress`.
Unit tests: `packages/snapshot/src/choices.test.ts`, `apps/extension/src/page/choose.test.ts` (menu, radio, select,
a gate item, an action menu, an unrelated open menu), `apps/web/src/lib/choices.test.ts`,
`components/templates/missing-footer.test.ts`.

Mutation proofs: an independent reviewer subagent (Opus) reverted one fix at a time and ran its row alone.

| Mutation | Row | Result |
|---|---|---|
| `appendCard` without `withoutOpenQuestions` | ask:one-card-per-value | failed |
| `openRun` without the new run's id | ask:order-time-ask-binds-to-run | failed (row reworked after the review so the explorer never asks; re-proved by me) |
| `askFor` always text | choice:menu-visibility | failed |
| CHOOSE executor fallback is `no_match` | choice:menu-visibility, choice:native-select-and-radio | failed |
| menuitemradio / menuitemcheckbox roles removed | choice:menu-visibility (+ 2 snapshot units) | failed |
| `optionOf` removed from `answerValue` | choice:typed-answer-maps-to-option | failed |
| `sameTaskAtWait` returns its input | steer:at-stuck-no-which-task | failed |
| steerRun refuses instead of `hintWithNames` | steer:hint-with-saved-value-resumes | failed |
| plain `fail()` with no line | steer:refused-says-why | failed |
| `!r.grew` removed from the guard | guard:menu-open-is-progress | failed |

The review's findings, all fixed in commit 196c1e7:

- CHOOSE could click a gate item or an action `menuitem`.
- Select option labels reached the AI unfiltered (R3).
- The one-question match was too loose ("Date" vs "Date"), and the brain's answer could be adopted into another value.
- A choice card lost its buttons to an open text card.
- Run-less answers were sent to any live run.
- `grew` counted any new element.
- The words for the value-refusal backstop were wrong.
- An opener could use an unrelated open menu.

## Gate

`pnpm typecheck` passed. ESLint on the changed files passed. `node apps/extension/build.mjs` passed. All unit tests passed
(2,295). Every bench file was run alone, then the whole bench twice; the results are in the PR body.
