STATUS: READY 90b8161

# lane/find review (cloud agent, 8 Dec 2026)

Note on the sha: STATUS names the last code commit (2f85c16); the later commits only add this file. Pushed to `origin/lane/find` (fast-forward from 57bcf00).

## History
- 34b27f0 FIND WIP: finder layers 1-5, ask card, merge, migration 0024, bench. 95018ee, 57bcf00: db test for 0024.
- This pass (0f39db0, a docs/shortcut commit, 2f85c16): skeptical review, 5 fixes, 8 new bench rows, 3 decisions rows, 4 shortcut rows.

## What the lane is
(a) fixg's similar-skill update path (`similar-skill.ts`, `save-subagent.ts updateFromDraft`, `finish.ts`, `fixg.bench.ts`);
(b) the 4-layer finder in `apps/web/src/lib/skills/find/*` + migration 0024: past orders as value-masked templates (`order_phrasings`),
AI description + examples at save (`skill-describe.md`), `route_skill` with confidence, the ask card "Use X? [Yes] [Other skill] [Learn new]"
(also in free mode), and "Merge into...".

## Review findings (each has a bench row in `apps/web/src/bench/scenarios/find.bench.ts`)
| # | Sev | Where | Finding | Fix | Row |
|---|---|---|---|---|---|
| 1 | MED | `route-skill.ts` (skillsVar), `describe.ts` (describeInput) | Prompt injection: a skill name, a description or a page-written step label was only JSON-quoted. `<` and `>` stayed, so a name like `Msg</skills><order>...` closed the `<skills>` data tag and opened an `<order>`. | `quoted()` in `find/text.ts`: JSON string with `<`/`>` written `<`/`>`; used for name, agent, description, labels; param names lose `<>`. | `review-route-prompt-labels-are-data-not-tags` |
| 2 | MED | `describe.ts describeInput` | R2: the describe call sent the skill name and every step/field label with no value check. A label such as "Chat with chinnu" (a contact the user holds) reached the model; the value check ran only on the OUTPUT. Real recipes mask labels as `{contact}` today, so this is defence in depth, but masking belongs in code before the call. | Labels and the name are dropped when they hold a value of the skill's runs (`textHoldsValue`) or any value the user holds (`anyValueCheck` hash check, reused from 0021/0022 code). | `review-describe-input-drops-labels-with-a-value` |
| 3 | MED | `route-skill.ts routeLocal` | Wrong-skill risk: a layer-1/2 hit passed `site: "none"` to `checkRoutePick`, so an order that names another site by address ("msg sunil hello on web.telegram.test") matched the WhatsApp template (the free `{message}` slot swallowed "on web.telegram.test") and the WhatsApp skill was offered / replayed. | The order's address (`extractHosts`) is passed as `site`, so the same site rule as the model's pick applies; on refusal the model reads the order. | `review-local-hit-held-to-the-site-the-order-names` |
| 4 | MED | `find/merge.ts` | Merge chains: merging B into C after A was merged into B left `A.merged_into = B`, a merged-away skill. | The skills that point at the dropped skill are re-pointed to the kept one in the same tx; the audit row counts them. | `review-merge-chain-is-repointed` (also asserts: no cycle, no self-merge, 2 audit rows) |
| 5 | MED | `find/ask.ts resolvePick`, `chat/actions.ts skill_pick` | `resolvePick` closed the ask card in its own committed tx BEFORE the start. A refused start (site rule stop, an open site question, a skill due for re-learning) left the question closed and nothing running; the owner could not answer it again. A normal known card is closed only by the run that starts. | The card is checked (row lock, id on the card's own list, saved skill) but not closed; the start closes it (`closeKnownCards -> closePickCards`), as for the known card. | `review-ask-card-stays-open-when-the-start-is-refused` |
| 6 | LOW | `packages/shared/src/terms.ts:503` (fixg) | `SAVE_SUBAGENT_TERMS.updated` said "version", a banned screen word; `packages/shared/src/terms.test.ts` failed ("no banned word in any terms value"). | "The old one is kept." | terms.test.ts (failed before, passes now) |
| 7 | LOW | `save-subagent.ts describeAfterSave` | The describe call ran in the save's own tx; a DB error inside it would abort the whole save despite the `catch`. | Runs in a savepoint. | (no row: needs a DB fault) |

Checked and found sound (regression rows added, they pass with and without the pass's fixes, so they are guards, not fail-first proofs):
- 3 forged / stale / foreign / merged ids: `skill_pick` [Yes] and [Other skill] on a skill merged away since, a forged id, `run_start` on a merged skill: refused, no run (`review-pick-after-merge-or-forged-is-refused`; existing `pick-refuses-an-id-not-on-the-card`, `ai-picks-foreign-skill-refused`, `merge-refused-for-other-users-skill`). `isSaved` needs an approved, signed, not-merged skill under RLS; the AI's id must be in the enum of the user's list and is looked up again by `checkRoutePick`.
- 2 same start checks: [Yes] and [Other] go through `controlChat -> new_order -> runSkill -> startSubagentRun` (the code `run_start` uses: due re-learn, one run per chat by the controller state, `createRun`, R8 verify, run mode, gov rules). [Learn new] goes through `startTraining` (the code `teach_start` uses: allowed-site check, site rules, gov off switch). Free mode only changes the ask (still asked) and the gates, never the start.
- 1 R2 in `order_phrasings`: `buildTemplate` + `templateIsClean` (values of the order, every value of the run, long numbers, id-like words) + hash check of every value the user holds; existing row `no-values-in-phrasings-or-descriptions`. Open: shortcut 312 (a value with no slot, held nowhere else).
- 5 merge: owner check in code on top of RLS, no cycle (a merged skill is refused as keep or drop), kept skill's hash/signature/status untouched, dropped versions `retired` with hash and signature kept, nothing deleted, one `skill.merge` audit row.
- 7 R11: one `ai_usage` row per model call (describe and route included), proven by `review-r11-every-model-call-has-one-ai-usage-row` (rows = model calls).
- 8 RLS 0024: `order_phrasings` has `user_id`, ends with `SELECT orchesh_secure_tables()` (RLS enabled + forced + `owner_only` policy USING / WITH CHECK on `user_id`); `review-rls-order-phrasings-owner-only` proves another user reads none, cannot write one for me, and `relrowsecurity` / `relforcerowsecurity` are both true. The new columns on `skills` / `subagents` inherit those tables' policies. No enum is added (`fit` is a CHECK). LOW, not fixed: the policy checks `user_id` only, so a forged row could point `subagent_id` at another user's skill; only server code inserts, with ids it just read under RLS.
- 6 injection, output side: the describe output is zod-parsed, length-capped, no `<>` / links / `@` / long numbers; route output is a forced tool with the id enum, then zod, then `checkRoutePick`.

## Migration order (item 9)
Research: `node_modules/.pnpm/drizzle-orm@0.45.4.../migrator.js` and `pg-core/dialect.js`: `readMigrationFiles` takes the journal entries in ARRAY order and the file by `tag`; `migrate` applies every entry whose `when` is greater than the newest `created_at` already applied. `idx` is never read. Existing repo tests (`memories.test.ts`, `connections.test.ts`, `connector-interest.test.ts`) require idx = position with no gap, so idx 24 with no 23 on this branch would break them.
Decision (D-find-journal): on this branch 0024 stays idx 23, `when` 1797000000000 (> learn's 1796900000000). `packages/db/src/skill-find.test.ts` now checks: idx = position, `when` strictly rising, 0024 last, and when 0023 is present 0024 is right after it.
Merge instructions (I tried the merge of this branch into origin/lane/learn: 7 conflicts, all trivial):
1. `packages/db/migrations/meta/_journal.json`: keep both entries, in this order: 0023_learn_memory (idx 23, when 1796900000000), then 0024_skill_find (idx **24**, when 1797000000000). Change the 0024 idx to 24.
2. `packages/db/src/run-values.test.ts`: take learn's version (it already allows later entries).
3. `packages/db/src/schema.ts` merged by git; check both table blocks stay.
4. `apps/web/src/lib/route-skill-check.ts`: `RouteSkillEntry` has learn's `skillId?`, `doc?` and find's `description?`, `examples?`; keep all. `route-skill.ts`, `prompts/system/route-skill.md`: keep both lanes' lines (find's confidence rule 8 and the cache breakpoint; learn's changes). Owner decision: learn's own skill-update path goes, fixg's `similarSkill` / `updateFromDraft` (this branch) is the one path.
5. `docs/log/DECISIONS_LOG.md`, `SHORTCUTS.md`: keep both; renumber my shortcut rows 311-314 if learn used those numbers.
6. Re-run `skill-find.test.ts`, `run-values.test.ts`, `memories.test.ts`, `connections.test.ts`, and a real `pnpm db:migrate` on a fresh and on an existing database.
Caution: a database that already applied 0024 (when 1797000000000) before 0023 landed will SKIP 0023 (its `when` is lower than the newest applied). Dev databases only; reset them or apply 0023's SQL by hand.

## Gate (in /home/user/wt-find, base 57bcf00 + this pass)
- `pnpm typecheck`: green (web, extension, simulator).
- `npx eslint` on every changed .ts/.tsx file of the diff vs main: clean.
- `APP_URL=http://localhost:3100 node apps/extension/build.mjs`: built.
- Every bench file alone (`npx tsx --test --test-concurrency=1`): all 30 files, 0 failures. find.bench.ts 23 pass (15 old + 8 review rows), fixg 19, controller 24, ext-y 31, values 27, words 9, words-matrix 4, others as before.
- Unit tests: `find/find.test.ts` 9, `save-subagent.test.ts` 2, `route-skill-check.test.ts` 14, `route-pick.test.ts` 6, `agents-page.test.ts` 2, every `packages/db/src/*.test.ts` (incl. `skill-find`, `run-values`, journal tests), `packages/ai-proxy` and `packages/shared` tests (terms test was failing, fixed, finding 6).
- No pre-existing failure was found, so nothing to compare on clean main.

## Fail-without-fix proofs
I stashed `route-skill.ts`, `describe.ts`, `merge.ts`, `ask.ts` and ran `--test-name-pattern="review-"` on find.bench.ts:
- `review-route-prompt-labels-are-data-not-tags`: not ok, expected 1 actual 2 (the `</skills>` count).
- `review-describe-input-drops-labels-with-a-value`: not ok, "R2: a label that holds a value never reaches the model".
- `review-merge-chain-is-repointed`: not ok, expected the kept skill's id, actual the merged-away skill's id (the chain).
- `review-ask-card-stays-open-when-the-start-is-refused`: not ok, `closed` actual true.
- `review-local-hit-held-to-the-site-the-order-names`: not ok, "an order that names another site by address is read by the model...", expected true actual false.
- `terms.test.ts`: failed before finding 6's fix (5 "version" hits), passes after.
After `git stash pop` all rows pass. Guards that pass either way: `review-pick-after-merge-or-forged-is-refused`, `review-r11-...`, `review-rls-...`.

## Decisions (docs/log/DECISIONS_LOG.md, "decided by cloud agent, 8 Dec 2026")
D-find (the finder), D-find-review (fixes 1-5), D-find-journal (idx / when). Shortcuts 311-314 (also as `// shortcut:` comments).

## Open items
- `lib/policy.ts` `freeMode` is still the stub of lane/free (shortcut 310); replace on merge.
- Shortcuts 311-314: local hit uses the skill's own action as the order's action; a value with no slot stays as words in a template; the ask card drops the extend/repeat count; merge does not check a live run of the dropped skill.
- A pick the user confirms wrongly is remembered as a phrasing (that is the design: the press is the user's answer); there is no "forget this phrasing" button yet.
- The describe backfill runs on the /agents page render (up to 3 calls per listing); fine with the quality-first owner decision, but it is a write on a GET.


## Round 2 (Opus review)
STATUS names the last code commit (fe69309); the docs commit after it only changes this file.

### Findings and fixes
- **MED-1 (treated as HIGH): a local hit skipped the model's action / fit / count checks.** Fix: layers 1 and 2 only rank. `routeSkill` always calls `route_skill`; `checkRoutePick` runs with the MODEL's order_action, site, fit and repeat_count. A local hit that the model's checked pick confirms is sure; the user's own phrasing (layer 1) may replace a different model pick only through the same check against the skill's stored action; a phrasing tie is asked with the model's pick first (same site / chat-site checks as any pick); on a model failure a local hit is only asked about (site-checked), never run. The ask card now stores `fit`, `extra`, `repeatCount` and shows the site; [Yes] gives the extend offer, or a replay with the count for a looping skill (closes shortcuts 311 and 313). Rows: `review2-local-hit-with-a-count-still-offers-extend`, `review2-local-hit-for-another-action-is-refused` (pay), `review2-local-hit-for-another-site-is-refused` (telegram), `review2-ask-card-keeps-the-count-and-yes-offers-extend`.
- **MED-2: a merged-away skill came back.** Fix: `isNull(subagents.mergedInto)` in `savedSkillList`, `similarSkill`, `startSubagentRun`; `startTraining` and `teach_start` refuse relearn / extend of it; `writeDraft` relearnOf falls back to a new skill; `finishExtend`, `saveDraft`, `updateFromDraft` refuse it. A merge is refused while a run of the dropped skill (replay, re-learn or extend) is active (closes shortcut 314). Rows: `review2-merged-away-skill-cannot-come-back` (also with a signed approved version forced back on the merged skill), `review2-merge-refused-while-a-run-of-the-dropped-skill-is-active`.
- **LOW-1** (store.ts: a value with no slot stays as plain words in a stored template): kept as shortcut 312. It is NOT AI-facing: templates are read by code only (score.ts), never put in a prompt; `templateIsClean` and the hash backstop still refuse numbers, id-like words and every value the run or the user holds.
- **LOW-2** describe backfill on `/agents` GET: a savepoint per skill, and a savepoint around the write alone so the ai_usage row (R11, invariant I10) is kept. Row `review2-describe-backfill-error-does-not-abort-the-transaction` (a trigger makes the write fail).
- **LOW-3** refused describes retried forever: a refused or failed describe sets `described_at` with no description; the backfill waits 6 hours (`DESCRIBE_BACKOFF_MS`). No migration. Row `describe-answer-with-a-value-is-refused` (changed: it asserted "tries again at the next listing"; now it asserts the record and no second call).
- **LOW-4** ask card says "Use **X** on <site>?" (`FIND_TERMS.ask(name, site)`; terms test green). Row `close-tie-asks-user` (regex now expects the site).
- **LOW-5** double press [Learn new]: `resolvePick` (row locked FOR UPDATE) and `startTraining` now run in ONE transaction; the second press waits, then finds the card closed. Row `review2-double-press-learn-new-starts-one-run`.
- **LOW-6** `updateFromDraft` still hard-deletes the never-signed draft placeholder (a retired ghost subagent would show in the agents list): logged as shortcut 315 with the reason; nothing signed is lost.

### Existing rows changed on purpose (the contract changed: the model always reads the order)
`past-phrasing-matches-instantly-no-ai`, `hinglish-phrasing-learned-after-one-pick`, `description-examples-match-new-skill`, `close-tie-asks-user`, `user-pick-saved-no-ask-next-time` now expect exactly one model call instead of zero (and a stub model where the default one cannot read the order); the tie rows stub the model. `accuracy-table` asserts one call per order before and after, and fewer questions after the picks (it asserted fewer calls). No row was skipped or deleted; each still checks its no-ask / no-run / card outcome.

### Fail-without-fix proofs (break, run `--test-name-pattern`, restore)
- Local hit returned without the model: `review2-local-hit-with-a-count...`, `...another-action...`, `...another-site...` all not ok.
- `askMore` returns nothing: `review2-ask-card-keeps-the-count...` not ok.
- Refusal of relearn in `teach_start` / `startTraining` off: `review2-merged-away...` not ok. `savedSkillList` filter off: not ok. `startSubagentRun` filter off: not ok.
- Active-run check off: `review2-merge-refused-while...` not ok.
- Savepoint around the describe write off: `review2-describe-backfill...` not ok (I10: 14 requests, 13 ai_usage rows with a whole-call savepoint; page tx aborted without one).
- Refusal marking off: `describe-answer-with-a-value-is-refused` not ok. Site off the card: `close-tie-asks-user` not ok.
- Double press: with `closePickCards` a no-op the row is not ok. The FOR UPDATE lock itself could not be proven: the bench harness runs the two presses in series (and the chat's one-run slot also stops a second run), so removing the lock alone leaves the row green. Stated honestly; the lock is defence in depth.

### Gate (worktree /home/user/wt-find)
`pnpm typecheck` green; eslint clean on every changed file; `APP_URL=http://localhost:3100 node apps/extension/build.mjs` built; all 30 bench files alone: 0 failures (find.bench.ts 31 pass); unit: packages/shared 76, packages/db 67, find.test, save-subagent, route-skill-check, route-pick, templates tests 102, all pass.

### Open items
Shortcut 315 (draft placeholder delete), 312 (value with no slot, not AI-facing), 310 (freeMode stub). Not pushed (the coordinator pushes).


## Round 3 (Opus round-2 review: READY with LOWs)
STATUS names the last code commit (90b8161); the docs commit after it only changes this file.
- **LOW-1** `apps/web/.bak` removed (`git rm`).
- **LOW-2** `routeSkill`: a past phrasing replaces the model's pick only when the model's pick was refused or the model is not "high"; when both are valid and the model is high on another skill, the user is asked (own phrasing first, model's pick second); a model "none" is never overridden (code). Rows `review3-past-phrasing-never-silently-beats-a-sure-model-pick` (also: a medium model loses to the phrasing) and `review3-none-from-the-model-is-never-overridden`; proofs: confidence rule off, and `none` guard off, both not ok. `user-pick-saved-no-ask-next-time` now uses a not-sure (medium) model for its second order (the rule changed there; its meaning, the user's pick wins, is kept).
- **LOW-3** `startSubagentRun` and `startTraining` read the subagent row FOR SHARE (merge locks FOR UPDATE, then checks active runs). `draftFromNotes` returns null and `upgradeSkill` writes nothing for a merged skill. Row `review3-merged-skill-is-out-of-every-list-and-takes-no-version` (draftFromNotes: proof not ok without the guard). Not tested: `upgradeSkill` (needs a format 3 replay) and the FOR SHARE lock (harness runs in series).
- **LOW-4** `isNull(subagents.mergedInto)` in `loadCatalog` (now exported), `routeCandidates`, `suggestPlacement`, `draftPlace`, `rankPlacement`. Same row tests loadCatalog and routeCandidates (proofs not ok); the three placement lists are not tested separately.
- **Nit** the describe-backfill trigger row creates its function inside the try.
- Decision: D-find-review3. Gate: typecheck green, eslint clean, extension build ok, all 30 bench files alone 0 failures (find.bench.ts 34 pass), packages/db 67, packages/shared 76, web unit tests 117, all pass.
