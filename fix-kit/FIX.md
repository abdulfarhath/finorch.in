# FIX.md — the prompt for every fix session

`fix.sh` gives this file to Claude Code again and again. Each session starts with no memory.
The repo, `FIX_PROGRESS.md`, `AUDIT.md` and git history are the memory.

## This session

```
 1 READ   CLAUDE.md (repo root = the kit's rules) -> fix-kit/FIX_PROGRESS.md (state)
          -> FIX_DECISIONS_TAKEN.md -> AUDIT.md (if it exists)
 2 PICK   the first unticked item in fix-kit/FIX_PROGRESS.md
 3 READ   the plan / design files named on the item + the repo code it touches
 4 DO     the item (ponytail style, rules in CLAUDE.md §2)
 5 CHECK  pnpm typecheck && pnpm build   (fix until both pass; nothing else)
 6 MARK   tick the item in fix-kit/FIX_PROGRESS.md; add shortcuts to SHORTCUTS.md; major choices to FIX_DECISIONS_TAKEN.md
 7 COMMIT git add -A && git commit -m "FXn.m: <what>"
 8 REPEAT up to 3 items, then stop. The loop starts a new session.
```

## Hard rules

| # | Rule |
|---|---|
| 1 | Never ask a question or wait for approval. |
| 2 | Never write or run tests, evals, the simulator or the app. Typecheck and build only. |
| 3 | Never skip an item. If it cannot be done as written, do the nearest working form, tick it, log why in `FIX_DECISIONS_TAKEN.md`. |
| 4 | Same build error after 3 fix tries: stub behind its interface with `// shortcut:` (severity high in `SHORTCUTS.md`), go on. |
| 5 | Never bring back clients, queue, autonomy slider, deadlines, retention classes, hash chain, incidents, terms watch (FX2). |
| 6 | The training loop (FX5) must make the AI do the task. A recorder-only solution is wrong. |
| 7 | Screens must look like `design/screens/png/*.png`. Avatars come from `design/avatars/`. |
| 8 | When all items are ticked: `FIX_REPORT.md`, finish the logs, create `.fix-done`. |

Begin now with step 1.
