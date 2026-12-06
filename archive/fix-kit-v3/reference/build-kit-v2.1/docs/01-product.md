# 01 — Product (v2.0)

## 1. Terms (users see these)

| Term | Meaning |
|---|---|
| Orchestrator | Main chat. Understands the request, picks the sub-agent, starts runs, starts teaching. |
| Agent | Area of work (GST Agent, Shopping, Reports, HR). Groups sub-agents. |
| Sub-agent | One task (GST › Registration). Runs one approved skill version. |
| Skill | The approved, signed files behind a sub-agent (recipe, binds, gates, rules, tests). |
| Run | One use of a sub-agent for one client. |
| Task | A queue item: client × sub-agent × due date. A task has runs. |
| Gate / Your turn | A step only the human does (R1). |
| Teach | User demonstrates a task once; Orchesh writes a new sub-agent. |
| Autonomy | Per-skill trust level (§4). |
| Prepare + check | Mode with no portal automation: validated field sheet + copy buttons (§5). |

## 2. Users and jobs

| User | Job | What Orchesh does |
|---|---|---|
| CA firm staff | File many clients' portal forms | Fills forms in their own browser; they do gates and submit |
| CA / partner | Check before submit | Review screen with field diff and sources |
| Owner (us) | Grow skills | Teach by demo; evals; usage numbers |

## 3. Scope

| Feature | v1 | v2 |
|---|---|---|
| Orchestrator chat (centre) + Queue page | ✅ | — |
| Agents / sub-agents pages | ✅ | Placement scoring |
| Extension: snapshot, execute, gates, side panel, evidence | ✅ | — |
| Teach by demonstration | ✅ | Teach by chat / guide PDF |
| Resolver + cache, semantic recipes | ✅ | — |
| Autonomy slider | ✅ | — |
| Review screen (diff) | ✅ | — |
| Legality rules (AI proposes, human confirms) | ✅ | — |
| BYOK Anthropic key, usage page | ✅ | Bedrock adapter, billing |
| Prepare + check mode | ✅ | — |
| Simulator + evals | ✅ | — |
| Cloud browser (Steel / Cloudflare) | ❌ | ✅ unattended / bulk / extension blocked |
| Tier 0 api-anything | ❌ | ✅ read-only |
| Connectors (SharePoint, Zoho, Tally), local runner | ❌ | ✅ |
| Teams, mobile layout | ❌ | ✅ |

## 4. Autonomy slider (per skill)

```
 [ Suggest ]-----------[ Fill + pause each page ]-----[ Fill all, review once ]
  side panel shows       fills one page, user checks,   fills all pages, user
  what to fill; user     presses Continue               reviews field_review
  types                  unlock: 3 clean runs           unlock: 10 clean runs,
  default for new skill                                 0 repairs
```

| Rule | Detail |
|---|---|
| Gates | Human at every level (R1) |
| Auto-down | Any repair, new page signature or wrong value → one level down (R16) |
| Manual | User can always move it down; moving up needs the unlock count |

## 5. Prepare + check mode (legal fallback)

```
 profile + documents -> validators (PAN, GSTIN, IFSC, PIN...) -> field sheet
   -> side panel on the portal: each field with [Copy] -> HUMAN types/pastes
   -> Orchesh reads only "filled/empty/error" states -> checklist ticks
```

| Item | Detail |
|---|---|
| When | No legal opinion yet, negative opinion, or a portal marked `stop` |
| Automation | None on the portal. The extension only reads states and shows copy buttons. |
| Value | Fewer errors, faster, one place for documents and status |

## 6. Pilot

| Item | Decision |
|---|---|
| Task | GST REG-01 (D-066). Prepare + check mode until the owner turns `ORCHESH_GOV_AUTOMATION` on. |
| Users | 3–5 staff, 10 cases (mix: proprietorship EVC + company/LLP DSC) |
| Next task | Monthly recurring task (owner picks, Q-102) |
| Targets | `docs/13-cost-risks.md` §3 |

## 7. Main flows

```
 A) RUN AN EXISTING SUB-AGENT
 user: "GST registration for ABC Traders"
   -> Orchestrator: keyword/example match -> [agent_suggest] -> Start
   -> task row in Queue -> extension opens portal tab
   -> gates (user) + fills (resolver) -> [field_review] -> user submits
   -> [result] + evidence

 B) TEACH A NEW SUB-AGENT
 user: "renew LUT" -> no match -> [Teach] -> user does task once (recorder ON)
   -> recipe written (1 large AI call) -> checker -> dry run on simulator
   -> diff view -> user approves -> placed under suggested agent -> signed
```
