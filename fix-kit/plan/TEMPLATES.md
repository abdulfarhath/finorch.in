# TEMPLATES.md — the 17 answer templates (from the original plan v1.3)

> Fix-kit note: UI words are commander / officer / soldier (F-06). Code names stay agent / subagent.
> `teach` card buttons are: **start training** (main), upload a guide, i will show you (F-02, F-03).
> `missing_data` saves to the **session** (F-05), not a client profile.


Status: v1.3 plan · 20 Nov 2026 · Style: tables first, simple English (ASD-STE100).

---

## 1. Principle

| # | Rule |
|---|---|
| T1 | The AI never writes screens or long prose. It returns **one JSON object** `{ "t": "<template>", "v": 1, "data": { … } }`. |
| T2 | A **validator** checks the JSON against the template's zod schema. Bad JSON → one retry with the error → then `text` fallback. |
| T3 | A **renderer** (React component per template) draws the card. Same look every time. |
| T4 | **Facts come from the database, not the AI**: counts, dates, status, tokens, last run, versions, scores. The AI sends IDs; the app joins the facts. |
| T5 | Many cards are produced **with no AI at all** (router match, run progress, your_turn, result). Code builds the JSON. |
| T6 | Buttons send **actions** (`{action, ids}`) to the server. Actions never run from AI text. |
| T7 | Real PII is never inside template data from the AI. Masked values are filled by the app from the vault, masked by default. |
| T8 | `text` is the fallback only. Target: ≥ 95 % of answers use a non-text template. |

### Why

| Free text | Template |
|---|---|
| 300–800 output tokens | ~30–80 output tokens (estimate; measure in pilot) |
| Numbers can be wrong | Numbers from DB, always correct |
| Looks different each time | Same card every time |
| Hard to click | Buttons with real actions |

---

## 2. Pipeline

```
 ┌───────────────┐   {t,v,data}   ┌────────────────┐  ok   ┌──────────────┐
 │ PRODUCER      │ ─────────────► │ VALIDATOR      │ ────► │ ENRICHER     │
 │ AI (tool call │                │ zod schema per │       │ joins DB     │
 │  "show_card") │                │ t + version    │       │ facts by ID  │
 │ or CODE       │                │ bad → retry 1  │       │ masks PII    │
 └───────────────┘                │ → text fallback│       └──────┬───────┘
                                  └────────────────┘              ▼
                                                         ┌──────────────┐
  user clicks button                                     │ RENDERER     │
  ◄──────────────────────────────────────────────────── │ React comp.  │
  POST /api/actions {action, ids} ─► server checks       │ per template │
  owner + state ─► runs action ─► new card               └──────────────┘
```

### How the AI produces a card

| Item | Rule |
|---|---|
| Mechanism | AI has one tool: `show_card(t, v, data)`. Tool input schema = union of template schemas. |
| Model | Routing and small cards: Haiku-class. Planning/repair: Sonnet-class. |
| Prompt | System prompt lists allowed templates for this context only (e.g. orchestrator: 1–4, 8, 9, 11–17; run: 5–7, 10–12). |
| Storage | Each card is stored in `messages` as JSON (`template`, `version`, `data`, `enriched_at`). Re-rendered from DB on reload. |

### Shared types

```ts
import { z } from "zod";

export const Id = z.string().min(1);           // e.g. "ag_gst", "sa_gst_reg"
export const Method = z.enum(["api","replay","ai","repair","code","you"]);
export const RunStatus = z.enum(["queued","running","waiting","done","stopped","failed"]);
export const Action = z.object({
  id: z.string(),                 // button id, e.g. "run_here"
  label: z.string().max(40),
  kind: z.enum(["primary","secondary","danger","link"]).default("secondary"),
});
export const Card = <T extends z.ZodTypeAny>(t: string, data: T) =>
  z.object({ t: z.literal(t), v: z.literal(1), data });
```

---

## 3. Template catalogue

