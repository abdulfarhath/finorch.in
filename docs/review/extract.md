STATUS: READY fd9efa7

# Feature #7: data extraction to a fixed format (lane/extract)

Built 8 Dec 2026 by the cloud agent on `lane/extract`, branched from `lane/integ` at `052c91d`.

The owner's example is "pull the invoice table from this portal page into Excel". The AI sees only the page's labels, headers and structure, and returns an extraction map. Code then reads every page, checks the types, and writes CSV or XLSX. The owner downloads the file from the chat card or the run page. A saved skill replays the extraction with no AI call. If the page changed, the map is repaired from labels only.

**Not pushed.** This repo's `.claude/settings.json` denies `Bash(git push:*)` (W3, "never push"). Every push attempt in this run was refused by that rule. All the work is committed locally on `lane/extract`. The owner must either push the branch or allow the push.

## What was built

| Part | What | Main files |
|---|---|---|
| Contract | `PageStructure`: value-blind sources, with headers and per-column shape counts only. `ExtractionMap`: source, columns → fields and types, pagination by label, format. `ReadResult`, `ExtractPort`, limits, timeouts, `PortLost`. | `packages/shared/src/extract.ts` |
| (a) Map from labels | The AI gets only the source kinds, captions, headers, row counts, shape counts and button/link labels. Cell values never reach it. It answers with the tool `extraction_map`. Code checks every header and the next label against the page (`checkMap`). One retry with the problem named, so at most 2 tries. | `prompts/system/extraction-map.md`, `prompts/schemas/extraction-map.schema.json`, `apps/web/src/lib/extract/map-ai.ts` |
| Page reader | `scanStructure` builds the value-blind structure. `readSource` reads the cells with the map. `findNext` finds an enabled, non-gate next control by role + label, nearest to the source. Grouped headers (rowspan/colspan) are handled; tfoot is skipped. A header that looks like a value (`looksLikeValue`, number, date or id shape) becomes `#n`. Controls inside data rows are never listed. Each read is capped at 4 MB of JSON. | `packages/snapshot/src/tables.ts` |
| (b) Code reads values | The content-script handlers `extract_scan` / `extract_read` / `extract_next` reply before they click. The service-worker relay uses one deadline per op, and retries a read only on a fast failure after Next. On the server, `extract` / `extract_reply` frames are routed by `req_id` in the gateway's `receive`. The server browser (`apps/browser-host`) runs the same built `background.js` and content script, so the same port serves both. | `apps/extension/src/page/extract.ts`, `page/extract-run.ts`, `extract-relay.ts`, `background.ts`, `apps/web/src/lib/ws/extract-port.ts`, `gateway.ts` |
| Driver | Reads all pages. After Next it waits until the page key changes, stops on a repeated page, and enforces `max_pages` and the row limit. Outcomes are `stopped` (Pause/Stop) and `lost` (no answer), neither a verdict on the page. In prepare mode it reads `firstPageOnly`. | `apps/web/src/lib/extract/driver.ts` |
| (c) Validation | Each column type is parsed: number, money (Indian and western grouping, currency symbols by character class, parentheses = negative), percent, date (day/month order decided per column, ambiguous columns flagged, month names from `Intl`, not a list), and id. It reports empty rows (dropped), duplicate rows (kept and flagged), bad cells (raw text kept), partial reads, late starts and missing columns. Problems never contain a value; the owner sees plain lines such as "Row 4, amount: not a number". | `apps/web/src/lib/extract/validate.ts` |
| Writers | CSV: RFC 4180, BOM, CRLF, formula-injection guard. XLSX: our own minimal writer (ZIP + CRC32, inline strings, numbers as numbers, dates as serials, frozen bold header). No new dependency (D-ext6). | `apps/web/src/lib/extract/write.ts` |
| (d) File store and download | The `ExtractFileStore` interface has a memory implementation and a DB implementation, with a `setExtractFileStore()` seam for lane/downloads. Migration **0032** adds `extract_files`, with RLS owner_only on `user_id` and a `delete_after` retention of 90 days. Bytes are sealed with the vault envelope, using the row id as AAD. `GET /api/extract/[id]` checks the session user, gives the same 404 for a missing or foreign file, sends `no-store` and `nosniff`, and writes an audit row. The text card carries an `extract: {fileId}` attachment with one Download button; the AI cannot emit it (`CODE_ONLY`). The run page lists the files. | `file-store.ts`, `download.ts`, `app/api/extract/[id]/route.ts`, `packages/db/migrations/0032_extract_files.sql`, `components/templates/schemas.ts`, `renderers/data.tsx`, `run-view.ts`, `run-card.ts`, `RunLive.tsx` |
| (e) Saved skill | A learning run gets the explorer op `EXTRACT`, and the step is saved as a recipe step `{kind:"extract", extract:{map}}`. The recipe schema allows exactly one of gate, action or extract, and R8 signing covers the map. **Replay with no AI:** `fitMap` re-points moved columns by code. Only a renamed header, a different caption, an ambiguous source or a missing next label asks the AI (`repairMap`, labels only, same fields and types required). A code fit is auto-signed. An AI repair becomes a draft the owner saves (D-ext5, D-ext7). A lost socket is retried with a durable cap of 3 and never marks the step needs_repair. A retry that starts on a later page is flagged "starts later" (W6). | `lib/extract/step.ts`, `engine/training.ts`, `engine/loop.ts`, `engine/repair-notes.ts`, `learn-v4.ts`, `step-saver.ts`, `packages/shared/src/schemas.ts` |
| When EXTRACT is offered | The route model reads the order's action from a closed list that now includes `extract`. This is an AI reading, not a word list. The EXTRACT goal line is added only for runs read as `extract` or `download`; a `download` run is told to prefer the site's own file. The explorer system prompt only gains the enum word, which keeps the locked core3-b2 cost rows (D-ext8). | `lib/extract/goal.ts`, `route-skill-check.ts`, `route-skill.ts`, `prompts/system/{route-skill,brain,explorer}.md` |
| Simulator | `books.test/invoices`: 25 synthetic invoices, 10 per page, a "Next page" button. Layouts: v2 (a column renamed and moved), v3 (a "Credit notes" table with the same headers), v4 (columns moved only). Options `bad` (bad cells) and `twoTables`. | `apps/simulator/src/invoices.ts` |

