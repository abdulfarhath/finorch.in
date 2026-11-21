# STATUS — Orchesh

Updated: 2026-11-21

## Where it stands

| Item | State |
|---|---|
| Branch | `master`, local only (never pushed) |
| Work in progress | Branch `round3-wip` (unverified); read `docs/HANDOFF.md` |
| Build | All 49 `PROGRESS.md` items (B0.1–B9.4) built and committed |
| Checks that pass | `pnpm typecheck`, `pnpm build`, `pnpm lint` |
| Runtime | Running locally and tested in a real browser (6 flows pass); see `docs/HANDOFF.md` and `docs/e2e-log.txt` |
| Deploy | Nothing deployed. CDK (`infra/`) is written only |
| Gov automation | Off (`ORCHESH_GOV_AUTOMATION=off`), needs a written legal opinion first |

The build ran in open Claude sessions. The `build.sh` loop was removed on 2026-11-21.

## Work in progress

None. The next step is the first run on a laptop.

## Next steps, in order

1. Follow `README.md` steps 1–11 (env, Postgres, migrate, seed, `pnpm dev`, extension, pairing, API key, simulator).
2. Test the top 10 risks in `BUILD_REPORT.md`. Start with risk 3 (the custom server boots), then 1 (no value reaches the AI) and 2 (gates block every action).
3. Do the owner-only items in `OWNER_TODO.md` (legal opinion, AWS account, pen test).

## Static checks done after the build (no code was run)

| Risk | Result |
|---|---|
| 5: second `drizzle-orm` copy | Confirmed. `packages/db` and `apps/web` resolve two peer variants of 0.45.4. Web code imports operators from `@orchesh/db` only (A-25, A-36); `apps/web` keeps the dependency for the better-auth adapter. Still needs a runtime check. |
| 9: a table without RLS | Every migration that creates a table (0000, 0002, 0003, 0005) is followed by `SELECT orchesh_secure_tables();`. 34 tables. Still needs a check on a live database. |

## Recommended refactors after testing

| Refactor | Source |
|---|---|
| Evidence capture without a toolbar click (the one high-severity shortcut) | SHORTCUTS 29 |
| Move loop state, JWT `jti`s and the socket map out of process memory | SHORTCUTS 49, 50, 55, 58 |
| Auth off the BYPASSRLS jobs pool | A-29, A-36 |
| Retention keeps the audit chain valid and honours legal hold on child rows | SHORTCUTS 97, 98 |
| Compute seed page signatures with the snapshot code, not by hand | A-52 |
| Pin peers so one `drizzle-orm` copy resolves | A-25 |
