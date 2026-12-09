# opus-all — every thinking role on Opus (owner decision, 10 Dec 2026)

Owner: "no limit on AI cost; best accuracy, slower is OK."

## What changed
- `apps/web/src/lib/ai/models.ts`: new `modelTier()` (`FINORCH_MODEL_TIER=accurate|fast`, default `accurate`, one reader; `setModelTier()` for tests).
  - accurate: page, check, confirm, look, heal, plan, brain, route = `claude-opus-5-5`; `label` stays small.
  - fast: the old map (page and confirm on Sonnet; `QUALITY_PAGE_MODEL` works only here).
- `apps/web/src/lib/engine/explorer.ts`: the FAST-LEARN C7 "low effort on a routine page read" now needs the fast tier (`lowEffortAllowed()`); accurate sends the prompt's own quality effort (explorer `medium`, check/plan/brain `high`). `pickTier` stays (it only picks the legacy small/large class when QUALITY_FIRST is off); in quality mode both tiers resolve to Opus through `modelFor`. `runAiStats` counts Opus calls as large.
- Kept: event-based settle, chained acts, fingerprint replay (no model call), prompt caching, visible-only snapshot + off-screen list.
- Cost accounting: unchanged design. Every call writes one `ai_usage` row with its model and the four token counts (R11); caps weigh tokens (cache read 0.1x, write 1.25x). There is no price table in the repo, so nothing is mispriced per model.

## Tests
- `lib/ai/models.test.ts`: accurate default = Opus for every role (not `label`), env `fast` = old models, bad value = accurate, override ignored in accurate.
- `quality.bench.ts`: `models-map-all-opus-by-default` (a learning run's explore/check/brain/route calls are all Opus, none at low effort), `models-map-fast-tier-sonnet-for-pages`, `replay-confirms-are-opus-by-default`; old Sonnet rows now set the fast tier.
- `fastlearn.bench.ts`: `quality-page-reading-is-opus-and-not-low-by-default` (+ the old row under the fast tier).
- `proofs/quality-proofs.ts`: new break row for the accurate map.

- Also routed (reviewer MED-1): order-values, order-propose, order-site, orchestrator/show-card, extraction-map, list-map use `route`; legality uses `check`. send-pick (pick-control, from the merged send-word lane) uses `page` (Opus accurate, Sonnet fast). Left small on purpose (`label`): recipe-tidy, change-summary, chat-summary, skill-describe.

## Review (skeptical subagent, Opus)
No HIGH. Mutations: accurate page=Sonnet, accurate confirm=Sonnet, low effort always allowed, explorer drops the low-effort guard: each fails a unit test and a bench row. Tier env ignored: caught by the unit test only (benches force the tier). MED-1 (call sites bypassing `modelFor`) fixed above; MED-2 (stale proof target) fixed; duplicate proof rows removed, two proof rows added. `docs/review/quality-proofs.md` was not regenerated (the proofs script already had stale targets on main).
Note: in the accurate tier a doubted Q4 confirm costs two Opus calls (confirm then look); harmless, kept.
