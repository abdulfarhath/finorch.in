STATUS: READY 3105a9a (code head; this doc is the next commit)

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
