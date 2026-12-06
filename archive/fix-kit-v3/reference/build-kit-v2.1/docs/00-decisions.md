# 00 — Decisions (plan v2.1)

Version 2.1 · 21 Nov 2026 (v2.0 + autonomous build mode). Base: plan v1.4 + the v2.0 review proposal accepted by the owner (both in older files, not in this kit).

## 1. What changed from v1.4

```
 v1.4                               v2.0
 cloud browser (Steel) + live view  extension in user's browser
 build platform -> prove task       prove task -> extract platform
 17 cards                           7 cards in v1
 AI sees filtered page values       AI sees structure, never values
 replay selectors                   resolve intent, cache result
 AI explores with user (teach)      user demonstrates once
 no eval harness                    simulator + evals from day 1
 DSC manual in v1                   DSC works in v1 (local USB)
 ~27 weeks, 2 developers            autonomous Claude Code build loop;
                                    owner tests and refactors after
```

## 2. Decision log (v2.0)

| ID | Decision | Replaces |
|---|---|---|
| D-051 | Extension first (Chrome/Edge MV3). No cloud browser in v1. Cloud browser = v2 option through `BrowserProvider`. | D-046 default, Steel in v1 |
| D-052 | Value-blind snapshots. AI never sees field values. Presidio leaves the critical path. | D-024 filter approach |
| D-053 | Semantic recipes (intent + label + bind + expect) + resolver cache. Cache updates are not skill versions. | D-030 selector replay |
| D-054 | Teach by demonstration in v1. Teach by chat / guide upload = v2. | Teach mode v1.4 |
| D-055 | Portal simulator + eval runner are part of v1 code. Owner runs them after the build. | — |
| D-056 | Autonomy slider per skill: suggest → fill+pause page → fill all + review. | — |
| D-057 | Legal opinion decides government-portal automation. Fallback "Prepare + check" mode. (Timing: see D-072.) | D-034 timing |
| D-058 | Code owns control flow; typed tools; max 3 AI turns per step; small model resolves, large model writes recipes. | D-044 (kept, made stricter) |
| D-059 | Home = Orchestrator chat (centre) + Queue page. Queue = client × task × due. (Owner may flip, Q-101.) | — |
| D-060 | v1 cards: `your_turn`, `field_review`, `missing_data`, `result`, `error`, `rule_confirm`, `agent_suggest`, `text`. Others v2. | 17 templates in v1 |
| D-061 | Agent / sub-agent hierarchy stays in v1 UI (owner concept). Routing = keywords + saved examples (0 tokens) first. Placement scoring = v2. | Proposal "hierarchy v2" rejected |
| D-062 | One AI adapter (Anthropic, user key) in v1. Bedrock = v2. | OD1 dual adapter |
| D-063 | Postgres run state machine; DBOS optional. | DBOS required |
| D-064 | One enums file (`packages/shared/src/enums.ts`); one rule list (CLAUDE.md). | Fixes M1–M8 |
| D-065 | Tier 0 api-anything stays v2 (D-043, D-049 kept). | — |
| D-066 | Pilot task: GST REG-01, measured per client type. Next task: a monthly one (owner picks, Q-102). | — |
| D-068 | Build mode: one autonomous Claude Code loop builds all of v1. No owner questions or approvals during the build. | Human dev loop, task files, reviewer |
| D-069 | No tests written or run in the build. "Built" = typecheck + build. Owner tests after. | Tests first, eval gates, spikes |
| D-070 | Ponytail style: minimum code that works; never cut validation, security, data-loss handling, accessibility; `// shortcut:` comments + `SHORTCUTS.md`. | — |
| D-071 | Builder takes open decisions itself and logs major ones in `DECISIONS_TAKEN.md` (A-01…). | "Ask the owner" |
| D-072 | Government-portal automation behind `ORCHESH_GOV_AUTOMATION=off`; Prepare + check until a legal opinion. The build does not wait for gate G0. | D-057 timing |
| D-067 | Design: shadcn dark + trackoffline palette (D-050 kept). Avatars: owner designs separately. No rank names. Small avatars allowed in lists; no large mascots in dense tables. | — |

## 3. Kept from v1.4 (still binding)

| v1.4 item | Where now |
|---|---|
| BYOK keys, KMS envelope, test/remove | `docs/10`, `docs/11` |
| `ai_usage` per call, no billing | R14 |
| Legality: AI proposes, human confirms (D-028), terms watch | R9, `docs/11` §4 |
| api-anything Tier 0 (v2), `api_call_allowed` | `docs/04` §1 |
| jev-style element table + fixed ops | `docs/06` |
| Evidence screenshot moments (D-048) | `docs/03` §5 |
| REG-01 full flow incl. Aadhaar/GSK 15-day clock, DSC/EVC (D-041) | `docs/04` §6 |
| CERT-In duties (D-042), DPDP roles, retention, lawyer Pack A | `docs/11` §5–10 (Pack A rewritten) |
| Name Orchesh, dark palette (D-050) | `docs/09` §8 |

## 4. Removed

| Item | Reason |
|---|---|
| Steel pool, live view link, egress IP pool (v1) | Extension; user's own tab and IP |
| Presidio sidecar | Value-blind snapshots |
| 10 v1.4 cards | v2 or plain pages |
| VCFO design export and tokens | Owner rule: no VCFO look |
| Run-scoped `pii_vault` rows | Values swapped per field just in time from profile tokens |