| # | t | Producer | Context |
|---|---|---|---|
| 1 | agent_suggest | code (router) / AI | Orchestrator |
| 2 | agent_create | code / AI | Orchestrator |
| 3 | subagent_pick | code / AI | Orchestrator |
| 4 | teach | code | Orchestrator |
| 5 | run_progress | code | Orchestrator, run screen |
| 6 | your_turn | code | Orchestrator, right panel, run screen |
| 7 | field_review | code | Run screen, orchestrator |
| 8 | rule_confirm | AI (proposal) + code | Orchestrator, run screen |
| 9 | save_subagent | AI (names/score) + code | Orchestrator |
| 10 | result | code | Orchestrator, run screen |
| 11 | error | code | Anywhere |
| 12 | missing_data | code / AI | Run, orchestrator |
| 13 | table | AI / code | Anywhere |
| 14 | chart | code | Usage, orchestrator |
| 15 | compare | AI | Orchestrator |
| 16 | file_card | code | Anywhere |
| 17 | text | AI | Fallback |

---

### 3.1 `agent_suggest`

| Item | Value |
|---|---|
| Purpose | Tell the user which agent and sub-agent fit the task. |
| When | Router finds exactly one good match. |
| DB fills | agent name/icon, sub-agent name, skill version, signed flag, last run, avg tokens per run, status ready/draft. |

```ts
export const AgentSuggest = Card("agent_suggest", z.object({
  agentId: Id,
  subagentId: Id,
  context: z.object({ label: z.string().max(80) }).optional(), // e.g. "ABC Traders"
  taskText: z.string().max(200),                               // what will be run
  confidence: z.number().min(0).max(1),
}));
```

```json
{"t":"agent_suggest","v":1,"data":{"agentId":"ag_gst","subagentId":"sa_gst_reg",
 "context":{"label":"ABC Traders"},"taskText":"New GST registration (REG-01)","confidence":0.94}}
```

```
 ┌──────────────────────────────────────────────────┐
 │ (icon) GST Agent › Registration   v3 ✓ signed    │
 │ For: ABC Traders                                 │
 │ New GST registration (REG-01)                    │
 │ Last run 3 days ago · avg 1.1k tokens · replay   │ ◄ DB
 │ [Run here]  [Open agent]  [Pick another]         │
 └──────────────────────────────────────────────────┘
```

| Button | Action |
|---|---|
| Run here | `run.start {subagentId, context}` → new run, `run_progress` card |
| Open agent | navigate `/agents/:agentId` |
| Pick another | router returns `subagent_pick` with top 5 |

---

### 3.2 `agent_create`

| Item | Value |
|---|---|
| Purpose | Offer to create a new agent when none fits. |
| When | Router finds no agent (score below threshold) and the user wants to proceed. |
| DB fills | count of existing agents, closest agent (if any) with score. |

```ts
export const AgentCreate = Card("agent_create", z.object({
  suggestedName: z.string().min(2).max(40),
  description: z.string().max(160),
  taskText: z.string().max(200),
}));
```

```json
{"t":"agent_create","v":1,"data":{"suggestedName":"Shopping Agent",
 "description":"Orders items on shopping sites.","taskText":"Reorder last week's groceries"}}
```

```
 ┌──────────────────────────────────────────────────┐
 │ No agent fits "Reorder last week's groceries".   │
 │ Create:  [ Shopping Agent        ]  (editable)   │
 │ Orders items on shopping sites.                  │
 │ Closest now: none                                │ ◄ DB
 │ [Create and teach]   [Cancel]                    │
 └──────────────────────────────────────────────────┘
```

| Button | Action |
|---|---|
| Create and teach | `agent.create {name}` then `teach.start` → `teach` card |
| Cancel | close |

---

### 3.3 `subagent_pick`

| Item | Value |
|---|---|
| Purpose | Let the user pick when more than one sub-agent fits. |
| When | Router has 2+ matches within 0.1 of each other, or user clicked "Pick another". |
| DB fills | names, versions, last run, avg tokens per option. |

```ts
export const SubagentPick = Card("subagent_pick", z.object({
  taskText: z.string().max(200),
  options: z.array(z.object({ subagentId: Id, why: z.string().max(80) })).min(2).max(5),
  allowTeachNew: z.boolean().default(true),
}));
```

```json
{"t":"subagent_pick","v":1,"data":{"taskText":"file the GST return for October",
 "options":[{"subagentId":"sa_gstr3b","why":"monthly summary return"},
            {"subagentId":"sa_gstr1","why":"outward supplies return"}],"allowTeachNew":true}}
```

```
 ┌──────────────────────────────────────────────────┐
 │ Which one? "file the GST return for October"     │
 │ ○ GST › GSTR-3B   monthly summary return  v1 ✓   │
 │ ○ GST › GSTR-1    outward supplies return v2 ✓   │
 │ [Run selected]  [Teach a new one]                │
 └──────────────────────────────────────────────────┘
```

