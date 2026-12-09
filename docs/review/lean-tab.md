# Lean tab (lane/lean-tab, 10 Dec 2026)

Owner's live WhatsApp test (run 01a25c21): the tab crashed ("Aw, Snap!" error 5) and 4 steps took 83 s. Plan: `docs/plans/speed-and-send.md` Part B, C4, C5. Decision row: `D-lean-tab` in `docs/log/DECISIONS_LOG.md`.

## What changed

| # | Change | Where |
|---|---|---|
| 1 | Screenshots for the explorer only after a failure or a doubt (failed try, a note, the retry ladder) and for the end-of-task check (DONE is held while a look with a masked shot is asked). A model shot is a JPEG of the viewport: quality 60, longest edge 1280, cap 400 000 base64 chars. Masking (boxes over every input, frame, canvas, echo) is unchanged. | `engine/shot-policy.ts`, `engine/training.ts` (advance, decide DONE), `extension/src/background.ts` (visionShot), `ai/shot.ts`, `ai/jpeg.ts`, `shared/ext-protocol.ts`, `snapshot/shot.ts` |
| 2 | `settle.ts` watcher: no characterData, at most 100 records looked at per callback, a hard cap of 2000 records per window (then it disconnects), disconnect when the quiet wait ends. Effect detection is unchanged (same filter, same quiet window). | `extension/src/page/settle.ts` |
| 3 | The Opus step check runs while the next explorer call runs. Before ANY act is sent (and before DONE) the run waits for it; on "no" that act is not sent, the plan is dropped and the explorer is asked again with the failure note. Nothing past a failed check is done or saved. | `engine/step-check.ts`, `engine/training.ts` (`startStepCheck`, `holdForCheck`, `send`) |
| 4 | No reload of the start page when the tab is already on it, loaded, and shows the same page (`page_sig`) the start page showed after the last reload for this user and host. Otherwise reloaded as before. | `engine/start-reload.ts`, `engine/training.ts` |
| 5 | Big-page rows. | `extension/src/page/settle-wiring.test.ts`, `bench/scenarios/lean-tab.bench.ts` |

## R2 / R3 / gates

- JPEG: the server cannot read JPEG pixels (no decoder in the tree). It checks the header (a real JPEG of the claimed size), the cap and the cover lists (every field, echo and dynamic-text element named covered, rectangles present). The extension decodes the very bytes it sends (after the last encode) and checks every box dark before they leave (`verifyBlack` lossy: 3 px in from the edge, value <= 48). A PNG still gets the server's exact pixel check. Logged: `D-lean-tab`, shortcut 387.
- Gate pages are never photographed (unchanged: `isGatePage` before every ask and in `acceptShot`). The held DONE never skips a gate: the gate scan runs on the look that comes back.
- The step check only reads; a failed one blocks, it never approves anything.

## Decisions the owner should know

- Owner asked "no reload when the tab is on the start host". Done, with one more condition: the tab must show the same page the last reload showed. Without it, bench `recipes:teach-with-chat-already-open-full-recipe` (RC-4: a chat left open must not cut search and open out of the saved steps) fails. First run per server start still reloads once (in-memory memory; shortcut 389).
- Owner asked "a failed check stops the run". Built as: the next act is not sent; the explorer is asked again on the page with the note (existing M1 rule: the step the check was about stays saved, never done twice; bench `step-check-no-keeps-the-page-changing-step` is unchanged). Not an immediate hand-off to the user (shortcut 388).
- Replay's per-step confirm shot (`loop.ts` `lookWithShot` in `confirmBefore`) is NOT changed: follow-up.
- Rows `quality.bench.ts` and `quality-vision.bench.ts` test the mask pipeline and need a shot before explorer calls: they now run with `setLeanShots(false)` (same assertions). The lean policy has its own rows.

## Numbers (bench, same machine, 3 runs, `message chinnu saying hi on whatsapp`, quality ON, a masked shot offered each look)

The bench has no model latency, so its wall time cannot show the live gain (fake model, in-memory DB; its single DB session also runs the step check and the explorer call one after the other). The counts are what changes.

| Measure | Before (origin/main) | After |
|---|---|---|
| Wall time of the learning run (small list) | 1.39 / 1.93 / 1.60 s | 1.36 / 1.83 / 1.78 s (noise) |
| Wall time, 600-chat list | 4.90 / 5.74 / 4.83 s | 4.90 / 4.84 / 4.47 s (noise) |
| `whatsapp.bench.ts` (5 rows, total) | 9.2 s | 10.4 s (noise; run-to-run spread is about 1 s) |
| Screenshots asked / taken in one run (4 explorer calls) | 4 / 4 | 0 / 0 (the run ends at the Send gate; a DONE run asks one) |
| Model calls carrying an image | 4 | 0 |
| Two orders in a row: screenshots asked | 8 | 0 |
| Start-page OPEN (reload) in the second order | 1 | 0 |
| Opus step checks per run | 3, each awaited | 3, started beside the next explorer call |
| 3 orders on a 600-chat list: screenshots asked (`lean:big-page-many-acts-bounded-shots`) | 12 | <= 3 |
| Observer records, one window, page mutating 200 nodes / 2 ms (`settle-wiring.test.ts`) | unbounded (6 s window each act) | <= 2 000 + one burst, watcher off at the end of every wait |

Expected live gain from the owner's own timings (not measured here, no paid or real-site calls): 4 shots x 0.56-0.82 s = 2.2-3.3 s; 3 step checks x 1.5-3.2 s overlapped with the explorer call (up to 4.5-9.6 s); the start reload from the second run on (about 34 s on WhatsApp Web, the slowest of the three); and no PNG of the whole tab held per step, no style/class watcher storm, which are the crash suspects. Check `brave://crashes` on the next live test to confirm the crash itself is gone.

## Review (Opus, two rounds, mutation proofs)

Round 1: 2 HIGH (JPEG pixel check weaker; JPEG path untested), 4 MED (held act stalls other send callers; DONE look loop; DONE hold and dropBatch untested), 4 LOW. Fixed: the mask boxes are painted black onto the picture before the single JPEG encode, the check on the decoded sent bytes is strict (inset 8 px, <= 16), bench frames can be JPEG (`lean:jpeg-frame-*` rows), `sendWake`/`wakeIfHeld` wakes the run after a held act (also in `noSite`), `DONE_LOOKS_MAX = 2`, rows for the hold before DONE and a planned act list.
Round 2: HIGH-1/2, MED-3 and the settle concurrency fix verified by mutation. Remaining at that point: MED-A/B/C (wake and look-cap untested, `noSite` stall) — fixed with unit tests (`wakeIfHeld`, `doneLookAllowed`) and the `noSite` wake.
Residual (LOW, not fixed): the extension's pixel check can no longer show that the page's cover layer rendered (it checks the boxes it painted itself); a pinch-zoom (visual viewport scale != 1) could misplace boxes; `searchBefore` marks the search done before a held TYPE; removing `dropBatch` in `holdForCheck` is redundant with two other guards (kept as a backstop); the bench cannot show the step check overlapping the explorer call (its single DB session runs them one after the other), so overlap is proven in `step-check.test.ts` only.

## Gate

typecheck (only the old `@finorch/sdk` / browser-host errors), eslint on changed files, `node apps/extension/build.mjs`, every bench file alone: all pass except `api.bench.ts` (missing `@finorch/sdk`, fails on origin/main too); unit tests of the changed packages and files alone: all pass.
