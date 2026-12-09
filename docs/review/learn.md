STATUS: READY b5915e5 (code head; this line is the next commit)

# lane/learn - review state (8 Dec 2026)

Base: a2b69fa. Owner decision 8 Dec: "Remove the table": similar-core.ts keeps only word/trigram overlap. Honest accuracy at bar 0.3: tuning 23/44, held out 16/20. The AI picks from the full list; the mark is a weak hint.

## History
- Round 1 (fbe8f5b): NOT READY, 4 HIGH (word table; own update path trusted a client id; journal test red; L2 swap without page check). Fixed in 6f9fd6c.
- Round 2 (6f9fd6c): READY after MED 1.
- Round 3 (WIP 875f53c, merged b5e6397, not gated). Finished and gated this round (code head 3105a9a).

## Done in round 3
1. MED: `blocked` is not in ELEMENT_FAILS (no_match, ambiguous, stale_target only). Unit test "BLOCKED is never counted". Bench row learn:replay-uses-learned-wait uses a real element-class failure (stale_target on a slow page).
2. LOW: preferFor skips candidates equal to the saved target (unit test).
3. LOW: migration 0023 edited in place (never on main). Journal idx 23, tag 0023_learn_memory kept. I could not see the dev DB (no docker here); a dev DB that ran an older 0023 needs those two tables reset by hand. find's 0024 goes after it.
4. LOW: bench rows N14 (training stores page_sig from before the act) and N15 (a cap stop records nothing).
5. New (owner rule): no preferred-element swap on a page that holds a secret field (`pageHasSecret` in learnPre); preferStep also refuses a secret target. Every swap is noted as a repair (loop.ts noteChange; bench learn:replay-prefers-element-that-worked asserts the repair note). Swap only when saved target missing AND page_sig equal.
6. Owner order: learn's own skill-update path removed (in 6f9fd6c: place.kind "update", save.similar). The only test touched with it: save-subagent.test.ts, where the old path test became the H1 test that the client cannot name a skill to update. fixg's similarSkill/updateFromDraft is on lane/find and not copied.
7. No CONCEPTS/FILLER/synonym table: the diff mentions them only in tests that assert they are absent.
8. eslint fix: unused `users` import removed from learn.bench.ts.

## Gate
- pnpm typecheck green. eslint on changed files green. `APP_URL=http://localhost:3100 node apps/extension/build.mjs` built.
- Every bench file alone (29 files): all fail 0 (learn 11/11, controller 24, recipes 12, whatsapp 5, runs 8, ...). None failed, so no main comparison was needed.
- Unit: step-memory 11/11, similar-core 5/5, save-subagent 3/3. db: learn-schema 1/1, run-values 5/5, and the other db tests that read the journal pass.

## Fail-without-fix proofs (fix broken, row run, restored)
- "blocked" added to ELEMENT_FAILS: step-memory "MED: a BLOCKED failure ... never counted" fails.
- preferFor skip-equal removed: "LOW: preferFor skips a candidate equal..." fails.
- N14 (training stores after.page_sig): learn:n14-training-stores-the-page-before-the-act fails.
- N15 (failure recorded before the cap exit): learn:n15-a-cap-stop-is-not-counted fails.
- Secret-page guard removed: step-memory "R2: a page with a secret field is never swapped on" fails.

## Decisions
D-learn-3 in docs/log/DECISIONS_LOG.md (decided by cloud agent, 8 Dec 2026). D-learn-1/2 and shortcut row 311 stand.

## Open items
- The secret-page guard is proven by a unit test, not a bench row (no secret field in the wa fixture).
- Conservative: any secret field on the page blocks swapping, even for an unrelated step.
- Merge after fixg; lane/find must order its 0024 after this 0023.
- No Opus review subagent was run from this agent; the caller does it.

