# 15 — Glossary

| Term | Meaning |
|---|---|
| Orchesh | Product name |
| Orchestrator | Main chat; routes requests, starts runs and Teach |
| Agent | Area of work grouping sub-agents |
| Sub-agent | One task; runs one approved skill version |
| Skill | Signed files: recipe.json, fieldmap.json, gates.json, tests.json |
| Task | Queue item: client × sub-agent × due |
| Run | One execution of a task |
| Extension | Orchesh MV3 browser extension: snapshot, execute, gates, record |
| Side panel | Extension panel beside the portal tab |
| Gate | Human-only step (R1) |
| Value-blind snapshot | Page table with roles, labels, states, static text — no values |
| Static text set | Page text seen identically for ≥ 2 clients; safe to send |
| Page signature | Hash of static labels + form shape + URL pattern |
| Semantic recipe | Steps as intent + target labels + bind + expect |
| Bind | Profile field name (`client.pan`) used instead of a value |
| Swap-in | Code decrypts one value and the extension types it |
| Resolver | Maps a step to an element: cache → rules → AI |
| Resolver cache | Saved element fingerprint per page signature + intent |
| Tier | T0 API, T1 cache, T2 rule, T3 AI, H human |
| Expect | Code check after each action |
| Autonomy slider | suggest → fill + pause page → fill all + review |
| Prepare + check | No automation; field sheet + copy buttons |
| Simulator | Local copy of portal pages with drift scripts |
| Eval case | Structure-only test case from a real run or the simulator |
| Canary | Fake marker value used to detect leaks |
| BYOK | User brings own Anthropic API key |
| Shortcut | A deliberate simplification marked `// shortcut:` and listed in `SHORTCUTS.md` |
| Build item | One line in `PROGRESS.md` (B0.1 … B9.4) |
