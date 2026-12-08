STATUS: BLOCKED push denied in the cloud session (code ready at 0205247, gate green, review clean; lane/listloop is committed locally only)

# Lane listloop: #6 LOOP OVER A LIST

Branch `lane/listloop` from `lane/integ` 052c91d. Order: "do X for every client in clients.xlsx".

**Blocked on one thing only:** every `git push` from this cloud session was denied by the environment's permission check (not by git). The code is ready at 0205247 (gate green, review clean); the commits are local on `lane/listloop`. When the push is allowed, this first line becomes `STATUS: READY <head sha>`.

## What was built
- **(a) Sheet + map.**
  - The owner attaches an .xlsx or .csv. The chat upload now takes .xlsx; the type is checked from the bytes, and the file is never read for values on upload.
  - Code parses the sheet (`lib/list/sheet.ts`). There is no new dependency: a small ZIP reader on node:zlib with a zip-bomb guard, a linear XML walk, and an RFC 4180 CSV reader.
  - `safeHeaders` turns any header that looks like a value into "Column N". Examples: personal data, a stored value, 6 or more digits, a PAN- or GSTIN-like token, or a header equal to any cell (a sheet with no header row).
  - Then ONE model call, `map_columns`, sees only the header words and the skill's value names and labels.
  - Code checks the returned map (`checkMap`, and `mapOk` again before every row).
- **(b) One replay run per row.**
  - Each row runs as its own replay of the skill (D-list-1), using the same start as [run it] (`startSubagentRun`).
  - The row's mapped cells become that run's own values: `scopeRunValues`, source `you`, typed by code.
  - Before a row runs, every mapped cell must be present and valid (`cellProblem`). Otherwise that row fails with a note naming the column only, and no run starts.