## Bench rows (`apps/web/src/bench/scenarios/extract.bench.ts`, 19 rows, all pass)

The bench's fake extension answers `extract` frames through the **real** `relayExtract` and the real content-script logic (`page/extract-run.ts`) on jsdom. `isHidden` and `whenQuiet` are faked, because jsdom has no layout. Every row runs with the I9 invariant `secrets` set to every cell value of the fixture.

| Row | Fail-without-fix proof (break, then the failing message) |
|---|---|
| extract-map-from-labels-only | `scanStructure` returns `headers: []`: "the learning run ends done: 'waiting_human' !== 'done'" |
| values-never-in-prompt | `mapPrompt` includes `Row 1: INV-0007`: "a cell value reached a model request: INV-0007" |
| paginated-table-all-rows | `runExtract` ignores pagination: "25 rows over 3 pages: 10 !== 25" |
| type-validation-flags-bad-cells | `validateRows` skips number parsing: "two problems…: 1 !== 2" |
| replay-extract-no-ai | replay always asks the AI: "the replay made no map, explorer or resolver request: ['extraction_map']" |
| changed-page-repairs-map | signing an AI repair: "an AI repair is not signed by itself 2 !== 1" (earlier: `repairMap` returning the old map → "needs_repair") |
| moved-columns-code-fit-signed | forcing `by:"ai"`: "no ai_usage row for the run" |
| changed-page-other-table-not-read | no caption filter: "code did not fit it: one labels-only repair request" |
| prepare-mode-extract-first-page | `firstPageOnly:false`: "Next page was never pressed" |
| lost-socket-extract-retries | lost branch off: "ended done (status needs_repair)" |
| lost-socket-mid-pagination-flags-partial | late-start check off: the row fails |
| lost-socket-three-times-hands-over | `extractTry` not restored in `load()`: the row fails |
| extract-same-page-twice-refused | guard off: "one file, not two 2 !== 1" |
| extract-two-tables-same-page-allowed | (positive row for the per-source guard; it proves the guard does not over-block) |
| prepare-mode-misfit-asks-no-repair | (positive row: no AI repair in prepare mode) |
| extract-rule-only-on-extract-orders | `withExtract` off: "the extract run's goal carries the EXTRACT rule" |
| learn-lost-mid-pagination-new-reason-flags-partial | retry key back to step + reason: "the owner is told the file starts later" |
| no-format-named-csv-order-writes-csv | map prompt default format `xlsx`: "no format named: the map model decides from the goal" |
| download-order-that-copied-a-table-is-an-extract-task | `setOrderAction` removed: the row fails (orderAction stays `download`) |

Unit fail-without-fix proofs: `step.test.ts` partial stop (`stop` not passed to `validateRows`), other-source first key (round 5), caption-free source id (round 6). `extract-relay.test.ts` single deadline. `route-skill-check.test.ts` download skill without an extract step is never picked.

The task's six named rows are the first six above.

## Gate (final head fd9efa7)

