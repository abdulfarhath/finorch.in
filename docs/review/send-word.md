# Send on your word (Part A of docs/plans/speed-and-send.md)

STATUS: built (after merging origin/main, the explorer prompt is 1.7.0; every bench file alone: 600 pass + the one failing `api` file, which cannot import `@finorch/sdk` on main either; web unit tests 1441 pass)
Built on `lane/send-word`; PR to main (see the PR). Reviewed twice by an Opus reviewer (round 1: 1 HIGH, 3 MED, 4 LOW, all HIGH/MED fixed; round 2: no HIGH/MED; its 2 LOW fixed).

## What changed
1. `GATE` + SUBMIT now attaches `findSendControl` (packages/snapshot/src/gates.ts), the one finder (training.ts `submitControl`). Free mode then presses at once on normal sites.
2. No control found: free mode asks the picker (`engine/send-pick.ts`, prompt `pick-control` v1.0.0) with the order's words; otherwise the owner's "send it" does (`sendWord` dep in the controller, `attachSendFromWords`), run in its own transaction before the chat lock (R11 row survives a refusal). The AI only names an id from the value-blind table; `sendControlOk` checks it (real enabled button/link, name or key code can click by, near a filled ordinary box, no other gate kind on the page, never a payment/OTP/login/signing control). The extension's `approveTargetIn` applies the same check.
3. SUBMIT gate with no control: a "press it in the tab" line (`SEND_TERMS.pressInTab`), never a Yes. The old literal is `SEND_TERMS.noButton`.
4. `prompts/system/explorer.md` 1.6.0: in a chat app CLICK Send. Net 9 characters shorter than before (the core3-b2 cost rows are hard ceilings).
5. Icon-only arrow: a nameless / icon-named button right after a filled ordinary box is a guarded SUBMIT, only on pages with no gate signal and never after a gate-control box.

Stays the owner's: payment (even saved card), gov-portal Submit (free-mode host rule), OTP, captcha, card/CVV/PIN, DSC/EVC, Aadhaar, login.

## Known limits (LOW, accepted)
- The pick is trusted for WHICH nearby plain control is the Send (no word list, by owner's choice); code only rules out gate kinds, far controls, rows.
- The structural arrow rule can mark an icon button after a filled ordinary box (a clear-X) as a guarded SUBMIT on a page with no gate signal.
- In free mode the picker may be called again each time the same no-control gate re-opens.
- An OTP box with no OTP word and not a password input, or an amount box with no pay word, gives no gate signal (existing gap).

## Proofs (each break applied alone, row run alone, must go red)
| Row | Break applied | Result | Failing assertion |
|---|---|---|---|
| send-word:gate-answer-attaches-the-send-control | a GATE SUBMIT gets no control attached | FAIL as expected | the gate holds the Send control |
| send-word:gate-answer-attaches-the-send-control | findSendControl finds nothing | FAIL as expected | the gate holds the Send control |
| send-word:icon-arrow-named-free-mode-presses-send | a GATE SUBMIT gets no control attached | FAIL as expected | free mode pressed the arrow with no Yes |
| send-word:icon-arrow-named-free-mode-presses-send | findSendControl finds nothing | FAIL as expected | free mode pressed the arrow with no Yes |
| send-word:icon-arrow-unnamed-free-mode-presses-send | an unnamed arrow after a filled box is not classified SUBMIT | FAIL as expected | free mode pressed the arrow with no Yes |
| send-word:icon-arrow-unnamed-free-mode-presses-send | a GATE SUBMIT gets no control attached | FAIL as expected | free mode pressed the arrow with no Yes |
| send-word:icon-arrow-free-mode-off-attaches-it-and-waits | an unnamed arrow after a filled box is not classified SUBMIT | FAIL as expected | the bare arrow is the control of the gate |
| send-word:icon-arrow-free-mode-off-attaches-it-and-waits | a GATE SUBMIT gets no control attached | FAIL as expected | the bare arrow is the control of the gate |
| send-word:no-control-shows-press-it-in-the-tab-never-a-yes | a SUBMIT gate with no control shows the plain card | FAIL as expected | the wait says: press it in the tab |
| send-word:send-it-after-a-gate-with-no-control-presses-it | the owner's words never reach the picker | FAIL as expected | the owner's words named the arrow and it was pressed |
| send-word:send-it-after-a-gate-with-no-control-presses-it | the picked control is not attached to the gate | FAIL as expected | the owner's words named the arrow and it was pressed |
| send-word:send-it-after-a-gate-with-no-control-presses-it | the extension refuses a control the owner's words named | FAIL as expected | the owner's words named the arrow and it was pressed |
| send-word:a-control-far-from-the-box-is-never-pressed-free | no distance check, the extension takes any control | FAIL as expected | Menu is five rows from the box: never pressed |
| send-word:a-control-far-from-the-box-is-never-pressed-asks | no distance check, the extension takes any control | FAIL as expected | Menu is five rows from the box: never pressed |
| send-word:free-mode-with-no-control-picks-from-the-order | free mode never asks the picker at the gate | FAIL as expected | free mode: the order's words named the arrow, pressed at once |
| send-word:payment-is-never-pressed-even-if-the-model-names-it | code, extension and the live element check let a payment control pass | FAIL as expected | bench: world not idle after 20000 ms (db 0, ext 1, timers 0) |
| send-word:gov-submit-still-asks | free mode ignores the government host | FAIL as expected | Submit was not pressed by code on a government portal |
| send-word: on an OTP / captcha / payment page an unnamed arrow | structural rule ignores the page's own gate | FAIL as expected | OTP: the arrow is not a SUBMIT |
| send-word: a control the scan marks PAYMENT is refused by its kind | scan kind not checked in sendControlOk | FAIL as expected | Expected values to be strictly equal: |
| send-word: findSendControl prefers a gate-opening Submit | the gate's own order is ignored (snapshot order) | FAIL as expected | the one that opens a gate wins |
| send-word: a nameless button right after a filled message box is the box's Send | no structural rule | FAIL as expected | Expected values to be strictly equal: |
| send-word: sendControlOk takes a near unnamed arrow | distance not checked | FAIL as expected | five rows away |
| send-word: sendControlOk takes a near unnamed arrow | another gate kind passes (scan) | FAIL as expected | Expected values to be strictly equal: |
| send-word: findSendControl prefers a gate-opening Submit | the gate-opening Submit is not preferred | FAIL as expected | Expected values to be strictly equal: |
| send-word: on a gate page every button is SUBMIT | a list row can be the Send (finder and check) | FAIL as expected | a row is never the Send |
| send-word: an arrow the owner's words named is clicked only next to a filled box | extension takes any SUBMIT-less control | FAIL as expected | Expected values to be strictly deep-equal: |

Bench rows: apps/web/src/bench/scenarios/send-word.bench.ts (14 rows). Unit rows: packages/snapshot/src/gates.test.ts, apps/extension/src/hands.test.ts. Rows send-word:a-far-control-is-refused, otp-gate-answer-stays-the-owners, an-arrow-on-an-otp-page-is-never-pressed, gov-submit-still-asks (partly) are guard rows: they pass before and after (the safety rules held already); their guards are proven at unit level.
