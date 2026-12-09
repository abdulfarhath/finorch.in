# lane/fast-learn: a learning run at about 1 s per step (9 Dec 2026)

Plan: `docs/plans/speed-and-send.md` (branch `plan/speed-send`), Part C2, C6-C10. Fake model only, no paid call.
Bench file: `apps/web/src/bench/scenarios/fastlearn.bench.ts`. Decision row: D-fastlearn. Shortcuts: 385 (C10), 386 (C9 save overlap).

## What was already there (found, not rebuilt)

R7 already allows a list of up to 8 acts (`planBatch` / `takeBatched` in `training.ts`); a CLICK that changes the page, a new address,
a gate or a failed check drops the rest. The explorer table already marks new elements `new`, sends a page change as a diff
(`diffTable`) inside a growing chat, and the prompt already puts rules first and the page last with cache breakpoints. The real
reason for ONE act per call was the prompt: `explorer.md` said "the next action" and only allowed a list.

## What this lane changed

| Part | Change |
|---|---|
| C2 | `prompts/system/explorer.md` 1.6.0: "SPEED: one answer should hold EVERY act you already know, up to 8", chain examples, what ends a chain, what code does with it. Code unchanged (it already runs lists). |
| C6 | `SnapEl.off` (extension geometry: box wholly above or below the viewport; wire schemas in `packages/shared` and `engine/frames.ts`; NOT in the page signature). `toBudgetTable`: the normal table sends rows for what is on screen, counts off-screen texts / links / headings and lists off-screen controls in ONE line with their ids (cap 15, label cap 30). The re-ask (24k budget) and quality mode (`full`) send everything. Errors, new rows and dialog rows are never cut. |
| C7 | `call()` takes `effort`; in quality mode page reading is Sonnet at LOW effort and goes to Opus (own effort) only when `pickTier` says ladder / stuck / schema. Output: `reason` is 2 to 5 words, "no thinking aloud". |
| C8 | Layout was right; new bench row `prompt-puts-the-page-last` pins it (fixed order of sections, page last, nothing after `</page>`). |
| C9 | The extension reads the allow-list while the page loads (`snapshotTab`: `Promise.all`). Frames were already snapshotted at once. Overlapping the step save with the next model call is NOT built (shortcut 386). |
| C10 | NOT built: the ai-proxy sends non-streaming requests (shortcut 385). |

## Numbers (fake model, the /lite portal: login + 3 step pages; same flow, same values)

| | before (one act per call) | after (chain per page) |
|---|---|---|
| explorer calls | 12 | 4 (login 1, one per step page 3) |
| calls per saved step page act | 1.0 | 0.33 (4 acts of step 1 in one call) |
| prompt chars sent over the run (all calls) | 28153 (about 7000 tokens) | 9311 (about 2300 tokens), -67% |
| system prompt chars (cached) | 5678 rendered (5310 file) | 5678 rendered at the start; file 6305 (+995, cached) |

Long page (30 shelves, `fastlearn.bench` `off-screen-controls-are-one-line`): table message 4006 chars all on screen vs about 2100 with
the part below the fold cut (-47%). Repeat look on the same page (`repeat-look-is-smaller`): under 30% of the first look; the first message of
the chat stays byte for byte (cached prefix).

Mode of these numbers: the bench runs with quality mode OFF (`QUALITY_FIRST=0`). With quality ON (the default) the explorer sends
the full table (Q3) as a plain request (no chat, no diff), so C6 and the diff do not shrink the prompt there; the C2 saving (fewer calls)
and C7 (Sonnet at low effort) do apply (bench row `quality-page-reading-is-fast-unless-stuck`).

Review fixes: a page change sent as a diff now carries the off-screen line and does not call a control that only scrolled off
"no longer shown" (explorer.test `FAST-LEARN C6 (review)`); new bench rows `chain-stops-at-a-page-change-on-the-same-address`
(the old lite row passes even without the page-change rule: an act past Next was dropped by other guards) and
`quality-page-reading-is-fast-unless-stuck`; `chain-never-passes-a-gate` now checks that no Login click left the server.

Seconds per step (estimate, not measured live): the owner's test had 1.2-2.6 s per Sonnet call and one act per call; at 4 acts per call
and low effort the model time per step is about 0.3-0.6 s, plus the extension's waits (C3, another lane).

## Tests added

- bench `fastlearn.bench.ts`: chain-four-acts-one-call, chain-every-page-one-call-per-step-page, chain-stops-at-an-unexpected-page-change,
  chain-stops-at-a-page-change-on-the-same-address, quality-page-reading-is-fast-unless-stuck,
  chain-never-passes-a-gate, prompt-puts-the-page-last, repeat-look-is-smaller, off-screen-controls-are-one-line.
- `packages/snapshot` core.test (4 rows) and dom.test (1 row); `packages/ai-proxy` call.test (2 rows).
