STATUS: READY c76cef66 (code; the tip adds only this line)

# fix-ext2 (extension: focused-click and TYPE read-back)

All edits under apps/extension/src/page. Tests (jsdom, real executor) fail without the fix (reverted execute.ts + user-events.ts once, 2 files at a time); the rest of the extension tests in those files pass after.

| # | Fix | Code | Test | Proof |
|---|---|---|---|---|
| 1 | focused-ok only when the click target is the box (act === el, box containing act, or el is act's label); never via row | execute.ts `clickedFocusedBox` ~340, used ~421 | execute-focus.test.ts "review 1: a click on a row that only holds the focused message box is no_effect" | failed on old code |
| 2 | readonly / aria-readonly / combobox / aria-haspopup / aria-expanded excluded | execute.ts `NOT_A_PLAIN_BOX` ~333 | "review 2: a readonly or combobox box ..." | failed on old |
| 3 | click point must land on the box (`landsOn(el, hit)`) | `clickedFocusedBox` | "review 3: an overlay over the focused box is not ok" | failed on old |
| 4 | snapshot before TYPE (local), pass if equal after normalising or value present and old text gone | user-events.ts `typedOk` ~130; execute.ts before-snapshots ~445 and in `type()` | execute-type "review 4: ... autocomplete ... suffix" (fails on old), "review 4: ... always appends the old text fails not_typed" (keep), user-events "old text left behind fails", "page-added text passes (+91, affixes, https, quote)" | autocomplete test failed on old |
| 5 | compare form: case-insensitive, strips space , - / ( ) . | `compareForm` ~111 | execute-type "review 5: PAN"; user-events "normalised compare" | PAN failed on old |
| 6 | `boxText` walk: text + img alt, zero-width stripped (U+200B-D, U+2060, U+FEFF); chips count by text | user-events.ts `boxText` ~114, used in typeEditable | execute-type "review 6: emoji img alt" (ProseMirror box); user-events "boxText reads img alt" | emoji failed on old |
| 7 | TYPE "" passes when the box is empty | `typedOk` | execute-type "review 7: TYPE of an empty value clears"; user-events "a clear passes ..." | failed on old |

Kept: never Enter/Space in a message box; password returns gate before read-back; value cleared in finishType/typeEditable finally. `before` text is a local variable only (never sent or logged).

Known limit: if the old text is very short (e.g. "91") and the page adds a prefix containing it ("+91"), the check can fail the first try; the select-all retry also fails, so the step reports not_typed (safe side).

## Round 3
- typedOk: old text that starts the value passes only if it is not in front or behind (hihi there, chinchinnu, 500500, 5500, 1,00,0001 fail). Tests "round 3: old text that starts the value..." (user-events.test.ts), failed on the old code.
- compareForm keeps ".", "-", "(" ")" and treats "/" as "-"; strips only spaces, zero-width and commas between digits. 10.00/1000, -500/500, (500)/500, 12/03/1203 fail. Test "round 3: digits, a decimal point...".
- Digit-like values: no digit/point/minus/bracket touching the match unless a space separates it (+91 9876... ok, 500.00 ok, 5000 and 15000 fail). Test "round 3: in an empty box...".
- clickedFocusedBox also checks act.closest("[role=combobox]"). The repo has no WhatsApp search fixture (only the message box); the test uses the usual shape (contenteditable role=textbox aria-label, no combobox/expanded/haspopup) and stays ok. Not verified against the live WhatsApp DOM: if it carries aria-expanded the click would return no_effect again.
- `before` is cleared in finally blocks (typeEditable, typeTrusted, synthetic path).
- Left as is (noted): label lookups and boxText perf. Known: shown "(022) 1234" for value "0221234" is not matched (brackets are kept), safe side not_typed.