- `pnpm typecheck`: green (all 14 packages).
- `npx eslint` on every changed `.ts`/`.tsx`/`.mjs` file: clean.
- `node apps/extension/build.mjs`: builds (protocol 2).
- **Every bench file run alone** (32 files): see the result table below.
- Changed unit files, each run alone: all pass. The full unit glob (`packages/*/src/**/*.test.ts apps/*/src/**/*.test.ts`) has the same 7 failures as the base `052c91d`, which are pre-existing and not from this lane:
  - `smoke.test` (browser-host)
  - `unreachable.test` "no source file links to a removed page" (`lib/browser/host-client.ts`)
  - `direct-box.test` and `save-subagent.test` (the root runner has no `@/` alias)
  - the extend-end advisory-lock test
  - `gateway-extend` catch-up
  - `terms.test` "no banned word" (`SAVE_SUBAGENT_TERMS.updated` "version")

  This lane adds no failure to that run.
- UI: the card is rendered light and dark and the images were read: `docs/review/extract-card-light.png`, `docs/review/extract-card-dark.png`. It shows one primary Download button, problem lines with no values, and a state given in words.

| Bench file (run alone, head fd9efa7) | pass | fail |
|---|---|---|
| contract.bench.ts | 2 | 0 |
| controller.bench.ts | 24 | 0 |
| core3-a2.bench.ts | 14 | 0 |
| core3-b2.bench.ts | 22 | 0 |
| core3-b5.bench.ts | 18 | 0 |
| core3-lows2.bench.ts | 18 | 0 |
| core3-vals.bench.ts | 17 | 0 |
| ext-build.bench.ts | 6 | 0 |
| ext-y.bench.ts | 31 | 0 |
| extend.bench.ts | 26 | 0 |
| extract.bench.ts | 19 | 0 |
| fixg.bench.ts | 19 | 0 |
| free-mode.bench.ts | 12 | 0 |
| gates-content.bench.ts | 11 | 0 |
| learn.bench.ts | 9 | 0 |
| lite.bench.ts | 1 | 0 |
| postcond.bench.ts | 8 | 0 |
| ready.bench.ts | 4 | 0 |
| recipes-v4b.bench.ts | 4 | 0 |
| recipes.bench.ts | 12 | 0 |
| runs-hold.bench.ts | 1 | 0 |
| runs-route.bench.ts | 5 | 0 |
| runs-setup.bench.ts | 4 | 0 |
| runs-tab.bench.ts | 1 | 0 |
| runs.bench.ts | 8 | 0 |
| values-order.bench.ts | 6 | 0 |
| values-sc.bench.ts | 4 | 0 |
| values-scope.bench.ts | 4 | 0 |
| values.bench.ts | 27 | 0 |
| whatsapp.bench.ts | 5 | 0 |
| words-matrix.bench.ts | 4 | 0 |
| words.bench.ts | 9 | 0 |
| **all 32 files** | **355** | **0** |

## Review loop (Opus skeptical reviewer, 7 rounds)

| Round | Found | Fixed in |
|---|---|---|
| 1 (reader, output, map) | 5 HIGH: grouped headers misaligned; link text in cells reaching the prompt (R3); value-like headers and captions (R3); the control cap hid Next; partial reads not shown. 6 MED. | `lane/extract-fix1` |
| 2 (engine) | 4 MED: a lost socket marked needs_repair; prepare mode; fitMap could read another table; AI repairs auto-signed. 5 LOW. | `lane/extract-fix2` |
| 3 | 1 HIGH: a retry silently dropped the first pages (W6). 2 MED: lost cap reset on reopen; the same-page guard blocked a second table. | `lane/extract-fix3` |
| Gate | Two bench regressions: core3-b2 cost rows (explorer prompt growth), and controller (bench host named `invoices.test`). | f8b04c4 (D-ext8) |
| 4 | 1 HIGH: the learning retry key used the AI's reason text. 2 MED: a `download` reading lost the rule; same-task mismatch. | `lane/extract-fix4` |
| 5 | 2 MED: the download wording could replace a site's own PDF; the cross-pick rested on two AI readings. | `lane/extract-fix4` |
| 6 | 2 MED: a download run that copied a table kept `download`; the source id depended on the AI caption. | `lane/extract-fix4` |
| 7 | **No HIGH, no MED.** 2 LOW (open items below). | |

## Call sites touched in shared engine files

