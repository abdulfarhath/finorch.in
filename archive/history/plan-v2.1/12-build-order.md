# 12 — Build order (v2.1, autonomous)

The items live in `PROGRESS.md`. This doc adds the detail the builder needs per phase.
There are no spikes, gates, tests or approvals in the build. "Built" = typecheck + build pass.

## 1. Order and dependencies

```
 B0 repo ─► B1 database ─► B2 core packages ─► B3 web base ─► B4 run engine
                                                   │              │
                                                   └──────► B5 extension ◄┘
                                                              │
                              B6 skills + teach ◄─────────────┘
                                   │
                              B7 orchestrator + pages
                                   │
                              B8 simulator, eval runner, seed skill
                                   │
                              B9 jobs, infra code, README, final sweep
```

## 2. Phase notes

| Phase | Build | Read | Notes for the builder |
|---|---|---|---|
| B0 | Monorepo, compose, canary values, enum generator | CLAUDE.md §6, docs/02 §6 | Pin versions. `canary.ts` holds every fake value used anywhere. |
| B1 | Schema, RLS, seed | docs/10 | Every table has RLS. Seed uses canaries only. |
| B2 | shared, vault, ai-proxy, snapshot, resolver | docs/03, 04, 06, 07 | `snapshot` and `resolver` are pure TS with no DOM or network imports at the core, so the extension and server share them. |
| B3 | Layout, auth, settings, clients, audit | docs/09, 10, 11 | Dark theme default. API key shows last 4 only. |
| B4 | Tasks, runs, WebSocket, loop, swap-in, evidence, gov switch | docs/02 §3–4, 04, 06 | Code owns the loop (R4). Value goes to the extension once, TTL 30 s, never logged. |
| B5 | MV3 extension | docs/02 §1, 03, 11 §2 | Minimum permissions. No values in extension storage. All state on the server. |
| B6 | Skill files, teach, change flow, slider | docs/05, 06 §6 | Recipe writer output must pass the checker before the user sees it. |
| B7 | Chat, cards, queue, review, agents, usage, legality, panel | docs/09, 07, 11 §4 | Routing: keywords/examples first (0 tokens). |
| B8 | Simulator, eval runner, seed skill | docs/08 | Build only. Do not run. Simulator pages are synthetic (A-02). |
| B9 | Jobs, CDK, Dockerfile, README, report | docs/02, 13 | Write CDK; never deploy. |

## 3. Definition of built (per item)

| Check | Required |
|---|---|
| Code for the item exists and is reachable (route, page, command, message handler) | Yes |
| `pnpm typecheck && pnpm build` pass | Yes |
| R1–R16 still true in the touched code | Yes |
| Shortcuts marked and in `SHORTCUTS.md` | Yes |
| Tests, eval runs, manual checks | **No** |

## 4. If something cannot be built as written

| Case | Action |
|---|---|
| A library does not fit | Use another permissive one (R12) → `log-decision` |
| Build error survives 3 fixes | Stub behind the interface with `// shortcut:` (severity high) → move on |
| Docs contradict | Priority order in CLAUDE.md §4 → `log-decision` |
| Item needs a secret or service | Read from env, add to `.env.example`, use the local provider |

## 5. v2 backlog (do not build)

| # | Item |
|---|---|
| V1 | Cloud browser via `BrowserProvider` (Steel Mumbai / Cloudflare Browser Run) |
| V2 | Tier 0 api-anything (read-only, `--local-only`) |
| V3 | Bedrock India adapter |
| V4 | Connectors (SharePoint, Zoho, Tally) + local runner |
| V5 | Teach by chat / guide PDF |
| V6 | Teams, billing, mobile layout, extra cards, placement scoring |
| V7 | More portals after a legal opinion per portal |