- **(c) Row status and controls.**
  - Each row is `queued`, `running`, `done`, `failed` or `needs_you`. A row follows its run (`lib/list/hook.ts`, which re-reads the run's status).
  - The list card has Pause / Resume / Stop / Cancel. A failed row never stops the others unless the owner chose [Start, stop if a row fails].
  - The result is the row table on the card plus a CSV download (`GET /api/lists/:id/result`): the owner's sheet + Row, Status, Note, with a formula-injection guard.
- **(d) Rules on every row.**
  - Every row is its own run, so free mode and every gate hold per row. A Pay or government submit opens that run's own gate, and the owner's answer covers that row only.
  - The cap is `repeatMax(free)` (20, or 1000 in free mode). A longer sheet is refused, never clamped, and the cap is checked again at Start and before each row.
  - The card shows "N of M rows finished".
- **(e) Chat.** `route_skill` has a structured field `each_row`: an enum of the user's stored sheets `s1..sN`, plus `upload` and `none`. The model chooses it; there is no word list. With a picked skill it posts the list card, and nothing runs before [Start]. The controller's `new_order` / next-order path goes through the same router.

## Files
- **New:**
  - `apps/web/src/lib/list/{sheet,map,driver,hook,card,sheet-mimes}.ts`, with tests `{sheet,map,driver,card}.test.ts`
  - `apps/web/src/components/templates/renderers/list.tsx`
  - `apps/web/src/app/api/lists/[id]/result/route.ts`
  - `prompts/system/list-map.md`
  - `packages/db/migrations/0031_list_runs.sql` (`list_runs`, `list_rows`; RLS on user_id), with `packages/db/src/list-runs.test.ts`
  - `apps/web/src/bench/scenarios/listloop.bench.ts` and `apps/web/src/bench/harness/xlsx.ts`
- **Changed:**
  - `packages/db/src/schema.ts` and `migrations/meta/_journal.json`
  - `packages/shared/src/terms.ts` (`LIST_TERMS`)
  - `packages/ai-proxy/src/{prompts,call}.ts` (the prompt name `list-map`)
  - `prompts/system/route-skill.md` (rule 10 and `<sheets>`, v1.4.0)
  - `apps/web/src/lib/session-upload.ts` and `app/api/sessions/[id]/files/route.ts` (xlsx)
  - `docs/log/DECISIONS_LOG.md` (D-list-1..3) and `docs/log/SHORTCUTS.md` (322-324)

## Call sites touched in shared engine/chat files
- **`app/(app)/chat/actions.ts`:**
  - `startSubagentRun(…, row?)`: given `row`, the run takes the row's values with `noChat`, and `fillFromOrder` is skipped.
  - `offerListCard` (new) is called in `firstOrderRouted` and in the next-order path when `pick.eachRow` is set, before the extend check.
  - New `runAction` cases: `list_start`, `list_next`, `list_control`.
- **`lib/route-skill.ts`:** the `each_row` tool field, `sheetKeys`, `eachRowOf`.
- **`lib/start-values.ts`:** `scopeRunValues({noChat})` skips `takeChatValues`.
- **`lib/engine/loop.ts`:** a side-effect `import "../list/hook"`, the same pattern as task-end.
- **`lib/cards/enrich.ts` and `lib/orchestrator-chat.ts`:** a text card with `data.list` gets live facts.
- **`lib/route-pick.ts`:** `list` added to `CODE_ONLY`, so the AI cannot make a list card.
- **`components/templates/{actions,schemas}.ts` and `renderers/data.tsx`:** the new actions, `data.list` + facts, and the card.

## Tests and gate (at 0205247)
- `pnpm typecheck`: ok. eslint on every changed file: clean. `node apps/extension/build.mjs`: ok.
- Every bench file run alone: 32 files, 340 scenarios, 0 failing. `listloop.bench.ts` was run again after the last commit: 9/9.
- Unit tests, one file at a time: all pass, except 3 failures that are also red on the base commit 052c91d:
  - `packages/shared/src/terms.test.ts`: the banned word "version" in `SAVE_SUBAGENT_TERMS.updated`.
  - `apps/web/src/app/(app)/unreachable.test.ts`: `lib/browser/host-client.ts`.
  - `apps/browser-host/src/smoke.test.ts`.
- New unit tests: sheet 12, map 7, driver 4, card 2, db list-runs 3, session-upload +1.

## Bench rows (listloop.bench.ts) and fail-without-fix proofs
Each row goes red when the fix it guards is broken (checked, then restored with `git checkout`).

| Row | What was broken | Red result |
|---|---|---|
| list-maps-headers-without-cell-values | `offerList` sends the raw headers | the model saw `c1 = "Zorbak Quill"` |
| runs-each-row-with-its-values | the row's run gets `values: {}` | `'running' !== 'done'` |
| failed-row-continues-others | any failed row stops the list | "rows 1 and 3 are done, row 2 failed" fails |
| pause-resume-mid-list | pause does not set the list status | status assertion |
| pay-on-a-row-still-asks | a row reuses row 1's run (no gate of its own) | red |
| other-users-sheet-refused | the owner and key-prefix checks are removed | red from the jobs-pool part (RLS alone still refuses) |
| result-csv-matches-rows | the Status column is dropped | the headers assertion fails |
| empty-cell-row-fails-without-a-run (review H1) | `cellProblem` is skipped | red |
| unstarted-row-requeues-and-pauses (review M5) | the requeue branch is off | red |

Unit proofs for the XML walk:
- Review M2: unclosed `<row>` tags took 68.8 s before the fix, and pass in under 2 s now.
- Review 2 MED-1: unclosed `<sheet>` / `<Relationship>` tags took 13.3 s before the fix, and pass in under 1.5 s now.

The bench fails row 2 through the engine's own seam: `transition` + `runStatusChanged`. The missing contact only reaches `needs_repair`.

## Opus review loop
- **Pass 1:** 1 HIGH, 5 MED, 8 LOW. All HIGH and MED are fixed in 58dc5c7, and L2, L3, L4 and L7 too.
  - H1: an empty or invalid cell used the profile value.
  - M1: the cap could be bypassed after the offer.
  - M2: quadratic XLSX regexes.
  - M3: a list that never reached done.
  - M4: a lost status event kept the list busy for ever.
  - M5: with no extension, the list burned through every row.
- **Pass 2:** 0 HIGH, 1 MED. The MED (quadratic regex on workbook/rels) is fixed in 0205247, and LOW-2 (re-ask for the next row) too. No HIGH or MED remains.

## Decisions (decided by cloud agent, 8 Dec 2026)
- **D-list-1:** one replay run per row.
- **D-list-2:** the sheet is read by code only, the model sees headers + names, the parser is built in, and xlsx uploads are allowed.
- **D-list-3:** the router field `each_row`; [Start] is always pressed; the card asks for the next row; a stopped run stops the list.
- Also kept on purpose: the review's LOW-1 (a run the owner stops, for example a declined Pay, stops the whole list). The list can be resumed, and nothing runs more rows after an owner's stop without the owner.

## Open items
1. **Push lane/listloop.** It was denied in this session.
2. **Shortcuts:**
   - 322: XLSX dates stay serial numbers.
   - 323: the next row needs the chat page open (a server push to the extension would remove this).
   - 324: there is no map editor on the card.
3. **LOWs not fixed:**
   - L1: a header-less sheet whose first row is a unique name can reach the map model.
   - L5: sheet file names go with each routed order, and a model `upload` answer blocks a normal order with one line.
   - L6: `listFacts` re-verifies the skill on each refresh.
   - L8: a replaced sheet blocks the result CSV.
   - Review 2 LOW-3: Stop on a never-started run's own card pauses the list instead of stopping it.
   - Review 2 LOW-4: the card does not list the values that are not in the sheet.
   - Review 2 LOW-6: there is no bench row for a government-portal submit; it is covered by the existing `free-mode-gov-submit-still-asks`, per run.
4. **Pre-existing red tests on base 052c91d:** see "Tests and gate" above.
5. **UI screenshot (AGENTS.md) not taken:** the dev server and Postgres are not running in this container. The card uses the existing tpl-table / btns styles.
