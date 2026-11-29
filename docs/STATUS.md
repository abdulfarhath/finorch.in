# STATUS — Orchesh

Updated: 2026-11-21 (after testing round 3)

## In progress: avatar and naming refactor (30 Nov 2026)

The military names commander / officer / soldier are being replaced by Orchesh / agent / subagent / helper, along with new mascot avatars. Start at `docs/avatar-refactor/HANDOFF.md`. No code has changed yet.

## Where it stands

| Item | State |
|---|---|
| Branch | `master`, round 3 merged (`round3-wip` kept as a pointer). Local only (never pushed) |
| Build | All 49 `PROGRESS.md` items (B0.1–B9.4) built. Testing rounds 1–3 fixed defects and closed gaps on top |
| Runs on this laptop | Yes: Postgres (port 5433), app (port 3100), simulator (port 4000), extension loaded in Chrome |
| Database | Migrations 0000–0007 applied to the dev database |
| Ledgers | 83 decisions (A-01–A-83). 91 shortcuts: 0 high, 32 medium, 59 low |
| Deploy | Nothing deployed. CDK (`infra/`) is written only |
| Gov automation | Off (`ORCHESH_GOV_AUTOMATION=off`), needs a written legal opinion first |

## What round 3 added

| Area | What changed | Source |
|---|---|---|
| Run engine | Run state is kept in Postgres. After a restart a run token cannot be used twice, a pause is not asked twice and an action is not sent twice | A-77, migration 0007 |
| Run engine | The run follows the recipe's conditions for each client (which promoters, DSC or EVC, radio options) | A-83 |
| Run engine | A changed portal page pauses the run with "Skill needs repair" | A-76 |
| Extension | Side panel has a Teach section (recording state, step count, Stop) | A-78 |
| Extension | Custom dropdowns (ARIA) and same-origin iframes work | A-79, A-80 |
| Seed skill | Fills every required non-gate field for up to 3 promoters. Aadhaar and GSK pages are gates for the human | A-81 |
| Dev tool | `reseed-skill` writes the seed files as a new draft skill version | A-82 |
| Account deletion | Evidence, audit and run logs are kept until their retention period ends | A-66 |

## What was tested, and how

| Check | Result |
|---|---|
| `pnpm typecheck`, `pnpm lint` | Pass on this tree |
| `pnpm evals` (dry run, no AI call) | Pass |
| `pnpm --filter @orchesh/simulator run sigs` | Pass: 146 steps, 13 gates, 25 page states |
| Browser test before round 3 (Playwright, real extension, simulator) | 6 flows passed: pair, Prepare + check, autofill, evidence, Teach recording, robustness. Log: `docs/e2e-log.txt` up to 18:42 |
| Browser test, round 3: Prepare + check, clients 1–3 | Pass. Client 1: 30 of 30 checks. Clients 2 and 3: 30 of 30 each. Runs reached Done; the sheet listed only that client's fields (45, 60, 71 rows) |
| Browser test, round 3: autofill, clients 1–3, review stop, portal drift | Pass. Clients 1–3 at Fill and pause: 26 of 26 each (one client 1 fail was the test tool). Client 3 with the review stop: 29 of 29. Portal drift: 20 of 20 (paused on the first changed page, level dropped once, no AI call). Client 2 without uploaded documents: the 5 upload steps went to "Missing data" hand-overs, as they should |
| Browser test, round 3: app restart mid-run, lost action, token reuse, repair pause | Pass, on a private engine: 25 of 25. Restart mid-run: 92 actions for 92 steps, none twice. Action lost at restart: handed to the human once, never sent again. Used token: refused after restart. Repair pause: held across Resume and restart. AI turn count across restart: checked by reading the code only |
| Browser test, round 3: pairing, evidence, Teach, Raise, documents, Copy buttons | Pass: pairing, Teach panel (stops cleanly without an AI key), Raise (3 and 10 clean runs), documents, evidence (masked screenshots and receipt saved), Copy buttons. Evidence run 27 of 30 before the sheet-tick fix; the same checks pass 30 of 30 after it |

Every test used the simulator and synthetic (canary) clients. No test made a paid AI call.

## Still untested

| Item | Why |
|---|---|
| Any real portal | Gov automation stays off (R11) |
| Cloud deploy | CDK and Dockerfile are written, never deployed |
| Chrome's own permission prompt for **Allow**, and the real Alt+Shift+O key | Automation cannot press them; the test grants access another way |
| The AI step (T3) inside a run | No paid AI call in tests |
| Teach from recording to an approved skill | Needs an API key; without one it stops with a clear message |
| Mail sender | Never sent a real mail |

## Next steps, in order

1. Owner: do the "After testing round 3" items in `OWNER_TODO.md` (restart, reload the extension, approve the new skill version, rotate the API key, three decisions).
4. Owner: the outside items in `OWNER_TODO.md` (legal opinion, AWS account, pen test).

## Recommended refactors

| Refactor | Source |
|---|---|
| Hold the run until screenshots are allowed (open owner decision) | SHORTCUTS 29, A-59 |
| More than one app process: reach the process that holds the run's socket | SHORTCUTS 50, 70 |
| Auth off the BYPASSRLS jobs pool | A-29, A-36 |
| Pin peers so one `drizzle-orm` copy resolves | A-25 |
| Read iframes on other allowed hosts | SHORTCUTS 115 |
| Pause for repair only when the step's target is missing, not on any extra control | SHORTCUTS 116 |
| Handle a page the recipe visits twice (second login on the same page) | SHORTCUTS 112 |
| More than 3 promoters; one photo per person | SHORTCUTS 117, 118, 121 |
| Keyword router: 20 more test cases, wider word list | SHORTCUTS 110, 111 |
