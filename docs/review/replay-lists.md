# replay-lists

STATUS: done (lane/replay-lists). Decision row: D-replay-lists. Shortcuts 390-394.
Bench: `apps/web/src/bench/scenarios/replay-lists.bench.ts` (8 rows). Units: `packages/snapshot/src/list-items.test.ts`,
`packages/resolver/src/list-target.test.ts`, `apps/web/src/lib/engine/replay-lists.test.ts`.

## The incident

Run 01a25e5b replayed the skill "Play song on YouTube" v1. The skill was learned from "play jo tum mere ho song on
youtube"; the new order was "play a song on youtube" and the owner gave the song "Husna". Step 1 (type the song into
search) worked. Step 2, "Open the first search result", failed: the run ended `needs_repair` and the step went to the
owner. Two identical progress cards were also posted, and step 1 looked ticked above the card that asked for the song.

This is a class bug. Any saved click on an item of a result list that depends on the value fails on replay with a new
value: a YouTube video, an Amazon product, a GST search row, an MCA company row, a TRACES challan row.

## Root causes and fixes

| # | Root cause | Fix | Where |
|---|---|---|---|
| A1 | The learner turned a value into `{param}` only on an exact text-hash match, which counts case. So "jo tum mere ho" did not match the title "JO TUM MERE HO …", the literal title was saved, the step kind was `click`, and there was no selector. | Templates also compare without case, Unicode form or punctuation. This uses the case-free hash stored at write time (`bind_hash` with the user's salt): still hashes only, never a value. A folded span must start and end on a letter or digit, so "HUSNA \|" never swallows the page's marks. The replay matches such names the same way, except a target whose whole name is the value (a chat row `{contact}`): that stays exact, so who a message goes to is never loosened. The heal's error text is masked like page text (an old skill's saved name can hold an earlier order's value). | `packages/resolver/src/v4.ts` `foldForms` (l.26), `WORD_EDGES` (l.33), `nameMatches` (l.58), `templateOf` (l.207), lone-param exact rule (l.121); `apps/web/src/lib/engine/learn-v4.ts` `foldTagOf` / `tagsOfRun` (l.35-52); `replay-v4.ts` `paramHashes` (`hashes.fold`); `explorer.ts` (l.330) |
| A2 | A v4 target could not say "item n of a result list". The strict match knew only role + name, and the result titles need not hold the value at all. | The value-blind snapshot marks links and buttons inside a repeated sibling list with `list` (markup only: the container and item tag / role / class / id; never text, never in the page signature or the AI table) and `item` (their place among items of the same shape). A list by markup (`ul`, `ol`, `tbody`, ARIA list roles) counts even with one hit left. A table row is the item, not its cells. A learned CLICK keeps `target.list = {key, n, k}` only for a result list of the order's own search: an earlier step typed a non-secret value into a search box, or the name holds a value. The place is never kept when the item's whole name is the value, when a later step sends or submits (a recipient is never picked by place), or when the list key holds a value of the run. A literal title is dropped (the place alone); a template name is tried first. The place decides when no element reads as the name, or when it is one of several that do; otherwise the step stays "ambiguous" (RC-6). Kind `open_item`, no title / header postcondition; the page check stays. Ads in another item markup are never counted (structure, no word list). | `packages/snapshot/src/core.ts` `itemsOf` (l.326), `LIST_HOLDERS` (l.318), output (l.439); `packages/shared/src/schemas.ts` `zListTarget` (l.102, l.117); `apps/web/src/lib/engine/frames.ts` (l.43); `v4.ts` `listMatch` (l.72), `listTargetOf` (l.83), `strictMatch` (l.126); `learn-v4.ts` `listPlaceAllowed`, `listTarget`, `toFormat4`; `training.ts` (l.1730) |
| A3 | A heal that fixed the step left the old literal (or saved another order's result title as the new name). | `healNote` writes a `target` note with the list place, under the same `listPlaceAllowed` rule. `applyNotes` applies it: place, kind `open_item`, no title / header check. The format 4 heal-only draft is signed as the next version; the old version stays. | `replay-v4.ts` `healNote`; `repair-notes.ts` (l.99); `loop.ts` (the healed page `healSnap`, l.1297) |
| B1 | The heal explorer answered WAIT ("wait for results load"). `healAct` turned it into BLOCKED and the resolver handed the step over at once. | WAIT stays WAIT. The resolver lets the page settle, looks again and asks again: up to 2 looks per step, no try spent, but never more than R7's 3 model calls per step. | `packages/resolver/src/index.ts` (l.351, l.492); `replay-v4.ts` `healAct` (l.184) |
| B2 | Replay never tried the step any other way before the hand-off. | When the heal declined the step (STUCK, or no usable step act) and nothing was sent to the page for it, the explorer works this one step (its page role, the full table, a "find another way" goal). It goes through the resolver's AI tier only, so the saved act is never sent twice, under the same gate, bind and step checks and the act guard, within R7's 3 tries per step (heal and fallback together). The hand-off words say both failed. A heal that tried acts and failed keeps RC-8 / Q5 (locked rows `recipes:self-heal-one-look-then-user`, `repair-gets-3-tries-then-asks`). | `loop.ts` `FALLBACK_ON` / `STEP_TRIES` (l.116), the fallback (l.1263-1275), the hand-off words; `replay-v4.ts` `fallbackGoal`, `FALLBACK_TURNS`, `HealContext.mode`; resolver `StepFail.sent` |
| C | The run_progress card was written when the run was created (chat, run API) and again by `loop.load()`, because creation never set `announced`. | `appendCard` owns run_progress: a second write for a run moves its one card to the newest place instead of adding one. This also covers the prepare copy sheet shown again. | `apps/web/src/lib/orchestrator-chat.ts` (l.85) |
| D | The live progress card renders the run as it is now, but it sat above a later card that it depends on (the ask for the song). | Simplest correct option: one live card per run, moved to the newest place when a later card of the same live run is posted (an ask, a your_turn). The run's result and error cards, and cards after the run's end, do not move it. | `orchestrator-chat.ts` (l.105) |

Simulator fidelity (`apps/simulator/src/fixtures/yt.ts`):
- `varied`: titles differ per query and in case or wording from it. Ads come as two sponsored rows in their own slot markup. Like a real site, the search box keeps the query on the results page.
- `table`: a registry-style results table (a GST / MCA search), with promo rows of another shape.
- Video ids come from a hash of the whole title (before, titles that start alike shared one id).

## Tests first: before / after

Each new bench row failed before its fix. The run used the same fixture and tests, with the source fixes stashed:

| Row | Before (fix stashed) | After |
|---|---|---|
| replay:new-value-different-titles-plays-first-result | `needs_repair` (the incident) | done, first real result, 0 model calls |
| replay:list-row-nth-on-table | `needs_repair` | done, first row, 0 model calls |
| learn:case-insensitive-template | saved name "HUSN SONG \| Full Song (Official Video)" | `{search_query} \| Full Song (Official Video)` + list place |
| heal:wait-looks-again | `needs_repair` (WAIT became BLOCKED) | done after one WAIT, no fallback needed |
| heal:fallback-explores-step-before-handoff | the explorer never tried | done via the fallback |
| heal:success-saves-new-version | the new version's name was the OTHER order's title "Brahmastra Love Anthem \| Arijit" | list place saved; the next replay makes 0 model calls |
| cards:one-progress-card-per-replay | 2 cards | 1 |
| cards:progress-not-ahead-of-ask | `needs_repair`, card above the ask | done; progress card below the ask |

## Independent review (Opus subagent) and mutation proofs

For each fix, the reviewer reverted only that fix, ran the rows and restored the tree:

| Fix | Mutation | Test | Result |
|---|---|---|---|
| A1 fold | drop `?? tagOf.fold` in templateOf | learn:case-insensitive-template | FAIL |
| A2 listMatch | `atPlace = undefined` | replay:new-value…, replay:list-row-nth-on-table; list-target units | FAIL, FAIL; 2 units FAIL |
| A2 itemsOf | `return []` | both replay rows; list-items.test.ts | FAIL; 5 of 6 FAIL |
| A3 applyNotes / healNote | list branch off | heal:success-saves-new-version | FAIL / FAIL |
| B1 resolver WAIT | no settle-look | heal:wait-looks-again (bench and unit) | FAIL / FAIL |
| B1 healAct WAIT | WAIT→BLOCKED | heal:wait-looks-again | first PASS (the fallback rescued it). After review, the row also asserts that no fallback ran, which closes this gap. |
| B2 | `FALLBACK_ON` empty | heal:fallback-explores-step-before-handoff | FAIL |
| C | dedupe off | cards:one-progress-card-per-replay | FAIL |
| D | move off (C kept) | cards:progress-not-ahead-of-ask | FAIL (order run_progress, missing_data, result) |
| lone-param exact | `by = hashes` | unit "identity rows stay exact" | FAIL |

The review found two real bugs and some smaller points. All are fixed in commit 06e1a38, each with a test that fails
when its fix is reverted (checked):

1. **The place could override the name.** With a template name such as `{contact} (You)` and two matching rows, the place picked a row the name did not fit. The fix: the place decides only when no row reads as the name, or when it is one of the rows that do; otherwise the step is "ambiguous". The place is also never kept when a later step sends or submits.
2. **Too much counted as "value-dependent".** A login user name made every later list click in a portal (nav menus) count as a list click. Now only a value typed into a search box counts, or a name that holds one.
3. **Smaller points:**
   - WAIT can no longer push a step past R7's 3 model calls.
   - The fallback runs only when nothing was sent to the page for the step (`StepFail.sent`).
   - A list key that holds a value of the run is never saved (R2).
   - The un-indexed progress-card scan is recorded as shortcut 394.

## Other locked rows this change met (fixed in the product, no test changed)

- `find.bench.ts` (3 rows, I2): the case-free match first let "msg ravi hello" open the chat "Ravi". Identity rows (a lone `{param}`) now match exactly.
- `quality.bench.ts` repair-gets-3-tries-then-asks and `recipes-v4b.bench.ts` recipes:self-heal-one-look-then-user: the first fallback added model calls past RC-8 / Q5 / R7. Narrowed as described in B2.
- `controller.bench.ts` mode:prepare-done…: the copy sheet is shown again by moving the run's one card (C).
- `core3-b5.bench.ts` template-hit…: the first fallback re-ran the strict tier and typed the search twice. The fallback now uses the AI tier only.

## Known limits

- An OLD skill whose saved name holds an earlier order's value (the incident's v1) sends that name in the heal's error text once. Code masks it when the value's hashes still exist, but the hashes of an ended run are wiped, so it can still reach the model. The heal then saves the list place, and the name is gone from the next version. The bench rows craft the old title without a value, so I9 stays on.
- B2 is narrower than the order: the fallback only runs when the heal declined. When the heal tried acts that failed, RC-8 / R7 (locked rows) still hand the step to the owner.
- Shortcuts 390-394: the item shape (tag + role + class set, innermost list), the value side of the fold (`bind_hash`: lower case and spaces only), the progress card moved by `created_at`, a filter chip after a search saved by its place, and the un-indexed card scan.
