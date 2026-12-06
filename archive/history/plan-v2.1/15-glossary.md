# 15 — Glossary

Updated 2026-12-01 (DECISIONS F-21). "On screen" is the word the user reads; "code" is the name in code and
tables, which did not change.

| On screen | Code | Meaning |
|---|---|---|
| Orchesh | `orchestrator` | The product, and the main chat that routes orders and starts runs and learning |
| home | `chats`, `messages` | The chat page (`/`); one thread per order |
| agent | `agents` | Area of work (GST, HR, ...) that groups subagents; has a colour from `agentPalette` |
| subagent | `subagents` + its approved `skills` row | One saved, signed task that runs its steps again |
| helper | — | Internal AI helper (explorer, resolver, recipe-tidy, router); shown only on the agents page footer |
| learning | run mode `training` | Orchesh does a new task in the user's tab and saves each working step |
| run | `runs`, mode `replay` | One execution of a subagent |
| save | `skills.status`, `approveAndSign` | Save a learnt subagent (code still signs it, R8) |
| your turn | `gate_events`, gate | A step only the user may do: login, captcha, OTP, Aadhaar, DSC, EVC, payment, final submit (R4) |
| allowed site | `rules` | A site the user allowed once |
| (not shown) | `work_sessions`, `session_values` | One hidden default session per user holding typed values (vault) |
| (not shown) | skill version, draft | Internal states of a subagent's steps |
| — | `session.x` | Value name the AI uses instead of a value; code types the value (R2, R3) |

| Term | Meaning |
|---|---|
| Extension | Orchesh MV3 browser extension: snapshot, execute, your turn, record |
| Side panel | Extension panel beside the site tab: dispatch diagram, live line, controls |
| Dispatch animation | Orchesh → agent → picked subagent (or a dashed "new" circle), once per order |
| Live line | One progress line per run that updates in place |
| Value-blind snapshot | Page table with roles, labels, states, static text — no values |
| Page signature | Hash of static labels + form shape + URL pattern |
| Semantic recipe | Steps as intent + target labels + bind + expect |
| Swap-in | Code decrypts one value and the extension types it |
| Resolver | Maps a step to an element: cache → rules → AI |
| Resolver cache | Saved element fingerprint per page signature + intent |
| Expect | Code check after each action |
| Prepare + check | No automation; field sheet + copy buttons (government portals, R11) |
| Simulator | Local copy of portal pages with drift scripts |
| Eval case | Structure-only test case from a real run or the simulator |
| Canary | Fake marker value used to detect leaks |
| BYOK | User brings own Anthropic API key |
| Shortcut | A deliberate simplification marked `// shortcut:` and listed in `SHORTCUTS.md` |
| Loop item | One line in `loop/fix_plan.md` |