| Button | Action |
|---|---|
| Run selected | `run.start {subagentId}` |
| Teach a new one | `teach.start {taskText}` |

---

### 3.4 `teach`

| Item | Value |
|---|---|
| Purpose | Start teach mode for an unknown task. |
| When | No sub-agent fits, after the agent exists or is created. |
| DB fills | target agent (if known), allowed upload types. |

```ts
export const Teach = Card("teach", z.object({
  taskText: z.string().max(200),
  agentId: Id.optional(),
  startUrl: z.string().url().optional(),   // suggested start page if known
}));
```

```json
{"t":"teach","v":1,"data":{"taskText":"Renew LUT for ABC Traders","startUrl":"https://www.gst.gov.in/"}}
```

```
 ┌──────────────────────────────────────────────────────┐
 │ No soldier does "Renew LUT" yet. I can learn it now.  │
 │ I open the portal in your browser and do the steps.   │
 │ You do login, OTP and submit. I save every step.      │
 │ Start page: https://services.gst.gov.in/              │
 │ [start training] [upload a guide] [i will show you]   │
 └──────────────────────────────────────────────────────┘
```

| Button | Action |
|---|---|
| start training (primary) | `teach.start {mode:"training"}` → training run: the **AI does the task** in the user's tab and saves each working step (`plan/TRAINING_LOOP.md`) |
| upload a guide | upload → text given to the explorer as hints → then the same training run |
| i will show you | `teach.start {mode:"demo"}` → the user does the task, the extension records it (fallback only) |

---

### 3.5 `run_progress`

| Item | Value |
|---|---|
| Purpose | Show a run's steps, methods, status and tokens. |
| When | Run starts; updates live (server push) on each step change. |
| DB fills | everything (run, steps, method, status, tokens per step, total, elapsed). Producer = code. |

```ts
export const RunProgress = Card("run_progress", z.object({ runId: Id }));
// Enricher adds: steps[{no,title,method:Method,status,tokens,note}], totals, status: RunStatus
```

```json
{"t":"run_progress","v":1,"data":{"runId":"r_205"}}
```

```
 ┌──────────────────────────────────────────────────┐
 │ Run 205 · GST › Registration · ABC Traders       │
 │ ━━━━━━━━━━━━░░░░░  5 of 12        ● running      │
 │ ✓ 1 Open portal          replay     0            │
 │ ✓ 2 Sign in              you        0            │
 │ ✓ 3 New registration     replay     0            │
 │ ● 4 Part A details       repair     6.2k         │
 │ ○ 5 Upload documents     replay                  │
 │ Tokens this run: 6.2k · 4 min                    │
 │ [Go to portal tab] [Pause] [Stop]                │
 └──────────────────────────────────────────────────┘
```

| Button | Action |
|---|---|
| Go to portal tab | focus the portal tab in the user's browser (extension) |
| Pause | `run.pause` (after current step) |
| Stop | confirm dialog → `run.stop` (wipe container) |

---

### 3.6 `your_turn`

| Item | Value |
|---|---|
| Purpose | Ask the human to do a checkpoint. |
| When | Step type is a checkpoint (R4) or rule verdict is `human`. |
| DB fills | run, step, checkpoint kind, opened time, deadline (if any). |

```ts
export const Checkpoint = z.enum(["LOGIN","CAPTCHA","OTP","AADHAAR_OTP","GSK_VISIT",
  "DSC","EVC","PAYMENT","SUBMIT","REVIEW","OTHER"]);
export const YourTurn = Card("your_turn", z.object({
  runId: Id, stepNo: z.number().int(), kind: Checkpoint,
  instructions: z.array(z.string().max(120)).min(1).max(6),
  needsInput: z.object({ label: z.string(), pattern: z.string().optional() }).optional(),
}));
```

```json
{"t":"your_turn","v":1,"data":{"runId":"r_205","stepNo":2,"kind":"LOGIN",
 "instructions":["Go to the portal tab","Sign in with your username, password and captcha",
 "Click Continue here when you see the dashboard"]}}
```

```
 ┌──────────────────────────────────────────────────┐
 │ ✋ YOUR TURN · Run 205 · Sign in                   │
 │ 1. Go to the portal tab                          │
 │ 2. Sign in with username, password and captcha   │
 │ 3. Click Continue when you see the dashboard     │
 │ I do not see what you type. Tracing is off.      │
 │ [Go to portal tab] [Continue] [Stop run]         │
 └──────────────────────────────────────────────────┘
```

