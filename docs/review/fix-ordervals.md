STATUS: READY 8a6c99bd

# fix-ordervals (lane/fix-ordervals): owner live tests 9 Dec ("text hi to chinnu on whatsapp", "text farhath hi on teams")

| Fix | What | Proof (test) | Failed before the fix |
|---|---|---|---|
| 1 | The AI names each quote's value and a required role; no word list picks a slot; span dedupe | core3-vals rows order-slots-* (stubbed AI through fillFromOrder); order-message.test.ts | order-values.ts at b76c46ad^: all 3 rows fail (hi is the contact); at b76c46ad: role-omitted row fails |
| 2 | A click on a focused text box replies ok | execute-focus.test.ts, click-check.test.ts | no_effect before |
| 3 | TYPE read-back is exact; old text is replaced once, then not_typed | execute-type.test.ts, user-events.test.ts | an appended box passed as typed before |
| 4 | A correction re-reads the order values from the user's own words, redoes TYPE, code says what changed | core3-vals a-correction..., a-spoken-correction..., a-spoken-step-hint..., a-quote-inside-another-word... | spoken row red with training/handle/actions at the old version; substring check red |
| 5 | A replay that failed on a loading page does not count toward re-learn | recipe-v4.test.ts | (another agent owns round 2 of loop.ts and relearn.ts) |
| 6 | A site-made redirect (our OPEN in flight, or the run's start-page load) to a non-sign-in host is adopted; owner ok adopts only the host the card named | away-redirect.bench.ts: start-url-redirect-to-new-host-continues, real-sign-in-redirect-still-waits, owner-ok-while-away-adopts-host, owner-ok-for-another-host-is-refused, humanDone-takes-no-consent-on-a-sign-in-away-run, owner-moved-tab-is-not-a-site-redirect-keeps-the-away-wait | start-url and real-sign-in rows red with the adopt line off; owner-ok-for-another-host red with the host check off |
| 7 | Code never says "I am on this step now" while the run waits | away-redirect.bench.ts brain-never-claims-working-while-waiting; hints-words.test.ts; brain.test.ts | row red with the old constant |

Final gate: pnpm typecheck clean; eslint clean on changed files; node apps/extension/build.mjs ok; core3-vals 24/24; away-redirect 7/7; order-message 6/6; hints-words 2/2; brain.test 37/37.

## Gaps
- The free-mode-OFF rule-card path of fix 6 (ruleFlow with one confirm card) has no bench row: free-mode.bench.ts covers the card flow itself; the adopt path only calls ruleFlow.
- owner-moved-tab-is-not-a-site-redirect row passes with the old siteMade expression too: in the fake browser an in-flight WAIT is always recorded, so the old and new rules both wait. The positive-signal rule is therefore guarded only by reading; a row needs a snapshot-time move with no act in flight.
- The extension's away result carries only the host; the rule URL is https://<host>/ (SHORTCUTS 380).
- Replay runs are not covered by the correction path (steerRun refuses non-training runs).
- fix 6 and fix 7 and the round 2 items share one commit (shared hunks in training.ts / order-values.ts).
