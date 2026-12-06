---
name: ponytail-build
description: Build one PROGRESS.md item with the minimum code that works, without questions, tests or approvals. Use for every build item in this repo.
---

# Ponytail build (lazy, not negligent)

## Ladder — stop at the first step that holds

| Step | Question | If yes |
|---|---|---|
| 1 | Is this needed for the v1 item I am building? | If no: skip it |
| 2 | Is it already in the repo? | Reuse |
| 3 | Standard library / platform feature? | Use it |
| 4 | Installed dependency? | Use it |
| 5 | A few lines? | Write them |
| 6 | Otherwise | Minimum that works |

## Always

| Do | Detail |
|---|---|
| Read first | The docs section on the item and the code it touches |
| Validate at trust boundaries | zod on API input, WebSocket and extension messages, AI output |
| Keep R1–R16 | Even when it costs more lines |
| Handle data loss | Transactions; idempotent steps; resume |
| Keep it accessible | Labels, focus order, keyboard, state = icon + word + colour |
| Mark shortcuts | `// shortcut: <what> — upgrade: <how>` + one row in `docs/log/SHORTCUTS.md` |
| Finish | `pnpm typecheck && pnpm build` pass → tick the item → commit |

## Never

| Do not | Reason |
|---|---|
| Ask a question or wait | Owner is absent (decide; log major choices with the `log-decision` skill) |
| Write or run tests, evals, simulator, app | Owner tests after the build |
| Add abstractions, options or files "for later" | Not needed now |
| Build v2 features | Out of scope |
| Use real personal data, deploy, publish, push | Safety |

## End each item with a 3-line note in the commit body

```
built: <what exists now>
skipped: <what was left out on purpose>
risk: <what the owner should test first>
```
