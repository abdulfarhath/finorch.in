STATUS: READY 12bc2ed2 (code head), NOT yet in main: the cloud session's `git push origin main` was refused by its permission settings (see docs/review/landing.md). fix lanes fix-ordervals, fix-ext2, fix-relearn2 reviewed on integ (rounds 5-7, final 0 / 0 / 3); gate green

Earlier: READY e6bfd44c (code head; later commits are docs only)

# lane/integ: integration of the finished lanes (cloud integrator, 9 Dec 2026)

Owner order, 9 Dec 2026: merge all finished lanes into lane/integ, make it green, push it. Not merged into main (the owner
does that). Base: origin/lane/integ 052c91d (free 9e4c786 + srvbrowser ac355aa + learn 6f9fd6c + fixg), then origin/main
(D-rules-1 only). Every lane merged with `--no-ff` in migration order; no squash, no rebase, no force push.

## Per-lane merge notes

| # | Lane (head) | Merge commit | Conflicts and how they were resolved |
|---|---|---|---|
| 0 | origin/main (1241d5e) | 0f036867 | DECISIONS_LOG only: D-rules-1 row added after the integ rows. |
| 1 | free (0324adc) | d575f62b | Logs only. D-free row: free's newer text replaces the older integ copy; free's shortcut 310 -> 322. **Follow-up 0e6c8503 (fix/free-nohost):** `free-mode-snapshot-without-host-submit-still-asks` failed on integ only: fixg's load wait (replay + self-heal) took a one-button Submit page for a page still loading and the self-heal returned BLOCKED (needs_repair). Fix: `loadDecision` gets `gate`; a page that shows a gate is loaded (as training already did). Unit test in guard.test.ts. |
| 2 | srvbrowser (1fb8a02) | 4fc187c1, b2a8df98 | Logs only. Shortcuts 320-322 -> 323-325, every reference in docker-compose.yml, infra, DECISIONS_LOG D-srv-fix3..6, docs/review/srvbrowser.md and the shortcut rows themselves updated. |
| 3 | learn (86edc65) | 5a2dbef0, **a105368e** | loop.ts / step-learn.ts / learn.bench.ts: integ's earlier decision (one wait owner = fixg's `loadWait`, `learnPre` noProbe) kept. Learn's re-entry and LOW-4 code kept at the merge; 3 probe-only rows failed. **Follow-up a105368e (fix/learn-integ, D-integ-learn):** the merge had silently lost the learned wait (noProbe never records one). `loadWait` now records what its back-off paid (`loadPaid`, handed to `learnPost` only when the step works) and uses the learned wait as its first look; learn's probe re-entry removed (dead under noProbe; `loadWait`'s fresh looks cover its cases). Rows adapted to the one-wait-owner design, keeping what each protects (cap stop writes nothing, wait survives 3 replays, a live page is not looped on). |
| 4 | find (1a2b369) | b8cdb02a | finish.ts: find's finder candidate first, then fixg's site+action rule (one update path). route-skill.ts / -check.ts: union (find's description, confidence, ask flow, quoted data + learn's likely-same-meaning hint and vectors). Prompt route-skill 1.5.0: rule 8 confidence, rule 9 likely-same-meaning, rule 10 data. Journal: 0024 idx 24 after 0023. run-values.test.ts: both journal checks kept. Shortcuts: fixg's freeMode-stub row dropped again (the stub is gone); find 311-315 -> 326-330 (later 330 -> 333, downloads owns 330-341), refs updated. |
| 5 | quality (7b3d862) | 523f8b65, 344fff91 | policy.ts: lane/free's real switch kept, quality's `qualityFirst` and `setFreeModeForTest` added (the override wins in tests only). loop.ts runStep: learn's element swap first, then quality's Q4 confirm on `pre.step`. training.ts: learnSaved savepoint + quality check job. explorer.ts, brain/load.ts, ext harness, wa fixture (slowMs + slowOpenMs/sendMoved), prompts.ts: unions. **344fff91:** quality's `send-asks-the-same` row was written against free's stub (free never sends); with the real switch free mode clicks Send itself (owner rule) - the row now asserts that for both quality modes, non-free still never sends before Yes (I6 skipped for this row, as in free-mode.bench). |
| 6 | downloads2 (feb48d3) | a5c55672 | Its review doc said BLOCKED only because the push was refused; code passed review. Migration 0030 = journal idx 25 (`when` 1797100000000; the lane had the same `when` as 0024). replay-v4.ts: quality's heal turns + downloads' file-step check; replay-repair.ts: find's merged-skill guard + file-slot guard; host.ts, ext harness: unions. skill-find.test "0024 is the last entry" relaxed to "only later-numbered migrations follow 0024". |
| 7 | listloop (ddaa534) | bf460e4d | route-skill.ts: find's ask/confidence flow kept and listloop's `each_row` added to every picked result (`withRows`); sheet names quoted as data (prompt 1.6.0, rule 10 each_row, rule 11 data incl. <sheets>). actions.ts: list row values + find's merged-skill FOR SHARE start. call.ts / prompts.ts / schema / route-pick / data.tsx: unions. Migration 0031 = idx 26. New shortcut 345 (the ask card does not carry each_row). |
| 8 | extract (5ccc190) | c93e1770 | loop.ts: quality confirm + learn + `replayExtract` all kept. route-skill entry gets `extract` flag (prompt 1.7.0, `extract` action). Migration 0032_extract_files = idx 27. snapshot: tables.ts `normLabel` renamed `tableLabel` (clashed with gates.ts `normLabel` in the package index). Shortcuts 322-327 -> 346-351. |
| 9 | rules (691eafd) | de661ad0, b16e2c65 | **final-check.ts wired to quality** (D-integ-final): quality ON -> `checkEffect` ("The whole task is finished: <skill>") on the end page with a masked shot (`lookWithShot`, never on a gate page); "no" = check failed with the model's reason, "yes"/"unsure" = ok (a replay has no retry ladder; the code check rules already passed). Quality OFF = no call (today's path). Unit tests in check-rules.test.ts, bench row `replay-final-check-is-the-quality-check`. Run page: files + trail; run-view: extract files + rule end + check missing; retention: stored files + trails; terms: rules' "copy" wording (no banned "version"). Migration 0033 = idx 28. Shortcuts 322-326 -> 352-356 (353 closed). quality `replay-look-moved-page-is-rechecked`: its baseline run now also stops at Send (the end check's look made the counts unequal). |
| 10 | pwmgr (dfbf53c) | d4d63c0d | explorer.ts: feature #8 file slot names + the manager user name; run-values.ts: bounded memo + manager-typed hashes; schema/index/training: unions. Migration 0034 = idx 29. Shortcuts 322-328 -> 357-363. |
| 11 | workflows (dd3a687) | 29a6cd47, **83316054** | actions.ts: FIND's skill_pick + workflow ask answer (a lost closing brace restored); terms.ts: a lost `} as const` restored; 'copy' wording kept. Migrations 0035-0039 = idx 30-34. Shortcuts 322-329 -> 364-371. **83316054 (fix/wf-wire, D-integ-wf):** loop block runs on listloop's driver (code-made column map, one run per row, R2 by code), extract block reads CSV/XLSX with the sheet reader into `file.x` / one `session.x`, skill block hands its downloaded `file.x` on. Shortcuts 374, 375. |
| 12 | api (fb64cfc) | ac2f1933, **f4160f85**, 3fe73911, **074b00d7** | **Migration 0036_public_api renumbered to 0040_public_api** (0036 is workflows'), journal idx 35; SQL file content unchanged; comments updated. server.ts: webhook worker next to the workflow listener. terms.ts: a lost `failed:` line restored. **f4160f85 (fix/api-wire, D-integ-api):** `workflow_id` starts a workflow run (no more 501); migration 0041_api_owner_submit (idx 36): `gov_submit_owed`, `owner_submit_at`, `api_run_status(text, bool)`; a gov run reports needs_owner until the owner's own Submit. Shortcuts 377-378. **3fe73911 + 074b00d7:** see review rounds. |
| - | integ fixes | 11d31f23 | FIND's merge action moved to `skills/[subagentId]/merge-actions.ts` (the old `actions.ts` path must stay gone: unreachable.test). |

## Migrations (final order)

0000-0022 (main), 0023_learn_memory (idx 23), 0024_skill_find (24), 0030_stored_files (25), 0031_list_runs (26),
0032_extract_files (27), 0033_run_trail (28), 0034_password_sources (29), 0035-0039 workflows (30-34),
0040_public_api (35, renumbered from 0036), 0041_api_owner_submit (36). `when` strictly increasing (1796900000000 ...
1798200000000, step 1e8); idx = position; file names = journal tags. Fresh migrate on a clean database: 37 applied.
No migration's SQL was edited.

## Final gate (on e6bfd44c, each file alone, in a separate worktree)

| Check | Result |
|---|---|
| `pnpm typecheck` | pass (all packages) |
| eslint on every changed file vs main (470 files) | clean |
| `node apps/extension/build.mjs` | builds |
| Fresh migrate on a clean Postgres database | 37 migrations applied; journal idx = position, `when` strictly rising, file names = tags |
| Every bench file alone (`apps/web/src/bench/scenarios/*.bench.ts`) | **50 files, 577 pass, 0 fail** |
| Every unit test file alone, per package | **304 files, 2096 pass, 1 fail**: apps/web 206 files 1405 pass; apps/extension 30 files 228 pass; apps/simulator 4 files 19 pass; packages/* 54 files 378 pass; apps/browser-host 10 files 66 pass, 1 fail |

Known base failures:
- `packages/shared/src/terms.test.ts` banned word "version": **fixed** (rules' "copy" wording kept at every merge).
- `apps/web/src/app/(app)/unreachable.test.ts` (`skills/[subagentId]/actions.ts` must stay gone): **fixed** (FIND's merge action moved to `merge-actions.ts`, 11d31f23).
- `apps/browser-host/src/smoke.test.ts`: **still fails here** ("frames arrived: 0"): headless Chrome in this container sends no `Page.screencastFrame`. Not a code change of this integration (srvbrowser's own test, same result on its lane). Tried: the viewer following the front tab every 500 ms as host.ts does (no change; reverted). Needs a run on a machine with a working Chrome compositor.

Other test fixes made during the integration (each keeps the row's intent):
- `api-key-hash-only` took `split("_")[2]` of a base64url secret that may itself hold `_` (flaky: a 1-2 char fragment matched the hex hash); it now takes the whole secret.
- quality `send-asks-the-same` and `replay-look-moved-page-is-rechecked`, skill-find.test "0024 is the last entry", learn rows: see the lane table.

## Review rounds (skeptical Opus review of the full integ diff vs main)

| Round | Commit reviewed | HIGH / MED / LOW | Fixed in |
|---|---|---|---|
| 1 | 3fe73911 (full diff) | 1 / 2 / 8 | 074b00d7 (D-integ-review1). H1: every run on a gov host was "owed" the owner's Submit, so read-only gov skills never finished (API needs_owner forever, workflow block failed, loop stopped). M1: an owed Submit could be skipped by `onFail: "continue"`. M2: the API said `failed` (a client could retry a filing). L1 chat list went on past an owed row; L4 one "Yes, N" covered N gov Submits; L5 PAYMENT counted as the Submit; L6 shortcut refs. |
| 2 | 074b00d7 | 0 / 2 / 5 | abe68748 (D-integ-review2). MED: a read-only gov page with a "Submit" query button made the run owed; an unmarked Submit gate the owner pressed could never be cleared. Added the owner's [I submitted it] / [Nothing to submit] card (closes shortcut 378), sweep skips held blocks, loop resumes only its own pause, training cover checks the live host, no-host is never "owed". |
| 3 | 6ee3f8a8 | 0 / 1 / 5 | e6bfd44c (D-integ-review3). MED: recording a Submit on Continue when the page changed could record one the owner never made (session timeout, back to dashboard): the inference is removed; the run stays owed and the owner answers the card. The card acts only on an ended run; `learnedWithOwnerSubmit` narrowed. |
| 4 | e6bfd44c (+ last pass over the whole diff) | **0 / 0 / 4** | none needed |
| 5 | dd742501 (e6bfd44c..dd742501: fix-ordervals + fix-ext2 + fix-relearn2 merged, typecheck cast) | 0 / 1 / 5 (+ 2 gate failures) | 19505cde, e9a0c6ae, 04a6467c (D-land-away). Gate: extract.bench `lost-socket-three-times-hands-over` failed (fix-relearn2 made every replay BLOCKED hand-over set needsRepair) -> only marked hand-overs mark; handle.test steerRun row expected the old 3-arg call -> asserts the user's words too. MED: the owner's [done] while away wrote a lasting free-mode allow rule for any non-sign-in host -> always the R5 rule card (`askOwner`); a stale resume no longer drops the open rule phase. |
| 6 | 04a6467c | 0 / 1 / 2 | 12bc2ed2. MED: after 19505cde a confirmBefore wrong-page hand-over no longer counted toward re-learn -> handToHuman marks when `opts.repair` (was dead) or `opts.loading`. quality.bench `replay-wrong-page-is-not-acted-on` asserts needsRepair. |
| 7 | 12bc2ed2 | **0 / 0 / 3** | none needed (mutations of the mark condition each fail a bench) |

Owner rules checked in every round: free mode clicks Send / Submit / File on normal sites only; Pay, gov-portal submits, OTP,
captcha, card/PIN, DSC/EVC stay the owner's (free mode, quality confirm/check, workflows, API, listloop, server browser,
rules); R12 off = prepare only; R2: no value reaches a model, log, audit row, API response or webhook; RLS on every new table.

## Open LOWs (not fixed; none blocks)

1. Whether a gov skill owes the owner's Submit is read from learning-run rows (`learnedWithOwnerSubmit`); retention (about 90 days) deletes them, after which only a gate met during replay marks the run. Upgrade: an `owes_submit` flag on the signed skill version (SHORTCUTS 379).
2. A "Submit" search button flagged by the extension on a plain CLICK step of a gov skill makes the run owed (fails closed; the owner clears it with one press, but a workflow loop asks once per row).
3. `lib/owner-submit.ts` resumes a held workflow inside the server action's transaction (savepoint, errors caught); a resume after commit would be simpler.
4. `ownerFinalLearned` matches a declined gate by time window, not by gate id.
5. A workflow's loop list is a normal `list_runs` row: the owner could pause/resume it through the chat list actions if they had its id (no card is posted for it). Merging two skills (find) does not check workflows that name the dropped skill (fails closed at run time). Three SSRF guards (`lib/net/ssrf.ts`, `lib/workflows/ssrf.ts`, connectors' `checkResolved`) could drift: one module is the upgrade. Sheet file names reach the route-skill model after a PII scan only.
6. The extract block's saved CSV has no formula guard (cells kept exactly so a later loop types them as they are).
7. Learning does not save a government Submit the owner pressed by hand as a gate step (the root fix behind items 1-2; changes what every learned skill holds, left to the learn lane).

## Landing gate (on 12bc2ed2, each file alone, 4 at a time)

| Check | Result |
|---|---|
| `pnpm install --frozen-lockfile`, `pnpm typecheck` | pass |
| eslint on every changed file vs origin/main (486 files) | clean |
| `node apps/extension/build.mjs` | builds |
| Fresh migrate on a clean Postgres 16 database | 37 migrations applied |
| Every bench file alone (52 files) | **596 pass, 0 fail** |
| Every unit test file alone (307 files) | **2129 pass, 0 fail**: apps/web 207 files 1414; apps/extension 32 files 251; apps/simulator 4 files 19; apps/browser-host 10 files 67 (smoke.test passed here too); packages 54 files 378 |

Open LOWs from rounds 5-7 (none blocks): the free-mode-ON "type the corrected value again" is a hint to the AI, not
enforced by code; values can change while a steer is refused (race); typedOk passes a partial old-text leftover (not a
regression); no bench for a late redirect with no act in flight, for a correction at the Send wait, or for the
page-keeps-changing / behind hand-overs leaving needsRepair unset; a run whose open hand-over is a non-marked kind still has
status needs_repair (relearn counts the status while it is open); the adopted host joins `tr.domains` before the owner
answers the rule card.

## Decisions logged

D-integ-merge, D-integ-final (this file's author), D-integ-learn, D-integ-wf, D-integ-api, D-integ-review1, D-integ-review2,
D-integ-review3 (fix agents), all "decided by cloud integrator, 9 Dec 2026", in docs/log/DECISIONS_LOG.md.

D-land-away (landing review, 9 Dec 2026). Review and gate clean; main not updated (push refused, docs/review/landing.md).
