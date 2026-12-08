STATUS: BLOCKED push refused by the cloud session's permission settings (all work committed on local lane/downloads, head 0f2b92f; gate green, no open HIGH/MED)

# Feature #8: file downloads and uploads (lane/downloads)

Branch `lane/downloads` from `origin/lane/integ` (052c91d). 92+ files, about 4.3k lines. Built by parallel builders in
worktrees (`lane/downloads-{dl,ui,up,host,sim,pick,fix1..fix7}`), merged here, then six rounds of Opus review and fixes.

**Push:** `git push -u origin lane/downloads` was refused by this cloud session's permission settings, three times. No
other branch was pushed, and there was no force-push. Every commit is on the local branch. The owner, or a session
allowed to push, runs `git push -u origin lane/downloads`. Nothing else blocks the work.

## What was built

| Part | What |
|---|---|
| (a) Downloads | A file the site downloads during a run step is caught (extension: D-158 `chrome.downloads` path; server browser: new CDP-backed `chrome.downloads` shim in `apps/browser-host/src/downloads.ts`). It is stored per user (RLS) and per client (`client_ref`, the owner's own label), and linked to its run and step, with name, size, mime, type and sha256. Bytes go to the BlobStore (local disk in dev, S3 later; the existing `BlobStore` interface). Retention default: 365 days, capped by the user's shorter session retention; a soft delete is purged after 30 days. |
| (a) Download = step | A click that only downloads (page unchanged) is a working step when its file arrives (grace 3 s, DB clock, only files created after the act was sent). A failed act's file is detached. On replay, a step with `saves_file` passes only when the file arrives (a field error still stops for the owner). |
| (b) Lists | The run page has a "files" card (download, delete). The Files page has a "kept files" filter, a client filter and an editable client label. `GET/DELETE/PATCH /api/stored-files/:id`: attachment only, mime allow-list, nosniff, CSP sandbox, sha256 check, bare 404 for anything not the owner's. Delete is soft, and it also hides the evidence twin everywhere (Files, evidence page, result card, both evidence routes). |
| (c) Uploads | An UPLOAD step's file slot resolves in code, in this order: the owner's session file, then a file this run downloaded, then a file the owner picked for this run. Nothing else is used: never another run's or another client's file. Otherwise the run asks the owner (missing_data), and the card now offers "or pick a kept file" (`POST /api/runs/:id/pick-file`: same-origin, JSON, only a slot the run uses; it copies the blob). The extension fetches the bytes from `/api/extension/runs/:id/files/:slot` (sha256 checked) and its content script sets them on the input (DataTransfer; it works in the server Chrome too, proven by a real-Chrome test). The AI names only the step and the slot. |
| (d) Slots | A saved skill records `saves_file: file.<snake>` on the download step and `file: file.<snake>` on the upload step, as it does for value names. Slot names come only from the label as masked for the explorer, then pass a user-wide value check (case-insensitive and punctuation-aware) and an identifier rule (any word with 3 or more digits is dropped). Otherwise the name is `file.download_<n>`. The AI recipe writer never sets `saves_file`. |
| Simulator | `/lite/returns` (GSTR-2B / challan PDF downloads, a CSV through a page blob), `/lite/upload` (PDF check, sha line, Submit, then the ack PDF), e2e `pnpm --filter @orchesh/simulator e2e:files`. |
| DB | Migration **0030** `stored_files` (number as the owner gave it; journal idx 24). RLS through `orchesh_secure_tables()` on user_id, CHECKs on slot, sha256, source and lengths, and indexes on user, run, slot and evidence_id. |

## Bench rows (spec e) and where

| Spec row | Scenario (file) |
|---|---|
| download-captured-and-linked-to-run | `downloads:download-captured-and-linked-to-run` (downloads-dl) |
| upload-sets-file-by-code | `downloads-up:upload-sets-file-by-code` (downloads-up) |
| ai-never-sees-file-bytes | `downloads:ai-never-sees-file-bytes` (downloads-dl) |
| other-users-file-refused | `downloads-ui:other-users-file-refused` (downloads-ui), plus `downloads-up:upload-other-users-file-refused` |
| replay-uses-file-slot | `downloads-up:replay-uses-file-slot` (downloads-up) |

More rows: downloads-dl has `slot-name-holds-no-value`, `slot-name-holds-no-value-any-case`, `slot-from-other-run-holds-no-value` and `fast-download-gets-slot`. downloads-up has `replay-never-uses-another-runs-file`, `download-failed-then-upload-asks`, `replay-no-file-asks-the-owner`, `replay-asks-only-what-is-missing`, `upload-picked-file`, `explorer-lists-slot-names`, `slot-resolution-order`, `pick-file-same-origin-and-json-only`, `pick-rollback-leaves-no-blob`, `file-route-checks-sha256`, `training-run-served-only-its-inflight-slot`, `demo-reslots-a-slot-that-holds-a-value`, `session-file-label-is-masked`, `explorer-check-built-lazily`, `picked-slot-with-value-not-listed` and `picked-slot-listing-is-bounded`. downloads-ui has `bad-id-and-missing-blob-are-404`. downloads-life has `delete-hides-evidence-twin`, `session-delete-takes-its-files` and `deleted-file-not-on-result-card`. downloads-click has `download-click-is-a-step`, `failed-act-detaches-file`, `replay-download-step-waits-for-file`, `stale-file-does-not-pass-a-later-click` and `download-click-with-field-error-fails`.

## Fail-without-fix proofs

Each fix was broken temporarily, the row was run alone (`cd apps/web && TSX_TSCONFIG_PATH=tsconfig.json npx tsx --test --test-concurrency=1 <file>`) and seen to fail, then restored and seen to pass.

| Row | Break | Failure seen |
|---|---|---|
| download-captured-and-linked-to-run | no `insertFile` / `finish()` ignores slots / replay slot null | `expected 1, actual 0` stored files; no `saves_file`; `slot null` |
| ai-never-sees-file-bytes | sha256 appended to the AI line | "no model request holds the file's content or hash" |
| upload-sets-file-by-code, replay-uses-file-slot | the route reads session files only / latest-in-slot first | status `waiting_human` not `done`; "the upload used THIS run's file" |
| other-users-file-refused | GET/DELETE on the jobs pool without a user check | `B GET of A's file is 404 / 200 !== 404` |
| replay-never-uses-another-runs-file, download-failed-then-upload-asks | restore the latest-in-slot fallback | 3 rows fail |
| slot-name-holds-no-value(-any-case) | raw label / no user-wide check / no raw-substring forms | slot `file.download_r_k_sharma_gstr_2b` "holds a value" |
| slot-from-other-run-holds-no-value | listing filter off / finish check off | "the explorer is not offered a slot with the user's value"; "saves_file holds no value" |
| fast-download-gets-slot | old `inFlight.id` match | slot null |
| delete-hides-evidence-twin, deleted-file-not-on-result-card | each read-path filter removed alone | twin still listed / `200 !== 404` |
| session-delete-takes-its-files | cascade fix removed | "the session's kept file is soft deleted with it" |
| download-click-is-a-step, failed-act-detaches-file, replay-download-step-waits-for-file | training pass off / detach removed / replay hook removed | "the download click is its own saved step"; "no step and no slot"; "no file: the run is not done" |
| stale-file-does-not-pass-a-later-click, download-click-with-field-error-fails | stale filters off / `new_error` override | "the no-effect click was not saved as done on a stale file"; "... a new page error is not saved as done" |
| picked-slot-with-value-not-listed | cheap check for all slots | "no picked slot holding a value is listed: ...r_k_sharma_invoice,...ramesh_corp_in_statement" |
| picked-slot-listing-is-bounded, upload-picked-file | budget removed / `runNeedsSlot` removed | "at most 10 picked slots ... listed: 30"; unused-slot pick not refused |
| Unit tests | `file-slot-name.test.ts` (manualUploadSlot, memo, cap, probes), `retention-files.test.ts`, `replay-file-check.test.ts`, browser-host `downloads.test.ts` (wipe, O_NOFOLLOW, per-user dirs, eviction), `downloads-chrome.test.ts` (real Chrome) | each seen failing with its fix broken |

## Gate (final, head 0f2b92f; full bench at 383eaf6, downloads-up at 0f2b92f)

- `pnpm typecheck`: 0 errors. `npx eslint` on all 80+ changed ts/tsx files: clean. `node apps/extension/build.mjs`: built.
- Every bench file run alone (`apps/web/src/bench/scenarios/*.bench.ts`, 36 files): all green. The full run at 383eaf6 had 35 files green; `downloads-up` then had 2 rows the round-6 fix had made outdated (they picked an unused slot). The rows were updated, not weakened, and are 19/19 at 2cd359a. Earlier full runs at e34afa5, aed6d2a and ea89346 were all green.
- Changed unit tests, all green: browser-host downloads (16) and downloads-chrome (4, real Chrome), simulator lite-files (11), stored-file-client, file-pick, repair-notes, replay-file-check, evidence-download, file-slot-name (11), retention-files, recorder-json, stored-file-http, db stored-files, shared downloads, explorer, step-saver, say-cards, extension downloads, host, terms, evidence, run-values, recipe-v4.
- `packages/shared/src/terms.test.ts` was red on the integ base (the banned word "version" in `SAVE_SUBAGENT_TERMS.updated`). It is fixed here ("The old one is kept.").
- `apps/browser-host/src/smoke.test.ts` (real Chrome screencast) flakes under heavy CPU load ("frames arrived: 0") on both the integ base and this lane. It is 3/3 green on this lane when the machine is idle. This flake is not from this lane.

## Call sites touched in shared engine files

- `engine/training.ts`:
  - `send()` records `sentAt` (DB clock) and detaches stale files of the new act's step.
  - `settleAct`: a no-effect CLICK passes when its file arrives (`viaFile`, not on `new_error`), and a failed act detaches its file.
  - `clearInFlight` detaches.
  - `decide()` and `onManualStep` UPLOAD use `hasFileSlot` and `manualUploadSlot` (guarded).
  - `finish()` sets `saves_file` from `runFileSlots`, filtered by the full value check.
- `engine/loop.ts`: `missingFrom` uses `hasFileSlot`, and an earlier step's `saves_file` counts for later steps only. `execute()` keeps the snapshot of a `no_effect` reply for a format-4 `saves_file` step.
- `engine/replay-v4.ts`: `v4Deps` uses `fileStepCheck` (the file arrived; a field error still stops).
- `engine/explorer.ts`: `fileSlotNames` (lazy guard) for the file list.
- `engine/api.ts`: `valuesProvided` uses `hasFileSlot`.
- `engine/demo.ts`: `bindLeniently` re-slots a slot that holds a value, and AI `saves_file` is dropped.
- `engine/repair-notes.ts` and `replay-repair.ts`: the guarded slot builder.
- `engine/replay-cards.ts`: evidence twin filter.
- `apps/extension/src/background.ts`: only the `EXT` map (csv, xlsx). `swapin.ts` and `content.ts` are untouched.

## Decisions (docs/log/DECISIONS_LOG.md, all "decided by cloud agent, 8 Dec 2026")

| Rows | What they decide |
|---|---|
| D-dl-1 / 2 / 3 | Table, client label, retention 365 d |
| D-dl-host-1 | Server browser downloads over CDP, bytes handed over as a data URL, memory only |
| D-dl-ui-1 | Routes and lists |
| D-dl-a-1..3 | Shared blob with evidence, delete paths, slot source |
| D-dl-up-1..3 | Resolution order, pick copy, explorer slot names |
| D-dl-pick-1 | Card picker |
| D-dl-fix1-1..4 | No latest-in-slot fallback, training file route, value-free slots |
| D-dl-fix2-1..3 | Delete hides the evidence twin, session delete takes its files, retention min, host memory cap |
| D-dl-fix3-1..3 | User-wide check, in-flight step id |
| D-dl-fix4-1..2 | One evidence visibility helper, eviction by completion, live retention setting |
| D-dl-fix5-1..3 | Slot built from the explorer-masked label, memoised and lazy checks |
| D-dl-fix6-1..3 | The download is the click's effect, replay checks the file, evidence_id index |
| D-dl-fix7-1..2 | Stale-file filters, cheap listing check |
| D-dl-fix8-1..3 | Full check for unguarded slots, DB-clock `sentAt`, pick only a used slot with a bounded check, no AI `saves_file` |

Shortcuts: 330, 331 (host), 332 (bench harness download), 340 (done), 341 (runs have no client column).

## Review loop

| Round | Findings | Status |
|---|---|---|
| 1 | 2 HIGH (R2 slot leak, another client's file uploaded silently), 2 MED, 5 LOW | Fixed |
| 2 | 1 HIGH (slot-value case and cross-run), 2 MED | Fixed |
| 3 | 1 HIGH (punctuated values), 2 MED (perf, download click no-effect) | Fixed with a redesign: slot from the masked label |
| 4 | 2 MED (stale file pass, listing cost) | Fixed |
| 5 | 1 MED (unguarded slot names) | Fixed |
| 6 | 1 MED (picked-slot check budget) | Fixed |

| 7 (verify) | **No HIGH or MED.** 3 LOW: the savepoint around `loadVerifiedSkill` in `runNeedsSlot` is fixed; the other two are open items below | Done |

## Open items (not blocking)

- **No client on runs** (shortcut 341). Files are per client only through the owner's label, and replays use client-less files of their own run.
- **A by-hand upload whose own file name holds a value:** the run asks for the file again, which is safe but costs the owner a step.
- **Replay ladder re-clicks:** a re-click of a download button that is slower than the post window can store a second copy.
- **Sub-frame downloads in the server browser** have no referrer (shortcut 331). A download over 10 MB there is cancelled with no `file_size` note (shortcut 330).
- **Screenshots** in `docs/review/shots/` are isolated renders of the real components. The live page layout is not shot because there is no Postgres in this container.
- **Picker on the hand-done-upload card:** the picker shows on that card, but a pick there is refused (the slot is only in `tr.manual`, which is cleared on the next snapshot). Upload works; only the pick shortcut does not. Fix: hide the picker on that card, or keep the manual slot as a used slot of the run.
- **Long picked slots:** a picked slot of 7 or more parts, or beyond the first 10, is not listed to the explorer. This fails closed (D-dl-fix8-3), so the run asks.
- **Cleanup:** the worktrees `../wt-*` and branches `lane/downloads-*` are local only and can be removed after the merge.
