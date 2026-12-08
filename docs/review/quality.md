STATUS: READY 8ff9d27
<!-- Code head reviewed and gated: 8ff9d27 (lane/quality). This file is the commit after it. PUSH BLOCKED: see "Blocker". -->

# lane/quality — review (cloud agent, 8 Dec 2026)

## Blocker (outside the repo)

`git push origin lane/quality` was refused by this session's tool permission settings (3 tries, exact command from the
task). No workaround was tried. Every commit is on the local `lane/quality` branch of the cloud session; the origin head
is still e334f6f. To land it: push from a session that allows `git push` (no force needed: the branch only adds
commits on top of e334f6f).

## What was done

Started from e334f6f (WIP, Q1-Q6 in code, gate never run). The work ran as parallel builder lanes (Sonnet, own
worktrees), merged here, then 3 Opus review rounds with fixes until no HIGH or MED was left.

| Part | What |
|---|---|
| Q7 brain facts | With `qualityFirst()` ON the brain gets the whole chat (up to 1000 rows, trimmed oldest-first to 60k chars, every line still through `turnLine` / `blind`), the open card kind and run state (already there, D-fixg), the skill in play and the repeat count. OFF: the last 12 turns, unchanged. `lib/brain/{context,load}.ts`. |
| Q7 scorecard | `bench/harness/scorecard.ts`, `quality-scorecard` row: WhatsApp, a form (lite), a slow page, a changed page, a moved button; 3 runs each, Sonnet vs Opus page reading. Report: `docs/review/quality-scorecard.md`. |
| Sonnet vs Opus | The bench model is scripted for both, so the tables only differ by noise: no evidence that Opus is better everywhere. `PAGE_READING` stays Sonnet (D-quality-page-model). |
| (b) proofs | `bench/proofs/quality-proofs.ts`: 50 targeted breaks (one per guarded fix; every quality and vision row has at least one), each must make its row fail; files restored in `finally` and checked clean; `--check` refuses stale breaks. `QUALITY_PROOF=off` is meaningful now: `q(..., invariant)` keeps invariant rows in their mode. Report: `docs/review/quality-proofs.md`. 4 rows added where `acceptShot` branches were uncaught. |
| (c) gate rows | `quality-never-approves-a-gate:{pay,send-replay,captcha,confirm-names-the-gate-button}`, `quality-keeps-free-mode-pay-and-gov-rules` (+`:send-asks-the-same`). Free-mode stub gains `setFreeModeForTest`. |
| (d) masking | Every input / textarea / select / contenteditable / role widget (placeholder inside the box), password / OTP / card / pin-like fields (by attributes, no word lists), echoed values and **all dynamic text** (only labels and static text stay visible), open and closed shadow roots (nested too), every iframe / embed / object whole, every canvas, img / picture / video / svg image / CSS background images. Boxes and view (scroll, DPR, viewport, zoom) re-checked after capture, else nothing. No shot while a secret field or frame has focus, and **no shot on any gate or fill-first page** (extension and server). Server re-verifies black boxes, required ids, page and epoch. Images never stored or logged. Image tokens counted (ai_usage holds the API count; estimate `ceil(w/28)*ceil(h/28)`). Shots downscaled to 1568 px. |
| Review fixes | Step check "no" no longer deletes an acted step (M1); quality caps raised but finite, explicit effort and max_tokens ≥ 8000 per quality call (M2/M3); PNG decompression bomb bounded (M4); frame size guard under WS maxPayload (M5); page moved under the Q4 look is re-checked (L3); repeat-count read in a savepoint (L2); scan skips only message image blocks (L6); repair look checks the shot epoch; downscaled DPR accepted. |
| (e) decisions | D-vision (owner-approved 8 Dec), D-vision-secret, D-vision-dynamic, D-vision-r3, D-quality-free-hook, D-quality-brain, D-quality-page-model, D-quality-caps, D-quality-frame in `docs/log/DECISIONS_LOG.md`. |
| Other | Simulator WhatsApp fixture finds Send by a fixed marker (the Q7 knob had broken an ext-y row). Bench harness holds the event loop open for each scenario (unref'd 3 s hello wait made `ext-build` flaky: 2 of 4 sweeps). |

## Test results (head 8ff9d27 code; gate run on ebe1b52 + proof-runner-only changes after)

- `pnpm typecheck`: clean. eslint on every changed .ts file of the lane: clean. `node apps/extension/build.mjs`: built.
- Changed units, each alone: mask-vision 14, vision 6, models 3, png 4, shot 6, brain 36, load 2, confirm-moves 1,
  replay-repair 2, call 4, scan 25, frame-limit 6 — all pass.
- Every bench file alone (QUALITY_FIRST=0 from `bench/harness/env.ts` for the old ones): contract 2, controller 24,
  core3-a2 14, core3-b2 22, core3-b5 18, core3-lows2 18, core3-vals 17, ext-build 6, ext-y 31, extend 26, fixg 19,
  gates-content 11, lite 1, postcond 8, **quality-vision 7, quality 32**, ready 4, recipes-v4b 4, recipes 12,
  runs-hold 1, runs-route 5, runs-setup 4, runs-tab 1, runs 8, values-order 6, values-sc 4, values-scope 4, values 27,
  whatsapp 5, words-matrix 4, words 9 — 0 failures.

## Fail-without-fix proofs

- Proof runner (`cd apps/web && npx tsx src/bench/proofs/quality-proofs.ts`): **all 50 targeted breaks make their row
  fail**; tree clean after. Full table: `docs/review/quality-proofs.md`.
- `QUALITY_PROOF=off` over quality.bench.ts + quality-vision.bench.ts: 28 feature rows FAIL, 11 invariant rows pass
  (the OFF rows, value / gate / free-mode / budget guards, the scorecard floor, gate-page row) — as intended.
- Unit proofs (break, run, restore, by the builders): every new unit test above failed with its fix broken (closed
  shadow, view check, focus check, canvas / field selectors, echo ids, dynamic text, nested closed roots, mask own host,
  images, gate-first, downscale, PNG bomb and pixel cap, frame limit, caps / effort, scan skip, savepoint, epoch,
  summary cap, confirm moves, downscaled DPR).

## Reviews

| Round | Found | Result |
|---|---|---|
| 1 (Opus, whole lane) | HIGH 1, MED 6, LOW 7 | all HIGH / MED fixed, LOW 1-3, 6 fixed |
| 2 (Opus, fixes + lane) | HIGH 1, MED 2, LOW 4 | all fixed |
| 3 (Opus, fixes + lane) | HIGH 0, MED 0, LOW 3 | LOW-1, LOW-2 fixed; LOW-3 open (below) |

## Open items

1. **Push** (Blocker above).
2. Free mode "agent clicks Send" can only be asserted as "quality does not change Send" until lane/free merges (it
   should adopt `setFreeModeForTest`). Gov rule asserted on `modeForHosts` (no gov world in the harness); OTP not
   driven end to end.
3. Sonnet vs Opus page reading needs a live eval with recorded answers (`bench/harness/fixtures/page-reading.json`);
   no paid calls were made.
4. Review LOW-3: an element with a large CSS background image (body, hero block) blacks out its whole box: the shot is
   safe but less useful. Possible: skip `html` / `body` and boxes over ~50% of the viewport, covering their content.
5. `::before` / `::after` background images are not boxed. Autofill popups outside the page cannot be masked (focus
   refusal is the defence). The background.ts wiring of the gate-first check and downscale is covered by pure-function
   tests only; real-browser end-to-end masking was not run (jsdom with stubbed layout).
6. Quality mode: vision is off on every login / captcha page by design (gate page rule).
7. M3 effort / max_tokens values follow the claude-api skill; they are untested against the real API (no paid calls).