- `apps/web/src/lib/engine/training.ts`: `decide()` gains `case "EXTRACT"`; new `extractStep`. The explorer goal goes through `withExtract(withPlan(...), cur.ls.orderAction)`. Training state gains `extractTry` and `extractedOn`.
- `apps/web/src/lib/engine/loop.ts`: `steps()` sends extract steps to the new `replayExtract`. `draftVersion` remaps `extract_map` notes and signs only `by:"code"`. `load()` restores `extractTry`. On an extract replay, `st.orderAction` changes from `download` to `extract`.
- `apps/web/src/lib/engine/repair-notes.ts` (`addNote` key, `applyNotes`), `learn-v4.ts` (`kindOf`), `step-saver.ts` (`sameStep`), `explore-schema.ts` (optional `format`).
- `apps/web/src/lib/ws/gateway.ts`: `ACT_FRAMES` gains `extract`; `receive` resolves `extract_reply`; `dispatch` returns on it; close or replace calls `dropExtractWaits`; `setExtractSender(sendToRun)`.
- `apps/web/src/lib/route-skill-check.ts` (`ROUTE_ACTIONS` gains `extract`; `checkRoutePick` cross only for skills with an extract step; `sameTaskOf` crosses extract → download), `route-skill.ts` (`RouteSkillEntry.extract`), `route-pick.ts` (`CODE_ONLY` gains `extract`).
- `packages/shared`: `schemas.ts` (recipe step 3-way, `zStepKind` gains `extract`), `enums.ts` (`exploreOp` gains `EXTRACT`), `ext-protocol.ts` (two frames), `ext-build.ts` (PROTOCOL_VERSION 2), `terms.ts` (`EXTRACT_TERMS`).
- `packages/db/src/schema.ts`: `extractFiles`; `RepairNote` gains `extract_map` with `by`; loop state gains `extractTry`.
- `packages/ai-proxy`: `PromptName` and `MAX_TOKENS` gain `extraction-map`.
- Prompts: `explorer.md` 1.5.0 (only the enum word in the schema), `route-skill.md` 1.4.0, `brain.md` 2.1.0, plus the new `extraction-map.md` 1.1.0.

## Decisions (docs/log/DECISIONS_LOG.md; all "decided by cloud agent, 8 Dec 2026")

- **D-ext1:** an EXTRACT explorer op, not a word trigger.
- **D-ext2:** no new AI purpose (`explore` for the map, `repair` for a repair).
- **D-ext3:** PROTOCOL_VERSION 2. An old extension is shown as out of date.
- **D-ext4:** a text-card attachment instead of the removed `file_card`.
- **D-ext5:** only code-fit repairs are auto-signed; an AI repair is a draft.
- **D-ext6:** our own XLSX and CRC32 writer, no dependency; `extract_files` sealed with the vault; journal idx/when for 0032.
- **D-ext7:** review round-2 fixes (lost, prepare first page, caption fit, by).
- **D-ext8:** the EXTRACT rule rides on the goal of extract/download orders, plus the `extract` route action, the bench host rename, and the download/extract cross rules.

The task text names `docs/DECISIONS_LOG.md`. This repo's log is `docs/log/DECISIONS_LOG.md` (CLAUDE.md), so the rows are there.

Shortcuts (docs/log/SHORTCUTS.md):
- 322: the file is sealed whole as base64.
- 323: closed.
- 324: next click is `element.click()`, not a CDP click.
- 325: the learning run awaits the extraction inside the training chain.
- 326: closed.
- 327: partly closed. A retry is flagged, not re-opened at page 1.

## Open items

1. **Push blocked** (see top): `.claude/settings.json` denies `git push`. Push `lane/extract` by hand.
2. **Migration journal:** 0032 is journal entry idx 24 with `when` 1797800000000. When lanes 0024–0031 land, renumber `idx` to position and keep `when` increasing. Drizzle skips an entry whose `when` is below the last one applied.
3. **lane/downloads wiring:** `ExtractFileStore` sits behind `setExtractFileStore()`. Wire it to the evidence BlobStore / `files-list.ts` when lane/downloads is integrated.
4. **A retry after a lost socket is not re-opened at page 1.** It is flagged "starts later" instead (shortcut 351).
5. **Residual R3 risk:** a pivot table whose column headers are plain names (no digits) is still shown to the AI as headers. Header cells are treated as page labels, like control labels in `core.ts`. Static-text promotion (`pages.ts`) could over time put cell text into the explorer's snapshots; that is outside this lane.
6. **Round-7 LOW findings:**
   - (a) Two tables with the same kind and headers in one step: a lost read on one, then the other, gives a false "starts later" note. It is a note only; no data is lost.
   - (b) `skillOrderAction` can read `download` from a later replay that stopped before the extract step, so a later "pull" order may not be offered [Update].
7. **Real browser:** the bench fakes `isHidden` and `whenQuiet` (jsdom). Paginated `<a href>` navigation on a real site goes through the reply-before-click and relay retry paths, but no live-browser test was run (W3: no live calls).
8. **Pre-existing failures** on base `052c91d`: listed under Gate. Not touched.
9. A `realMapAsk` call to a real model was never made, because tests use no paid calls.
