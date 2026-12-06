# HANDOFF — Orchesh (for the next Claude session, account `cvcfo`)

> **Update 2026-11-21, later session (`cvcfo`): round 3 is finished, tested and merged into `master`.**
> The "State at handoff" and "Next steps" sections below are history. Current state: `docs/STATUS.md`.
> What the owner must do now: `OWNER_TODO.md`, section "After testing round 3".
> Test users made for the browser tests (`e2e-user2…7-…@example.invalid`) are throwaway; their passwords are in no file in the repo.
> A full browser walk takes about 15 minutes; run with `E2E_HEADLESS=1` when the desktop is in use. The progress pane is the mod `orchesh-progress`.

Written 2026-11-21 ~19:00 IST by the `cfarhath` session because its weekly limit was near. Read this first,
then `docs/STATUS.md`, `BUILD_REPORT.md`, `DECISIONS_TAKEN.md` (A-57…A-75 are today's), `SHORTCUTS.md`.

## The owner's ask

"Test everything, fix everything on your own and give me the final product." The owner wants to **see** progress:
keep `docs/progress.json` and `docs/e2e-log.txt` current (a pane in the old session read them; a new session can
rebuild that pane with the `plugin-authoring` skill, mod name `orchesh-progress`, if the owner asks).
Style the owner likes: short answers, plain words, act without asking where a sensible default exists.

## Rules that still apply

- Kit `CLAUDE.md` §3 (R1–R16) always. §1 "build mode" (no tests, no questions) was for the build; the owner has
  since said "you may run it" and "test everything". Running the app, simulator, evals and the Playwright e2e is allowed.
- Never: deploy, push, emails, government portals, real PAN/Aadhaar/GSTIN, paid AI calls in tests.
- The demo user `demo@example.invalid` / `orchesh-demo-dev` belongs to the owner (has their Anthropic key — they
  were told to rotate it because it once reached a server log). Tests use `e2e-user2-…@example.invalid` (see
  scratchpad scripts below) or a fresh throwaway `@example.invalid` user.
- Commit after each merged chunk, never push. Keep `SHORTCUTS.md` rows == `// shortcut:` comments
  (check: `grep -rn 'shortcut:' apps packages infra --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=.next --exclude-dir=cdk.out | wc -l`).

## Local stack (all on this laptop)

| Thing | How |
|---|---|
| Postgres 17 | `docker compose up -d` (host port **5433**, `PG_PORT` in `.env`; 5432 is VCFO's) |
| App | `pnpm dev` → http://localhost:**3100** (3000 is taken). Engine/ws code needs a restart; routes hot-reload |
| Simulator | `pnpm sim` → http://localhost:4000 (`sim_user` / `Sim@12345`, captcha `7XK2QF`, OTP/EVC `123456`) |
| Extension | `pnpm --filter @orchesh/extension build` → `apps/extension/dist`, ID `ikipgmjacgckljmcoliadommhphpanad` (set in `.env` `EXTENSION_ORIGIN`). After a rebuild the owner reloads it in `chrome://extensions` |
| Evals | `pnpm evals` (dry) |
| Seed check | `pnpm --filter @orchesh/simulator run sigs` |
| Real-browser e2e | `pnpm --filter @orchesh/simulator e2e -- <scenario> [client]` with `E2E_EMAIL` / `E2E_PASSWORD` (README §12, A-74). Headed Chromium + real extension, side panel over CDP |

Scratch test helpers from the old session (may be gone after a reboot):
`/tmp/claude-1000/-home-farhath-Documents-orchesh/c67f2126-6b20-43fb-ba17-72ca98ef85b4/scratchpad/e2e/` (fake
extension, `d/setup-u2.ts` creates the second test user, `d/engine.sh` + `myserver.ts` run a private engine on :3199)
and `.../scratchpad/pw/`. The e2e suite in the repo replaces most of them.

## State at handoff

Last commit: `773428f` (real-browser test fixes). Everything before it is done and verified:
all 49 build items, round 1–2 gap work, a 6-flow real-browser test that passed (see `docs/e2e-log.txt`).

**Round 3 was stopped mid-work at the account switch.** Account deletion is done and committed on `master`.
The other three areas are committed **unverified** on branch `round3-wip` (one WIP commit on top of `master`).
`pnpm typecheck` passed on that tree; lint, evals, sigs, migration 0007 and the e2e were NOT run on it.

| Area | Files on `round3-wip` | Last known state (from the stopped agents) |
|---|---|---|
| Engine: drift run stays paused with "skill needs repair"; steps in recipe order; no pause on empty pages; readable receipt (next page's static set after Continue); durable run state — used JWT `jti`s, loop state, static-hash counts in DB (SHORTCUTS 49, 50, 55, 58) | `apps/web/src/lib/engine/{loop,pages}.ts`, `lib/ws/{gateway,jwt}.ts`, `packages/db/src/{runs,schema,index}.ts`, `packages/db/migrations/0007_durable_run_state.sql` + `meta/0007_snapshot.json` + `_journal.json`, `apps/web/src/app/(app)/runs/[id]/page.tsx` | Was testing on a private engine: "autofill path ends in the repair pause and stays paused across two Resumes". Migration 0007 not yet applied to the dev DB (check `drizzle.__drizzle_migrations`). Restart + receipt + jti-after-restart tests not confirmed |
| Extension: Teach section in the side panel (new `src/teach-ui.ts`); receipt only on the result page; panel copy / tick matching; ARIA comboboxes (row 21); iframes (row 15) | `apps/extension/src/{background,gate-ui,messages,sidepanel,teach-ui}.ts`, `src/page/{execute,recorder,snapshot}.ts`, `static/sidepanel.html`, `apps/extension/package.json`, `packages/snapshot/src/{core,dom}.ts` | Last note: "granted at install now, so remove the Allow-click step" — **check** it did not widen host permissions in the manifest beyond allowlisted sites (docs/11 T8); `static/manifest.json` showed no diff at the stop. Page signatures must still match (`sigs`) |
| Seed skill: promoters 2+, per-person binds, profile fields for every required field, DSC/EVC `when`, Aadhaar + GSK gate pages | `packages/db/seed/reg01/*`, `packages/db/src/{seed,reseed-skill}.ts`, `packages/db/package.json`, `packages/shared/src/{canary,client-fields,schemas,skill-files,index}.ts`, `apps/web/src/lib/clients.ts`, `apps/simulator/src/{clients,pages,server,sigs,autofill}.ts`, `apps/simulator/src/e2e/{lib,run}.ts`, `apps/simulator/package.json`, `pnpm-lock.yaml` | Was at its final gates (typecheck, lint, evals, sigs, autofill run on a simulator copy :4010, now stopped). Not run: reseed for e2e-user2 |

Start: `git checkout round3-wip`, then `pnpm install`, `pnpm lint`, `pnpm evals`, start a simulator copy and run
`sigs`, `pnpm db:migrate`, restart app + simulator, run the e2e. Fix per area, then merge into `master`.

## Next steps, in order

1. Finish / verify the three areas on `round3-wip` above, then merge into `master`. Run `pnpm db:migrate` (0007), restart app + simulator,
   rebuild the extension (tell the owner to reload it).
2. Merge ledgers: close SHORTCUTS 15, 21, 49, 50, 55, 58, 82–86 as done; add DECISIONS rows for the engine state,
   extension panel/iframes/combobox, seed skill. Recount rows vs comments.
3. Reseed the skill for test user e2e-user2 with `reseed-skill.ts`; ask the owner before writing a new version
   for the demo user (they approve it in the UI, R8).
4. Run the full real-browser e2e again (all scenarios, several clients, incl. `fill_all_review` now that the seed
   covers every field). Fix what fails. Keep `docs/e2e-log.txt` and the progress file current.
5. Update `BUILD_REPORT.md` (risks now tested; what remains), `docs/STATUS.md`, `README.md` if commands changed.
   Commit. Give the owner a short final report: what works, what was fixed, what is still untested, what they must do.

## Open owner decisions (do not decide silently)

- Account deletion deletes chats, messages and deadlines at once although docs/11 lists them as run_logs (2 years);
  sessions are deleted (no separate CERT-In sign-in log exists). Owner to confirm.
- A run does not pause until screenshots are allowed (A-59); it prompts and records the miss. Owner may want a hard pause.
- Keyword router 0-token rate sits exactly at the 60 % gate (18/30); route set needs 20 more cases (SHORTCUTS 111).

## Known still-open items (after round 3)

Real-portal anything (gov automation stays off, R11), cloud deploy (CDK written, not deployed), the Allow button's
native permission prompt and the real Alt+Shift+O key cannot be automated, T3 AI tier inside a run not exercised,
Teach end-to-end needs an API key (fails closed today), mail sender never sent a real mail.