## Round 4 (Opus review findings, 8 Dec 2026)
Findings and fixes (bench rows in `learn.bench.ts`; learn bench now 17/17):
- MED-1 `loop.ts runStep`: when the probe looks of `learnPre` return another page_sig, `poll(st, 0); return true` (loop starts again, all page checks run). Row `learn:probe-onto-another-page-no-heal-there`. Proof: fix removed -> "no explorer turn: the step was not healed on the other page: 6 !== 5". Decision D-learn-4.
- MED-2 `training.ts`: `learnSaved` runs in `t.transaction(...)` with catch + warn. Row `learn:training-save-survives-a-failing-memory-store` (a trigger makes every insert into site_step_memory raise). Proof: savepoint removed -> "bench: no result card with [Save]" (the step save was lost).
- LOW-1 `route-skill.ts`: `likelyFor` in a savepoint, catch -> empty hint. Row `learn:route-survives-a-failing-vector-store`. Proof: savepoint removed -> row fails (DB error).
- LOW-2 `learn:replay-uses-learned-wait` now runs with all invariants; `learn:replay-prefers-element-that-worked` skips only I2. Both pass.
- LOW-3 `step-memory.ts`: `recordStep` refuses a label or healedFrom flagged by `flagInjection`; `recallStep` skips such old rows. Row `learn:injection-label-never-remembered`. Proof: checks removed -> row fails.
- LOW-4 `step-learn.ts learnPre`: no probes when waitMs is 0 and memory holds another element (not the saved one) that worked on this page_sig. Row `learn:no-probes-when-the-page-already-gave-another-element` (unknown page still probed). Proof: check removed -> row fails.
- LOW-5 `step-memory.ts`: `updatedAt` set explicitly on the upserts and the fail update. Row `learn:memory-rows-set-updated-at`. NO fail-without-fix proof possible: drizzle's `$onUpdate` already sets updated_at on these writes (row stays green with the explicit sets removed). The explicit set is belt and braces; the row is a regression guard.
Gate: pnpm typecheck green; eslint on changed files green; extension build ok; every bench file alone fail 0 (contract 2, controller 24, core3-a2 14, core3-b2 22, core3-b5 18, core3-lows2 18, core3-vals 17, ext-build 6, ext-y 31, extend 26, gates-content 11, learn 17, lite 1, postcond 8, ready 4, recipes 12, recipes-v4b 4, runs 8, runs-hold 1, runs-route 5, runs-setup 4, runs-tab 1, values 27, values-order 6, values-sc 4, values-scope 4, whatsapp 5, words 9, words-matrix 4); unit step-memory 11/11, similar-core 5/5. Note: benches hung when run as background jobs in this harness (not code); run in the foreground they pass.

## Round 5 (Opus delta review of 7b4759f)
- MED-A: the MED-1 re-entry lost wait learning (a found target changes page_sig; the re-entered step saw missed=false and recorded wait 0). Fix in loop.ts: `st.reenter = {stepId, n, waited}` carries the wait paid before the re-entry; the re-entered step's `pre` is set missed+found+waited so `learnPost` records it. Row `learn:learned-wait-stays-over-three-replays` (3 replays on slowMs=3000, all done, stored wait >= 3000). Proof: carry removed -> "replay 1: the stored wait is still 1200 (>= 3000)".
- LOW-B: re-entry capped (REENTER_MAX = 2 per step); after it, resolve on the fresh look only if it is the step's page, else hand over with page_left. Row `learn:reentry-is-capped` (a page that adds a control at every look). Proof: cap removed -> "saw 42 looks" (limit 6).
- LOW-C: D-learn-4 in DECISIONS_LOG updated (real cost and fix).
- Nit: `learn:route-survives-a-failing-vector-store` deletes the vectors inside the try/finally that drops the trigger.
Gate (foreground): typecheck green; eslint changed files green; extension build ok; every bench file alone fail 0 (learn 19/19, controller 24, core3-vals 17, ext-y 31, values 27, all others as in round 4); unit step-memory 11/11, similar-core 5/5.

## Round 6
- LOW-1/LOW-2 (loop.ts runStep): when the page holds still (sig unchanged) `st.reenter` is cleared at once, so the count restarts after a halt, pause or cap + resume. The carried wait is applied only when the target is there at once (`!pre.missed`); a real miss records what it cost. `learn:reentry-is-capped` now asserts a `page_left` row.
- No fail-without-fix test for the stale-carry rule: I tried a bench row (hide the chats again after the learned look), but the re-miss costs the same learned look (3000) as the carry, so the stored value cannot tell the two apart. Covered by the code path only.
- Gate (foreground): typecheck, eslint, learn 19/19, runs 8, controller 24, whatsapp 5, postcond 8, recipes 12, recipes-v4b 4, runs-hold/-route/-setup/-tab 1/5/4/1, step-memory 11/11, all fail 0.