| Button | Action |
|---|---|
| Go to portal tab | focus the portal tab (extension) |
| Continue | `run.checkpoint.done` → server checks page state → next step (or re-asks) |
| Stop run | `run.stop` |
| (needsInput) Save | e.g. challan/receipt number → stored on run |

---

### 3.7 `field_review`

| Item | Value |
|---|---|
| Purpose | Show every filled field before the human submits. |
| When | Before SUBMIT checkpoint; also on demand. |
| DB fills | field values from vault (masked), source of each value (upload/you/ai_ask), validation status. |

```ts
export const FieldReview = Card("field_review", z.object({
  runId: Id, section: z.string().max(60),
  fields: z.array(z.object({ key: z.string(), label: z.string() })).min(1).max(60),
}));
```

```json
{"t":"field_review","v":1,"data":{"runId":"r_205","section":"Part A",
 "fields":[{"key":"session.legal_name","label":"Legal name"},{"key":"session.pan","label":"PAN"},
           {"key":"session.email","label":"Email"}]}}
```

```
 ┌──────────────────────────────────────────────────┐
 │ Check before you submit · Part A                  │
 │ Field        Value            Source     Check    │
 │ Legal name   ABC Traders      upload     ✓        │
 │ PAN          ●●●●●1234F 👁     upload     ✓ valid  │
 │ Email        a●●@abc.in  👁    you        ✓        │
 │ [Edit a field]  [All correct → Your turn: Submit]│
 └──────────────────────────────────────────────────┘
```

| Button | Action |
|---|---|
| 👁 | `vault.reveal {runId,key}` (logged in audit) |
| Edit a field | `missing_data` card for that key |
| All correct | opens `your_turn` kind SUBMIT |

---

### 3.8 `rule_confirm`

| Item | Value |
|---|---|
| Purpose | Ask the user to confirm an AI-proposed `allow` once. |
| When | No saved rule for (domain, action) and AI proposes `allow`. |
| DB fills | existing rules for the domain, last terms check date. |

```ts
export const RuleConfirm = Card("rule_confirm", z.object({
  domain: z.string(), action: z.string().max(60),           // e.g. "fill form fields"
  proposal: z.enum(["allow","human","stop"]),
  reason: z.string().max(200),
  sources: z.array(z.object({ title: z.string(), url: z.string().url() })).max(3),
  runId: Id.optional(),
}));
```

```json
{"t":"rule_confirm","v":1,"data":{"domain":"shop.example.com","action":"fill cart form fields",
 "proposal":"allow","reason":"Terms allow customers to order online. No bulk access.",
 "sources":[{"title":"Terms of use","url":"https://shop.example.com/terms"}]}}
```

```
 ┌──────────────────────────────────────────────────┐
 │ ❓ New action on shop.example.com                  │
 │ "fill cart form fields"                          │
 │ AI proposes: ALLOW                               │
 │ Why: Terms allow customers to order online.      │
 │ Source: Terms of use ↗                            │
 │ [Yes, allow always] [You do it each time] [Stop] │
 └──────────────────────────────────────────────────┘
```

| Button | Action |
|---|---|
| Yes, allow always | `rule.save {verdict:"allow"}` + audit |
| You do it each time | `rule.save {verdict:"human"}` |
| Stop | `rule.save {verdict:"stop"}`; run stops |

`human` and `stop` proposals do not show this card; they apply at once (R5). Rules for captcha/OTP/DSC/EVC/payment/submit are fixed `human` and cannot be changed.

---

### 3.9 `save_subagent`

| Item | Value |
|---|---|
| Purpose | Save what was learned in teach mode as a sub-agent, and place it under an agent. |
| When | Teach-mode run succeeds. |
| DB fills | step count, checkpoint list, estimated replay tokens, placement scores (computed in code), file list. |

```ts
export const SaveSubagent = Card("save_subagent", z.object({
  draftSkillId: Id,
  name: z.string().min(2).max(40),
  description: z.string().max(160),
  placement: z.array(z.object({ agentId: Id.optional(), newAgentName: z.string().optional(),
    score: z.number().min(0).max(1) })).min(1).max(3),
}));
```

