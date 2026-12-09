STATUS: READY 3d47c29

# lane/rules review — #9 failure rules, #10 check rules, #11 run trail

Base: `origin/lane/integ` 052c91d. Branch `lane/rules` (built by cloud agent, 8 Dec 2026: 3 parallel builders in worktrees,
2 Opus review rounds + 1 Opus re-review of the fixes, 3 fix rounds, UI screenshots light / dark / 390px).

**Push blocked (outside the repo):** every `git push` from this session was denied by the session's permission settings
(not by git or GitHub). All commits are local on `lane/rules`; the owner needs to push `lane/rules` (or re-run with push
allowed). Nothing else is blocked.

## What was built

### #9 Owner failure rules per skill
- The owner writes "if the page shows <text> (as <kind>, <state>), stop with outcome <outcome>" on the skill page.
- Code checks them after each step: at the top of every replay loop turn (only once a step was done, only while the run is
  `running`, never at an open gate), and inside the act (after `execute`, in the v4 heal `look`, and before the new-page
  "changed portal" pause). A hit throws `RuleStopError` out of the resolver, so no self-heal, AI turn, retry ladder,
  hand-over or `needs_repair` starts (bench `failure-rule-no-repair` counts zero repair model calls).
- The run ends cleanly: status `done`, `runs.outcome` = the owner's outcome, `loopState.ruleEnd`, audit `run.rule_end`,
  result card "<skill>: stopped, <outcome>", run page title "Stopped: <outcome>" and a muted chip "stopped by your rule",
  a trail row `RULE_END`. No brain sentence (it could claim success). The resolver cache is not marked failed.
- Matching is R3-safe: an element's kept label (contains, case / spacing folded) + role + state; a text-only rule also
  matches free text the snapshot kept only as a hash (`text_hashes`, whole line, exact case). Secret fields never match.
  No AI, no word list.

### #10 Check rules per skill
- "At the end, confirm <text> (as <kind>, <state>) appears." In the replay loop's end branch the code rules run first
  (up to 3 more looks, 2 s apart, while the last page loads), then the final-check hook.
- lane/quality's Opus final check is **not** in the base (lane/quality is WIP, not merged into lane/integ). Hook:
  `apps/web/src/lib/engine/final-check.ts` `finalCheck()` — called only after the code rules pass; returns ok today.
- A failed check: status `failed` (never `done`), `runs.outcome` "Check failed: 'Acknowledgement number' was not shown",
  an error card listing what was missing, audit `run.check_failed`, a trail row `CHECK`, the run page line "Your check
  found: …", no result card. task-end keeps that outcome.
- Rules are stored IN the skill version as optional `rules.json` (zod `zSkillRules`), so its sha256, the content hash and
  the R8 signature cover them; `loadVerifiedSkill` returns them. The skill page has a rules editor (labelled fields,
  one [save rules] button); saving writes a new version and signs it on the owner's own press. Rule text / outcome that
  looks like a value (PAN, email, phone …) is refused at save.
- New versions written without `rules.json` (repair, upgrade, re-learn, update) inherit the live version's rules,
  signature-verified; an unverifiable base carries none (audit `skill.rules_not_carried`) and never blocks the write.
  Saving an older draft after a newer rules edit re-writes it with the live rules first (owner's latest rules win).
  History diff shows rule changes.

### #11 Per-run recording / audit trail
- Table `run_trail` (migration **0033**, RLS `owner_only` on `user_id`; app role SELECT + INSERT only, kept by
  `orchesh_secure_tables()` itself so later migrations do not re-grant). One row per logged step (replay `rec`, learning
  `saveStep`), per gate opened, per rule stop and failed check: action, the step's saved target label (dropped when it
  hashes to a session value), value **name** only (`session.x` / `file.x`, guard + DB CHECK), outcome, ms, short note.
- Screenshots: lane/quality's masking is not in the base, so none is stored: `shot_key` / `shot_masked` are reserved,
  always null, and a DB CHECK forbids an unmasked one.
