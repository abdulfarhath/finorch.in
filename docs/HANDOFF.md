# HANDOFF — Orchesh (for the next Claude session, account `cvcfo`)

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

**Round 3 was in flight — four agents, uncommitted work in the tree (`git status`):**

| Work | Files | State at handoff |
|---|---|---|
| Account deletion keeps evidence + audit for their retention (tombstone user) | `apps/web/src/lib/account.ts`, `settings/security/DeleteAccount.tsx`, `lib/jobs/retention.ts` | **Done and tested**, not committed. A-66 already updated |
| Engine: drift run stays paused with "skill needs repair"; steps ordered by recipe position; no pause on pages with nothing to fill; receipt keeps ARN readable (send the next page's static set after Continue); durable run state — used JWT `jti`s, loop state, static-hash counts in DB (SHORTCUTS 49, 50, 55, 58) | `apps/web/src/lib/engine/**`, `lib/ws/**`, `packages/db/src/{runs,autonomy,schema,index}.ts`, `packages/db/migrations/0007_durable_run_state.sql` + meta | **In progress** |
| Extension: Teach section in side panel (Stop reachable); receipt captured only on the result page, evidence step ids not lagging; panel "fields filled" copy and tick matching reuse the resolver's T2 match; ARIA comboboxes (row 21); iframes (row 15) | `apps/extension/**`, `packages/snapshot/**` | **In progress** |
| Seed skill: promoters 2+ (row 82), per-person binds (83), profile fields for every required field (84), DSC/EVC `when` (85), Aadhaar + GSK gate pages in simulator and recipe (86); `packages/db/src/reseed-skill.ts` writes a NEW skill version for a user (dev only) | `packages/db/seed/**`, `packages/db/src/{seed,deadlines,reseed-skill}.ts`, `packages/shared/src/{canary,client-fields,skill-files}.ts`, `apps/simulator/**`, maybe `apps/web/src/app/(app)/clients/**` | **In progress** |

If the agents did not finish: read `git diff` per area, finish or revert that area, then
`pnpm typecheck && pnpm lint && pnpm evals` and the sigs check. Delete stray `apps/simulator/.q.mjs` if still there.

## Next steps, in order

1. Finish / verify the three in-progress areas above. Run `pnpm db:migrate` (0007), restart app + simulator,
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
