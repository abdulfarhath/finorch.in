# 16 — Autonomous build

## 1. Loop

```
 build.sh
   └─ loop (max 80 sessions)
        └─ claude -p BUILD.md  (fresh context each time, no permission prompts)
             1 read CLAUDE.md, PROGRESS.md, DECISIONS_TAKEN.md
             2 pick first open item
             3 read docs + code for the item
             4 build (ponytail-build skill)
             5 pnpm typecheck && pnpm build
             6 tick item · SHORTCUTS.md · DECISIONS_TAKEN.md
             7 git commit
             8 next item, up to 4 items per session
   stops when: all items ticked + BUILD_REPORT.md, or .build-stop, or
               3 sessions in a row finish no item
```

## 2. Why it is built this way

| Choice | Reason |
|---|---|
| Fresh session per loop turn | Long builds overflow one context. State lives in the repo, not in memory. |
| `PROGRESS.md` checklist | One clear next action; any session can continue |
| One small item at a time | Small changes compile; errors stay local |
| Typecheck + build as the only check | Owner instruction: no tests. Still stops broken code piling up. |
| Decisions file | Owner sees every major choice and how to undo it |
| Shortcut ledger | Owner knows where to test and refactor first |
| Stuck detector | No endless token burn |

## 3. Memory files

| File | Written by | Read by |
|---|---|---|
| `PROGRESS.md` | Builder (ticks) | Every session, `build.sh` |
| `DECISIONS_TAKEN.md` | Planner (A-01…A-13) + builder | Every session, owner |
| `SHORTCUTS.md` | Builder | Owner |
| `BUILD_REPORT.md` | Builder, at the end | Owner |
| `.build-logs/` | `build.sh` | Owner, when a session fails |
| git history | Builder (one commit per item) | Owner |

## 4. Safety

| Risk | Control |
|---|---|
| Permission prompts are off | Run in a throwaway VM/container with no secrets (`OWNER_TODO.md`) |
| Push, publish, deploy, AWS CLI | Denied in `.claude/settings.json`; forbidden in `BUILD.md` |
| Real personal data | Canary values only |
| Calls to government portals | Forbidden; simulator pages are synthetic |
| Token spend | `MAX_SESSIONS`, stuck detector, `touch .build-stop` |