- Timeline on the run page (plain words, glyph + colour per outcome, refreshes when the run's status changes).
- Export `GET /api/runs/[id]/trail?format=html|pdf` (session auth, 404 for another user's run, `no-store`,
  attachment). HTML escaped, UTF-8; PDF hand-written (no new dependency), ASCII-safe. Both from the same rows function as
  the timeline.
- Retention: Settings → "keep the trail of each run for" 30 / 90 (default) / 365 days / only while the run exists;
  swept by the retention job (jobs role). Deleting a run deletes its trail (cascade).
- A trail write can never abort a step: per-run advisory lock for `seq`, insert in a savepoint, errors logged and skipped.

## Bench rows (all pass; each run alone)
| Row | File |
|---|---|
| failure-rule-stops-with-outcome | `apps/web/src/bench/scenarios/rules-failure.bench.ts` |
| failure-rule-no-repair | `rules-failure.bench.ts` |
| check-rule-blocks-done | `rules-check.bench.ts` |
| check-rule-passes-done | `rules-check.bench.ts` |
| rules-signed-with-version | `rules-check.bench.ts` |
| recording-has-no-values | `recording.bench.ts` |
| recording-other-user-refused | `recording.bench.ts` |
| export-matches-log | `recording.bench.ts` |

## Fail-without-fix proofs (fix broken temporarily, bench run, fix restored, green again)
- failure-rule-stops-with-outcome / failure-rule-no-repair: `ruleStopFor` forced to undefined → both fail
  (`'needs_repair' !== 'done'`, "a clean end" / "ended by the rule: not needs_repair, not waiting_human"). The in-act hooks
  alone removed (top-of-loop check kept) → both still fail the same way, so the in-act hooks are needed.
  Brain event restored → "no brain sentence for a rule stop". `rec` moved after the end → "the result card counts the
  step that led to the stop".
- check-rule-blocks-done: `endCheck` call replaced by "go" → "a missing check never says done".
  check-rule-passes-done: verdict forced to fail → fails (expects done).
- rules-signed-with-version: `rules.json` dropped from `saveRules` → fails; `approveAndSign` older-draft branch disabled →
  "the old draft became a newer version"; signature check / catch removed in `inheritedRules` → "tampered rules are not
  carried on to the next version".
- recording-has-no-values: hook writes the typed text as target → "table must not hold the typed value"; hook names the
  value by its text with guard + DB CHECK off → "a value only as its name".
- recording-other-user-refused: RLS disabled on `run_trail` → "a direct select of A's trail gives B 0 rows. 5 !== 0";
  `trailRows` without the run check → "Missing expected rejection".
- export-matches-log: HTML rows reversed → cell compare fails; PDF drops the last row → line compare fails.
- Unit: note regex back to ASCII-only → "any script" test fails; REVOKE removed → grant test fails; retention regex
  unbounded → int overflow test fails; savepoint removed → "failed trail write is swallowed" fails.

## Gate (final, at 3d47c29 = the code head; later commits are this doc only)
- `pnpm typecheck` clean; `npx eslint` on every changed .ts/.tsx clean; `node apps/extension/build.mjs` OK.
- Every bench file run alone: 34 files, 339 rows, 0 failures (incl. the 8 new rows; `ext-build.bench.ts` once showed 1 row while an extension build ran beside it, 6/6 when rerun alone).
- Unit tests: 1551 pass, 1 fail (the known `unreachable.test.ts` host-client case below); packages + extension + simulator 473/473, apps/web 1078/1079.
- Known failures NOT from this lane (same on base `origin/lane/integ`):
  - `apps/web/src/app/(app)/unreachable.test.ts` "no source file links to a removed page" flags
    `apps/web/src/lib/browser/host-client.ts` (`/sessions/start` is the browser host's API path, a false positive).
  - `apps/browser-host/src/smoke.test.ts` is flaky in this container (passed once, then failed on base and on this lane;
    the lane does not touch `apps/browser-host`).
- Fixed from the base: `packages/shared/src/terms.test.ts` failed on base ("version" is a banned screen word in
  `SAVE_SUBAGENT_TERMS.updated`); the message now says "copy".
- UI screenshots (light, dark, 390px) of the rules editor, run trail and retention setting were taken against a scratch
  local Postgres and read; defects found (borderless fields, vanishing save message, raw action codes, no outcome
  distinction, bare primary button) were fixed and re-shot.

## Call sites touched in shared engine files
- `apps/web/src/lib/engine/loop.ts`: imports; `RunState.rules / ruleHit / checkLooks`; `load()` sets `rules`;
  `saveState` keeps `ruleEnd`; `rec()` writes a trail row; `handToHuman` writes a GATE row; new `endCheck` and
  `endIfRule` before `steps()`; `steps()` one rule check after the confirmed-step check and one `endCheck` call in the
  `if (!step)` branch; `runStep` catches `RuleStopError` / reads `st.ruleHit`; `execute()` and the heal `look` throw
  `RuleStopError`; `onSnapshot` ends by a rule before the new-page pause; `deps()` cache `fail` no-op on a rule hit.
- `apps/web/src/lib/engine/training.ts`: one trail row after `recordSavedStep` in `saveStep`.
- `packages/db/src/skills.ts`: optional `rules.json` (paths, parse, hash, blobs), `inheritedRules`, `approveAndSign`
  older-draft rewrite. `packages/db/src/reseed-skill.ts`: hash compares base files only.
- `packages/db/src/schema.ts`: `RunLoopState.ruleEnd`, `runTrail`, `UserSettings.trailRetentionDays`.
- `apps/web/src/lib/task-end.ts`: keeps a "Check failed" / rule-stop outcome. `apps/web/src/lib/run-view.ts`:
  `ruleEnd`, `checkMissing`. `apps/web/src/lib/jobs/retention.ts`: `deleteExpiredTrails`.
- `apps/web/src/app/(app)/runs/[id]/RunLive.tsx`: `router.refresh()` when the status changes.

## Files (53)
New: `packages/shared/src/skill-rules.ts`; `packages/db/src/trail.ts` (+test); `packages/db/migrations/0033_run_trail.sql`;
`apps/web/src/lib/engine/{skill-rules,rule-stop,check-rules,final-check,trail-hook}.ts` (+tests);
`apps/web/src/lib/{save-rules,run-trail,trail-export}.ts` (+tests), `skill-change.test.ts`, `jobs/trail-retention.test.ts`;
`apps/web/src/app/(app)/skills/[subagentId]/{RulesEditor.tsx,rules-actions.ts,rules.css}`;
`apps/web/src/app/(app)/runs/[id]/RunTrail.tsx`; `apps/web/src/app/(app)/settings/{TrailRetention.tsx,trail-actions.ts}`;
`apps/web/src/app/api/runs/[id]/trail/route.ts`; benches `rules-failure`, `rules-check`, `recording`.
Changed: see "Call sites" above, plus `terms.ts` (SKILL_RULES_TERMS, TRAIL_TERMS, RUN_CARD_TERMS.ruleStop), the skill,
run and settings pages, `skill-pages.ts`, `skill-change.ts`, `run-card.ts` (+test), `run.css`, journal, db index,
`docs/log/DECISIONS_LOG.md`, `docs/log/SHORTCUTS.md`.

## Decisions (docs/log/DECISIONS_LOG.md; the task named docs/DECISIONS_LOG.md, the repo's log is docs/log/)
- D-rules-1 rules.json inside the signed version; inheritance; older draft re-written with live rules.
- D-rules-2 R3-safe matching (label + role + state, hash for unkept text), value-like rule text refused, no word lists.
- D-rules-3 failure rule ends as `done` with the owner's outcome; no repair, no brain sentence.
- D-rules-4 failed check ends as `failed`; final-check hook for lane/quality.
- D-rules-5 `run_trail` table, migration 0033, retention setting, no screenshots until masking lands.

## Open items
1. Push `lane/rules` (blocked by this session's permissions).
2. lane/quality: plug its Opus final check into `final-check.ts` and masked step shots into `run_trail.shot_key`
   (SHORTCUTS 353, 354).
3. Drizzle journal: 0033 is idx 24 with `when` 1797000000000; a later 0024..0032 from another lane must get a larger
   `when` or drizzle skips it on a database that already has 0033.
4. The advisory lock on trail `seq` is not provable on PGlite (single session); needs a real-Postgres test.
5. LOW, not fixed: no proof row for the resolver-cache no-op on a rule hit (bench world has no cache rows); hash match for
   unkept text is exact-case whole-line (documented in the editor note); a check whose text shares one text node with a
   value-like number cannot match (the snapshot drops value-like text by design).
6. Shortcuts 322-326 (docs/log/SHORTCUTS.md).
