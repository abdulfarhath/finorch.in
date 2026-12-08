# lane/learn — review state (8 Dec 2026)

Head: WIP 875f53c (round 3 paused, NOT gated). Last gated: 6f9fd6c. Base: a2b69fa.
**Owner decision (8 Dec): "Remove the table."** No hand-written word lists (CONCEPTS/FILLER removed). Honest accuracy at bar 0.3: tuning 23/44, held out 16/20. The AI still picks from the full skill list; the mark is a weak hint.

## Review history
- Round 1 (fbe8f5b): NOT READY, 4 HIGH (word table; own update path trusts client id; journal test red; L2 swap without page check). All fixed in 6f9fd6c.
- Round 2 (6f9fd6c): READY after MED 1.

## Pending (round 3, in the WIP commit, unfinished)
1. MED: remove `blocked` from ELEMENT_FAILS (`apps/web/src/lib/skills/step-learn.ts:34`). resolver.md rule 8a returns BLOCKED on login/OTP/captcha/payment/submit pages, so counting it drops good elements and doubles the wait. Rebuild `learn:replay-uses-learned-wait` with a real element-class failure (element missing on first look, appears after a wait). Unit test: BLOCKED is not counted.
2. LOW: `preferFor` skips candidates equal to the saved target and tries the next.
3. LOW: check (read-only) whether migration 0023 was applied to the dev DB; if so, move the FK to a new 0024 with ALTER TABLE.
4. LOW: bench rows N14 (training stores the page_sig from before the act) and N15 (failure recorded only after the cap/halt exits in loop.ts).

## Conditions to land
Round 3 finished and gated (typecheck; step-memory, similar-core, db tests; learn, recipes, whatsapp, controller, runs benches each alone; eslint), short Opus delta review OK. Merge after fixg: fixg's update path is the only one. lane/find (other chat) builds the 4-layer skill finder on top.