```json
{"t":"save_subagent","v":1,"data":{"draftSkillId":"sk_draft_77","name":"LUT renewal",
 "description":"Renews the Letter of Undertaking on the GST portal.",
 "placement":[{"agentId":"ag_gst","score":0.92},{"agentId":"ag_exports","score":0.61},
              {"newAgentName":"Export Compliance","score":0.4}]}}
```

```
 ┌──────────────────────────────────────────────────┐
 │ ✓ Done. Save this as a sub-agent?                 │
 │ Name: [ LUT renewal          ]                    │
 │ Put it under:                                    │
 │  ◉ GST Agent           best match 92 %            │
 │  ○ Exports Agent       61 %                       │
 │  ○ New agent: [ Export Compliance ]               │
 │ 11 steps · You do: Login, OTP, Submit            │ ◄ DB
 │ Next run: replay, about 0–2k tokens              │ ◄ DB
 │ [Review skill] [Save and sign] [Discard]         │
 └──────────────────────────────────────────────────┘
```

| Button | Action |
|---|---|
| Review skill | open skill editor (draft) |
| Save and sign | `subagent.create {draftSkillId, agentId or newAgentName}` → KMS sign → side nav updates |
| Discard | delete draft (audit) |

---

### 3.10 `result`

| Item | Value |
|---|---|
| Purpose | Show the end of a run. |
| When | Run status `done`. |
| DB fills | duration, steps by method, tokens, receipt/ref no., evidence files. |

```ts
export const Result = Card("result", z.object({
  runId: Id, summary: z.string().max(200),
  refLabel: z.string().max(40).optional(), // e.g. "ARN"
}));
```

```json
{"t":"result","v":1,"data":{"runId":"r_205","summary":"GST registration submitted for ABC Traders.","refLabel":"ARN"}}
```

```
 ┌──────────────────────────────────────────────────┐
 │ ✓ Done · Run 205 · 22 min                         │
 │ GST registration submitted for ABC Traders.      │
 │ ARN: AA3611220000123                             │ ◄ DB
 │ 12 steps: 8 replay · 1 repair · 3 you · 6.2k tok │ ◄ DB
 │ Evidence: 9 masked screenshots · receipt.pdf      │
 │ [Download evidence] [Open run] [Run again]       │
 └──────────────────────────────────────────────────┘
```

---

### 3.11 `error`

| Item | Value |
|---|---|
| Purpose | Explain a stop or failure and give a next action. |
| When | Run `failed`/`stopped`, connector expired, key failed, limit hit, rule `stop`. |
| DB fills | step, time, error code, retry count. |

```ts
export const ErrorCard = Card("error", z.object({
  code: z.enum(["KEY_FAILED","LIMIT_REACHED","PAGE_CHANGED","PORTAL_DOWN","RULE_STOP",
    "SIGNATURE_INVALID","CONNECTION_EXPIRED","TIMEOUT","UNKNOWN"]),
  message: z.string().max(200),
  runId: Id.optional(),
  canRetry: z.boolean(),
}));
```

```
 ┌──────────────────────────────────────────────────┐ (red edge: stopped only)
 │ ⚠ Run 207 stopped at step 6                       │
 │ The portal page changed and repair failed twice. │
 │ [Try again] [Edit steps] [Take over]             │
 └──────────────────────────────────────────────────┘
```

| Button | Action |
|---|---|
| Try again | `run.retry {fromStep}` |
| Edit steps | open skill editor at that step |
| Take over | run screen, user continues by hand |
| Fix key (KEY_FAILED) | navigate Settings › API keys |

---

### 3.12 `missing_data`

| Item | Value |
|---|---|
| Purpose | Ask for a value the run needs. |
| When | Field map needs a session value that is empty or invalid. |
| DB fills | validator for the key (PAN, GSTIN, IFSC, TAN, CIN, DIN, pincode, email, phone, date, file). |

```ts
export const MissingData = Card("missing_data", z.object({
  runId: Id.optional(),
  items: z.array(z.object({ key: z.string(), label: z.string(),
    type: z.enum(["text","pan","gstin","ifsc","tan","cin","din","pincode","email","phone","date","file","choice"]),
    choices: z.array(z.string()).optional() })).min(1).max(10),
}));
```

```
 ┌──────────────────────────────────────────────────┐
 │ I need 2 values to continue (Run 205)            │
 │ Principal place pincode [ 500081 ] ✓              │
 │ Constitution            [ Proprietorship ▾ ]     │
 │ [Save and continue]                              │
 └──────────────────────────────────────────────────┘
```

