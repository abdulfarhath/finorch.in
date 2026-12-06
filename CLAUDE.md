# CLAUDE.md — FINORCH (was Orchesh) FIX kit (read first)

Product name on screen: **FINORCH** (F-23). Final logo: `docs/design/logo/final/` — never redesign it. Read `TASTE.md` before any UI work.

You are fixing an existing Orchesh repo that was built from an older plan (v2.1) that went
wrong. Your job: change the repo to match **this kit**. Start with `fix-kit/FIX.md` (the loop).

**Paths:** the kit sits in the repo at `fix-kit/`. Every kit path below is relative to `fix-kit/`
(for example `plan/PLAN.md` = `docs/product/PLAN.md`). Files you write (`AUDIT.md`,
`docs/log/DECISIONS_LOG.md`, `docs/log/SHORTCUTS.md`, `FIX_REPORT.md`, `.fix-done`) go at the repo root.
You tick boxes in `fix-kit/FIX_PROGRESS.md`. The old build's `BUILD.md`, `PROGRESS.md`, `build.sh`
and old `CLAUDE.md` were moved to `fix-kit/reference/old-build/`: history only.

## 1. Read in this order

| # | File | Why |
|---|---|---|
| 1 | `WHAT_WENT_WRONG.md` | What the first build got wrong |
| 2 | `DECISIONS.md` | Binding decisions F-01…F-21 |
| 3 | `plan/PLAN.md` | The fixed product plan |
| 4 | `plan/TRAINING_LOOP.md` | The core feature: AI does a new task and saves steps |
| 5 | `plan/DATA_MODEL.md` | Tables to drop, add, change |
| 6 | `plan/UI.md` + `design/DESIGN.md` | How to build the screens (old `design/screens/` are superseded, F-21) |
| 7 | `plan/TEMPLATES.md` | The 17 answer templates |
| 8 | `prompts/` | Runtime prompts and schemas (use as they are) |
| 9 | `FIX_PROGRESS.md` | The checklist you tick |

`reference/` = the old build kit and the original plan v1.3, for background only.
Priority if files disagree: `DECISIONS.md` > `packages/shared/src/enums.ts` (for enum values) > `plan/*` > `design/` > repo code > `reference/`.

## 2. Build mode

| # | Rule |
|---|---|
| B1 | No questions, no approvals. The owner is not present. Decide and go on. |
| B2 | Major choices (architecture, data model, dependency, privacy, a user-visible feature, or an item only partly done): one row in `docs/log/DECISIONS_LOG.md` (decision, why, other options, how to undo). |
| B3 | No tests. Do not write or run tests, evals, the simulator or the app. "Done" = `pnpm typecheck && pnpm build` pass. |
| B4 | Ponytail style: the minimum code that works. Mark each shortcut `// shortcut: <what> — upgrade: <how>` and add a row to `docs/log/SHORTCUTS.md`. |
| B5 | Never cut: input validation at trust boundaries, privacy rules (R2, R3), gates (R4), RLS, data-loss handling, accessibility. |
| B6 | Do not rebuild what works and is in the plan (DECISIONS F-20). Change code only where a FX item says so. |
| B7 | No real personal data. No deploy, push, publish, emails, calls to government portals, paid calls. |
| B8 | Tick each FX item in `FIX_PROGRESS.md` when done and commit (`FXn.m: <what>`). |
| B9 | Do not build v2 items (`plan/PLAN.md` §7). Do not bring back anything removed in FX2. |

## 3. Product rules (keep them true in code)

See `plan/PLAN.md` §5, R1–R12. The two most important:

| Rule | Meaning |
|---|---|
| R2 + R3 | The AI never sees or types a real value. It names `session.x`; code types it. |
| R4 | Login, captcha, OTP, Aadhaar, DSC, EVC, payment and final submit are always the user's. |

## 4. The one feature to get right

```
 order with no saved subagent -> allowed-site check -> learning starts at once (no teach card)
   -> AI opens the site in the user's tab and DOES the steps (explorer loop)
   -> each working step is SAVED at once
   -> your turn (login, OTP, ...): user acts; stuck: user does one step, it is saved
   -> end: result card with a name field and [Save] (saved and signed in one click)
   -> next time: [Run] on the saved subagent, or the same order
```

The user must NOT have to do the whole task by hand. "i will show you" and "upload a guide" are no
longer on screen (DECISIONS F-21). UI words: FINORCH / agent / subagent / helper; code names stay
`orchestrator` / `agent` / `subagent`.

## 5. End

When every box in `FIX_PROGRESS.md` is ticked: write `FIX_REPORT.md`, finish
`docs/log/DECISIONS_LOG.md` and `docs/log/SHORTCUTS.md`, create `.fix-done`, commit, stop.
