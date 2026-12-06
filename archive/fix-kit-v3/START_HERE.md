# START_HERE.md — Orchesh fix kit (for the owner)

This kit fixes the repo that was built on your other account. It gives Claude Code the plan,
the design, the avatars and the screens as files, because that account cannot open the
claude.ai design artifacts.

## 1. How to run it

```
 your Orchesh repo (already built)
   |
   |  1. copy orchesh-fix-kit.zip into the repo root
   |  2. unzip orchesh-fix-kit.zip          -> creates ./fix-kit
   |  3. bash fix-kit/fix.sh               (stop any time: touch .fix-stop)
   v
 fix.sh (first time): moves old CLAUDE.md / BUILD.md / PROGRESS.md / build.sh
                      to fix-kit/reference/old-build, puts the fix rules in CLAUDE.md
   |
   v
 loop: Claude Code session -> next item in fix-kit/FIX_PROGRESS.md -> code
       -> typecheck + build -> tick -> commit -> next (3 items per session)
   |
   v
 FIX_REPORT.md + .fix-done
```

| Need | Detail |
|---|---|
| Machine | A throwaway VM / container / dev box with no secrets (permission prompts are off) |
| Tools | git, Node 22+, pnpm, Docker, Claude Code CLI (logged in) |
| Time | About 15–25 sessions for 40 items |

## 2. What it changes

| # | Change |
|---|---|
| 1 | **Training:** for a new task the AI opens the site in your browser and does the steps; each working step is saved; you do only gates (and one step if the AI is stuck) |
| 2 | **No clients:** clients, consent, queue, deadlines removed; data lives in **sessions** (files + values, stored, reusable) |
| 3 | **Look:** your Hallmark home screen style + commander / officer / soldier avatars on every screen |
| 4 | **Names:** commander / officer / soldier in the UI |
| 5 | **17 answer templates** back |
| 6 | **Removed:** autonomy slider, retention classes, hash chain, incidents, terms watch, device page, usage charts |

## 3. What is inside

| Path | What |
|---|---|
| `CLAUDE.md`, `FIX.md`, `fix.sh` | Builder rules, session prompt, loop |
| `DECISIONS.md` | Your 20 final decisions (F-01…F-20) |
| `WHAT_WENT_WRONG.md` | The 8 mistakes, so they are not repeated |
| `FIX_PROGRESS.md` | 40 fix items in order |
| `plan/` | Fixed plan, training loop, data model, UI rules, 17 templates |
| `prompts/` | Runtime prompts (new: `explorer.md`, `recipe-tidy.md`, `commander.md`) + schemas |
| `packages/shared/src/` | New `enums.ts` and `terms.ts` |
| `design/` | Hallmark CSS, 61 avatars + generator, 24 screens (HTML + PNG), your Lumen design system |
| `reference/` | Old build kit + your original plan v1.3 (background only) |

## 4. After it finishes

| # | Do |
|---|---|
| 1 | Read `FIX_REPORT.md`, then `FIX_DECISIONS_TAKEN.md`, then `SHORTCUTS.md` |
| 2 | Run the app (README), add your API key, install the extension (unpacked) |
| 3 | Test the training flow first: `plan/TRAINING_LOOP.md` §8, checks A1–A8 |
| 4 | To let the AI fill government portals: set `ORCHESH_GOV_AUTOMATION=fill` (gates and submit stay yours). Default `off` = copy buttons only. |