Values go straight to the session vault through the app; the AI receives only the token or "filled" flag.

---

### 3.13 `table`

```ts
export const Table = Card("table", z.object({
  title: z.string().max(80),
  columns: z.array(z.object({ key: z.string(), label: z.string(),
    kind: z.enum(["text","number","date","status","link"]).default("text") })).min(1).max(8),
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))).max(200),
  source: z.object({ query: z.string() }).optional(), // named server query; if set, rows come from DB
}));
```

| Item | Value |
|---|---|
| Purpose | Any list (steps drafted from a guide, runs, documents). |
| Rule | If the data is in our DB, the AI sends `source.query` (whitelisted named query) and empty `rows`; the enricher fills rows. AI writes rows only for content it created (e.g. drafted steps). |

---

### 3.14 `chart`

```ts
export const Chart = Card("chart", z.object({
  title: z.string().max(80),
  kind: z.enum(["bar","line","stacked"]),
  query: z.enum(["tokens_by_day","tokens_by_subagent","runs_by_status","replay_share","browser_minutes"]),
  range: z.enum(["7d","30d","90d"]),
}));
```

Data always from DB (named queries). The AI only chooses which chart.

---

### 3.15 `compare`

```ts
export const Compare = Card("compare", z.object({
  title: z.string().max(80),
  options: z.array(z.object({ name: z.string(), points: z.array(z.string().max(80)).max(6) })).min(2).max(4),
  recommendation: z.string().max(120).optional(),
}));
```

Use: the user asks to choose between options (e.g. two sub-agents, two approaches).

---

### 3.16 `file_card`

```ts
export const FileCard = Card("file_card", z.object({ fileId: Id, note: z.string().max(120).optional() }));
// Enricher adds: name, type, size, source, uploaded_at, delete_after, masked flag
```

```
 ┌──────────────────────────────────────────────────┐
 │ 📄 receipt-ARN.pdf · 84 KB · masked               │
 │ From Run 205 · delete after 17 Nov 2034          │
 │ [Open] [Download]                                │
 └──────────────────────────────────────────────────┘
```

---

### 3.17 `text`

```ts
export const Text = Card("text", z.object({ markdown: z.string().max(1200) }));
```

Fallback only. No tables or images inside. If the answer has rows, use `table`. Logged as `template_fallback` for review.

---

## 4. Union and registry

```ts
export const AnyCard = z.discriminatedUnion("t", [
  AgentSuggest, AgentCreate, SubagentPick, Teach, RunProgress, YourTurn, FieldReview,
  RuleConfirm, SaveSubagent, Result, ErrorCard, MissingData, Table, Chart, Compare, FileCard, Text,
]);
export type AnyCard = z.infer<typeof AnyCard>;

// registry: t -> { schema, component, enrich(data, userId), allowedContexts, producers }
```

| Context | Allowed templates for the AI |
|---|---|
| Orchestrator chat | agent_suggest, agent_create, subagent_pick, teach, rule_confirm, save_subagent, error, missing_data, table, chart, compare, file_card, text |
| Inside a run | rule_confirm, missing_data, table, error, text |
| Code only (never AI) | run_progress, your_turn, field_review, result |

---

## 5. Rules for adding a template

| # | Rule |
|---|---|
| A1 | Add only when a pattern repeats ≥ 3 times in `text` fallbacks (check the log). |
| A2 | Write: zod schema, React component, enricher, actions, ASCII in this file, tests. |
| A3 | Data from the AI = IDs + short words only. Facts = enricher. |
| A4 | No raw PII fields in the schema. Use session value names; the enricher masks. |
| A5 | Every button maps to a server action with an owner + state check. |
| A6 | Add snapshot tests (render) and schema tests (good + bad JSON). |
| A7 | Add to the allowed list of the right contexts only. |

## 6. Versioning

| # | Rule |
|---|---|
| V1 | Each card has `v`. Breaking change = new `v` (e.g. `v: 2`). |
| V2 | Keep old versions' schema + component until no stored message uses them (migration job can upgrade). |
| V3 | AI tool schema always offers only the latest version. |
| V4 | Non-breaking change (new optional field) keeps the same `v`. |
| V5 | Changelog at the bottom of this file. |

## 7. Changelog

| Date | Change |
|---|---|
| 2026-11-20 | v1 of all 17 templates defined. |
