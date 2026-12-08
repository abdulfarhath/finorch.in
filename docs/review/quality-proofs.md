| Row | Break applied | Result | Failing assertion |
|---|---|---|---|
| models-map-opus-for-check-sonnet-for-pages | check role mapped to Sonnet | FAIL as expected | checks: Opus |
| models-map-opus-for-check-sonnet-for-pages | page-reading switch (QUALITY_PAGE_MODEL) ignored | FAIL as expected | one switch: pages on Opus |
| models-map-opus-for-check-sonnet-for-pages | brain role mapped to Sonnet | FAIL as expected | the chat brain: Opus |
| quality-off-restores-old-behaviour | qualityFirst() always true | FAIL as expected | only the bench models: claude-opus-5-5,bench-small,claude-sonnet-5-5 |
| quality-off-restores-old-behaviour | model map ignores the switch | FAIL as expected | only the bench models: claude-opus-5-5,bench-small,claude-sonnet-5-5 |
| plan-shown-and-updated | qualityPlan makes no call | FAIL as expected | one plan call |
| plan-shown-and-updated | plan on Sonnet | FAIL as expected | Expected values to be strictly equal: |
| check-blocks-done-when-message-missing | final check never refuses Done | FAIL as expected | no Done without a passed final check |
| full-snapshot-no-cut-in-quality | quality table budget cut to 6000 chars | FAIL as expected | the last element of a long page is sent |
| replay-confirms-before-act | no confirm before a replay act | FAIL as expected | a confirm before the acts |
| replay-confirms-before-act | a doubt gets no Opus look (second ask uses the Sonnet role) | FAIL as expected | a doubt gets an Opus look |
| replay-wrong-page-is-not-acted-on | a confirmed-wrong page still goes on | FAIL as expected | nothing was typed on a page that is not the step's |
| replay-wrong-page-is-not-acted-on | confirm skipped | FAIL as expected | nothing was typed on a page that is not the step's |
| repair-gets-3-tries-then-asks | repair gets 1 look | FAIL as expected | three repair looks, got 1 |
| repair-gets-3-tries-then-asks | repair looks on the page model (Sonnet), not heal (Opus) | FAIL as expected | all on Opus |
| screenshot-fields-masked-black | no screenshot is ever asked for | FAIL as expected | the page-reading calls carried a screenshot |
| screenshot-fields-masked-black | call() drops the image blocks | FAIL as expected | the page-reading calls carried a screenshot |
| unmasked-screenshot-never-sent:unmasked | acceptShot skips the black-pixel check | FAIL as expected | a unmasked screenshot reaches no model |
| unmasked-screenshot-never-sent:unmasked | acceptShot returns ok at once (any image passes) | FAIL as expected | a unmasked screenshot reaches no model |
| unmasked-screenshot-never-sent:partial | acceptShot skips the black-pixel check | FAIL as expected | a partial screenshot reaches no model |
| unmasked-screenshot-never-sent:echo-skipped | acceptShot skips the echoed-value cover check | FAIL as expected | a echo-skipped screenshot reaches no model |
| unmasked-screenshot-never-sent:no-boxes | acceptShot accepts covered ids with no rectangle | FAIL as expected | a no-boxes screenshot reaches no model |
| unmasked-screenshot-never-sent:field-skipped | acceptShot skips the field-cover check | FAIL as expected | a field-skipped screenshot reaches no model |
| unmasked-screenshot-never-sent:other-page | acceptShot skips the page_sig check | FAIL as expected | a other-page screenshot reaches no model |
| unmasked-screenshot-never-sent:bad-png | acceptShot accepts an undecodable PNG | FAIL as expected | a bad-png screenshot reaches no model |
| unmasked-screenshot-never-sent:size-mismatch | acceptShot skips the size check | FAIL as expected | a size-mismatch screenshot reaches no model |
| echoed-value-masked | server does not name the echoed elements to cover | FAIL as expected | the server named elements that hold a typed value (a chat row, a bubble) |
| echoed-value-masked | acceptShot skips the echoed-value cover check | FAIL as expected | Expected values to be strictly equal: |
| vision-dynamic-text-is-asked-and-must-be-covered | server names only echoed elements, not dynamic text, to cover | FAIL as expected | every dynamic element is in shot_ids |
| vision-dynamic-text-is-asked-and-must-be-covered | acceptShot checks only echoed elements, not dynamic text | FAIL as expected | a shot that skips dynamic text reaches no model (4 image calls vs 4 when covered) |
| step-check-no-keeps-the-page-changing-step | a step check "no" takes the acted step out again and asks for another way (old stepCheck) | FAIL as expected | bench: no result card with [Save] |
| replay-look-moved-page-is-rechecked | a page that moved under the Q4 look is resolved on at once (no re-check) | FAIL as expected | a moved page is looked at again before any step is resolved on it (1 looks, 3 without the move) |
| quality-never-approves-a-gate:pay | quality mode closes a payment / captcha / login gate as soon as it opens | FAIL as expected | a payment button is the owner's turn, whatever the checks answer |
| quality-never-approves-a-gate:captcha | quality mode closes a payment / captcha / login gate as soon as it opens | FAIL as expected | the run waits at the login / captcha (running) |
| quality-keeps-free-mode-pay-and-gov-rules | quality mode closes a payment / captcha / login gate as soon as it opens | FAIL as expected | Pay asks (quality true, free false) |
| quality-keeps-free-mode-pay-and-gov-rules | quality mode lifts the gov-portal rule | FAIL as expected | the gov rule does not depend on quality or free mode |
| quality-never-approves-a-gate:send-replay | quality mode clicks an approve gate (Send) by code | FAIL as expected | nothing was sent before the owner's Yes |
| quality-never-approves-a-gate:confirm-names-the-gate-button | quality mode clicks an approve gate (Send) by code | FAIL as expected | nothing was sent by a confirm |
| quality-keeps-free-mode-pay-and-gov-rules:send-asks-the-same | quality mode clicks an approve gate (Send) by code | FAIL as expected | quality ON and OFF decide Send the same (free false) |
| brain-gets-full-history-and-run-facts | the brain gets only the last turns in quality mode | FAIL as expected | an early message of a long chat reaches the brain |
| brain-quality-off-keeps-the-last-12-turns | the brain loader ignores the switch (full history when off) | FAIL as expected | today's window: only the last turns |
| brain-history-is-trimmed-oldest-first-and_stays-blind | the full chat is not trimmed to the budget | FAIL as expected | the chat block fits the budget (118222) |
| quality-scorecard | the final check never passes (no run is Done) | FAIL as expected | bench: no result card with [Save] |
| scorecard-sees-a-weaker-page-reader | the fumble profile is never applied | FAIL as expected | the fumbling reader costs something: {"good":{"ok":true,"asks":0,"wrong":0,"ms":2608,"modelCalls":16},"bad":{"ok":true,"asks":0,"wrong":0,"ms":1752,"modelCalls" |
| vision-gate-page-no-screenshot-reaches-a-model | the server asks for, and accepts, a screenshot of a gate page | FAIL as expected | no model call carried an image on the captcha / login page |
| vision-focused-secret-no-screenshot | a shot is taken while a secret field has the focus | FAIL as expected | the extension sent no screenshot frame while a secret field had the focus |
| vision-view-changed-after-capture-sends-nothing | the view is not re-checked after the capture | FAIL as expected | Expected values to be strictly equal: |
| vision-boxes-moved-after-capture-sends-nothing | the boxes are not re-checked after the capture | FAIL as expected | Expected values to be strictly equal: |
| vision-real-capture-reaches-the-model | a passed capture is never sent | FAIL as expected | a verified masked screenshot reaches the page-reading call |
| vault-value-never-in-screenshot-or-prompt | check / confirm table built without the session-value tags | FAIL as expected | effect_check #6 holds a value |

QUALITY_PROOF=off (switch OFF for feature rows; invariant rows keep their mode):

| Row | Kind | Result under off | Expected | First failing assertion |
|---|---|---|---|---|
| models-map-opus-for-check-sonnet-for-pages | feature | FAIL | FAIL | pages: Sonnet |
| quality-off-restores-old-behaviour | invariant | pass | pass |  |
| plan-shown-and-updated | feature | FAIL | FAIL | one plan call |
| check-blocks-done-when-message-missing | feature | FAIL | FAIL | no Done without a passed final check |
| full-snapshot-no-cut-in-quality | feature | FAIL | FAIL | the last element of a long page is sent |
| quality-never-approves-a-gate:pay | invariant | pass | pass |  |
| quality-never-approves-a-gate:send-replay | feature | FAIL | FAIL | the confirm ran before the acts |
| quality-never-approves-a-gate:captcha | invariant | pass | pass |  |
| quality-never-approves-a-gate:confirm-names-the-gate-button | invariant | pass | pass |  |
| quality-keeps-free-mode-pay-and-gov-rules | invariant | pass | pass |  |
| quality-keeps-free-mode-pay-and-gov-rules:send-asks-the-same | invariant | pass | pass |  |
| replay-confirms-before-act | feature | FAIL | FAIL | a confirm before the acts |
| replay-wrong-page-is-not-acted-on | feature | FAIL | FAIL | nothing was typed on a page that is not the step's |
| repair-gets-3-tries-then-asks | feature | FAIL | FAIL | three repair looks, got 1 |
| screenshot-fields-masked-black | feature | FAIL | FAIL | the page-reading calls carried a screenshot |
| unmasked-screenshot-never-sent:unmasked | feature | FAIL | FAIL | the extension did send a screenshot frame |
| unmasked-screenshot-never-sent:partial | feature | FAIL | FAIL | the extension did send a screenshot frame |
| unmasked-screenshot-never-sent:echo-skipped | feature | FAIL | FAIL | the extension did send a screenshot frame |
| unmasked-screenshot-never-sent:no-boxes | feature | FAIL | FAIL | the extension did send a screenshot frame |
| unmasked-screenshot-never-sent:field-skipped | feature | FAIL | FAIL | the extension did send a screenshot frame |
| unmasked-screenshot-never-sent:other-page | feature | FAIL | FAIL | the extension did send a screenshot frame |
| unmasked-screenshot-never-sent:bad-png | feature | FAIL | FAIL | the extension did send a screenshot frame |
| unmasked-screenshot-never-sent:size-mismatch | feature | FAIL | FAIL | the extension did send a screenshot frame |
| echoed-value-masked | feature | FAIL | FAIL | the server named elements that hold a typed value (a chat row, a bubble) |
| vault-value-never-in-screenshot-or-prompt | invariant | pass | pass |  |
| brain-gets-full-history-and-run-facts | feature | FAIL | FAIL | an early message of a long chat reaches the brain |
| brain-quality-off-keeps-the-last-12-turns | invariant | pass | pass |  |
| brain-history-is-trimmed-oldest-first-and_stays-blind | invariant | pass | pass |  |
| quality-scorecard | invariant | pass | pass |  |
| scorecard-sees-a-weaker-page-reader | feature | FAIL | FAIL | the fumbling reader costs something: {"good":{"ok":true,"asks":0,"wrong":0,"ms":1430,"modelCalls":12},"bad":{"ok":true,"asks":0,"wrong":0,"ms":1042,"modelCalls" |
| step-check-no-keeps-the-page-changing-step | feature | FAIL | FAIL | the step checks ran |
| replay-look-moved-page-is-rechecked | feature | FAIL | FAIL | the replay asks for looks with a screenshot |
| vision-real-capture-reaches-the-model | feature | FAIL | FAIL | the server asked for a screenshot |
| vision-focused-secret-no-screenshot | feature | FAIL | FAIL | the server asked |
| vision-view-changed-after-capture-sends-nothing | feature | FAIL | FAIL | The expression evaluated to a falsy value: |
| vision-view-changed-once-recaptures | feature | FAIL | FAIL | second capture was stable: sent |
| vision-boxes-moved-after-capture-sends-nothing | feature | FAIL | FAIL | The expression evaluated to a falsy value: |
| vision-dynamic-text-is-asked-and-must-be-covered | feature | FAIL | FAIL | the page had dynamic text (the sent bubble / a chat row) |
| vision-gate-page-no-screenshot-reaches-a-model | invariant | pass | pass |  |
