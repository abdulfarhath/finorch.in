# 01 · Product Spec — Orchesh

Status: v1.3 plan · 20 Nov 2026 · Style: tables first, simple English (ASD-STE100).
Read with: 02-architecture, 06-templates, 07-ui-screens, 09-build-plan.

---

## 1. Vision

| Item | Text |
|---|---|
| One line | You ask the **Orchestrator** for a task. It finds the right **Agent** and **Sub-agent**, or learns the task from you once (**Teach mode**). Next time the sub-agent does the task fast, with replay and few AI tokens. |
| Problem | People do the same web and portal tasks many times (registrations, filings, downloads, forms). Each time takes long and has mistakes. |
| Answer | A chat that does the task in a cloud browser you can see live. You do the human steps (login, OTP, submit). The AI does the rest and remembers how. |
| First example | GST REG-01 (new GST registration on the GST portal, India). |
| General | The product is general. Any website or portal task can become a sub-agent. GST is only the first example. |

---

## 2. Users

| Item | Rule |
|---|---|
| Roles | **One role: "user".** Each user can do everything in their own account. No admin, no manager in v1. |
| Data | Each user sees only their own agents, sub-agents, skills, runs, files and keys (row-level security on `user_id`). Every table also has `org_id` (unused in v1, for teams later). |
| AI cost | **BYOK.** Each user adds their own Anthropic API key. The user pays Anthropic. We do not provide keys. |
| Option | Bedrock India profile adapter (stays in India). Same proxy, second adapter. |
| User's PC | Browser for the app. Optional local runner (v2) for DSC signing and Tally. If a user works at a client office, they log in on that PC; it becomes "the user's PC" for that session. |
| Billing | **None in v1.** We only record token usage, browser minutes and storage per run, so billing is possible later. |

---

## 3. Terminology (final)

Do not use the words "co-worker", "MonkNeo" or "AI employee" in the product.

| Term | Meaning | Where the user sees it |
|---|---|---|
| **Orchestrator** | Main chat. Talks to the user, routes to agents, runs teach mode, places new sub-agents. Does not do tasks itself. | Home (center chat) |
| **Agent** | A group for one area of work (e.g. "GST Agent"). Holds sub-agents. | Side nav, Agent page |
| **Sub-agent** | One task (e.g. "Registration"). At run time it is a real sub-agent that loads exactly **one** signed skill, with its own tools and allowed domains. | Side nav (under agent), run screen |
| **Skill** | The signed file set behind a sub-agent: `SKILL.md` + `recipe.json` + `fieldmap.json` + `gates.json` + `rules.json` + `tests.json`. | Skills page |
| **Run** | One use of a sub-agent. Has its own context, steps, tokens, evidence. | Runs page, run screen |
| **Checkpoint** | A step that only a human may do (login, captcha, OTP, Aadhaar OTP, GSK visit, DSC, EVC, payment, submit). | Run steps, right panel |
| **Your turn** | The UI label for an open checkpoint. | Right panel, hand-over screen |
| **Teach mode** | How a new sub-agent is built: user explains or shows the task, the orchestrator does it with the user, then saves it. | Orchestrator chat |
| **Template** | A pre-built visual card. The AI returns only `{t, data}` JSON; the app renders it. | Every AI answer |
| **Live view** | The cloud browser shown to the user. User can type in it (Take over). | Run screen |
| **Replay** | Doing a recorded step again with no AI. | Step method label |
| **Repair** | AI fixes one step that broke because the page changed. Creates a new skill version that needs approval. | Step method label |
| **Rule** | Saved verdict for an action on a site: `allow`, `human`, `stop`. | Settings › Rules, rule_confirm card |

Step method labels: `API` · `replay` · `AI` · `repair` · `code` · `you`.

---

## 4. Scope

| Area | v1 (pilot) | v2 | Later |
|---|---|---|---|
| Users | One role, own account | Teams with owner (uses `org_id`) | Firm admin, SSO |
| AI | User's Anthropic key; Bedrock India adapter | Model choice per sub-agent | Other providers |
| Orchestrator | Route, teach, place sub-agent, templates | Better routing with pgvector | Multi-run plans |
| First sub-agent | GST REG-01 | MCA, Income Tax, more | Any portal |
| Browser | Steel cloud browser pool (Mumbai), live view, take over | Session pool tuning | — |
| Replay | Own recipe player + AI repair | — | — |
| Data in | Upload files; type missing values | Connectors via MCP: SharePoint/M365, Zoho Books, Google Drive, Tally (local runner) | More apps; MCP factory |
| Data hub | Client profile, tokenise PII, validators | Conflict check across sources | — |
| Rules | JSON rules, AI proposes, user confirms once | Cedar policies | Shared rule packs |
| Evidence | Masked screenshots, trimmed traces, receipts in S3 Mumbai | — | — |
| DSC / Tally | Manual DSC/EVC by the user; upload receipt | Local runner on user's PC | — |
| Usage | Tokens, browser minutes, storage per run | Usage charts | Billing |
| Notifications | In-app + email (SES); no client data in messages | WhatsApp | — |
| Mobile | Responsive web (drawers/tabs) | — | Native app |

---

## 5. Fixed product rules

| # | Rule |
|---|---|
| R1 | One role. Each user sees only own data (RLS + `user_id`). Every table has `org_id`. |
| R2 | AI calls go through one proxy with two adapters: user's Anthropic key, or Bedrock India profile. |
| R3 | AI never sees real values (PAN, Aadhaar, bank no., passwords, OTP). It sees field names and tokens (`«PAN_1»`). Page text, DOM and screenshots are filtered before AI. |
| R4 | Human does: login, captcha, OTP, Aadhaar OTP, GSK visit, DSC, EVC, payment, final submit. Always. |
| R5 | Rule check per step. Saved rule wins. With no rule, AI **proposes** `allow` with reason + source; the **user confirms once**; the confirmation is saved as a rule. `human` and `stop` apply at once. Unsure = `human`. |
| R6 | Step method order: official API → replay → AI → human. |
| R7 | Sub-agent = one skill at run time (real sub-agent, own context, own tools, own domains). |
| R8 | Every skill version is signed (AWS KMS key, Mumbai). Changed skill = new version = approval again. |
| R9 | All data in AWS ap-south-1, encrypted, each record has a retention class and delete date. |
| R10 | Real values never leave India. Only tokens and field names may leave, with notice to the data owner. |
| R11 | No live-portal replay on GST until a positive written legal opinion. Before that: stop before submit. |
| R12 | Supply chain: lockfile, install scripts off, 7-day minimum release age, CI tools pinned by digest. |
| R13 | AI answers are templates (`{t, data}`). Facts (counts, dates, tokens, status) come from the database, never from the AI. |
| R14 | Most conversation happens in the Orchestrator chat. Agent pages are for browse and manage. |

---

## 6. Core loops

### 6a. Ask → route → run an existing sub-agent

```
 USER ──► ORCHESTRATOR: "do GST registration for ABC Traders"
              │
              ▼
   ┌─ ROUTER ──────────────────────────────────────────┐
   │ 1. keyword + saved examples match  (0 tokens)      │
   │ 2. unclear → small AI call (Haiku-class, few tok)  │
   └──────────────────────┬────────────────────────────┘
                          ▼
           [agent_suggest card]
           GST Agent › Registration  ✓ ready
           Last run 3 days ago · avg 1.1k tokens   ◄─ from DB
           [Run here]  [Open agent]  [Pick another]
                          │ Run here
                          ▼
           new RUN (own context) ─► [run_progress card in chat]
                          │
                          ▼
           sub-agent loads skill v3 (signature check)
                          │
           steps: replay … AI only on drift … checkpoints → YOU
                          ▼
           [field_review] → you submit → [result card]
```

### 6b. No sub-agent → Teach mode → save → place under an agent

```
 USER ──► ORCHESTRATOR: "renew LUT for ABC"
              │ router: no sub-agent found
              ▼
 [teach card] "I have not done 'LUT renewal' yet."
              [Tell me the steps] [Show me in Live view] [Upload a guide]
              │
              ▼
 you explain ─► orchestrator does it WITH you
               (live view, checkpoints, rule_confirm for new actions)
               every step and field recorded
              │
              ▼
          success? ──no──► [error card] what failed · [Try again] [Edit steps]
              │ yes
              ▼
 ┌──────────────────────────────────────────────────────┐
 │ [save_subagent card]                                  │
 │ New sub-agent: "LUT renewal"                          │
 │ Put it under:                                         │
 │  ◉ GST Agent        best match 92 %                    │
 │  ○ Exports Agent    also fits                          │
 │  ○ New agent: [______________]                         │
 │ Steps 11 · Checkpoints: Login, OTP, Submit (you)      │
 │ Next run: replay, about 0–2k tokens                   │
 │ [Review skill]  [Save and sign]  [Discard]            │
 └──────────────────────────────────────────────────────┘
              │ Save and sign
              ▼
 skill files written → KMS signature → sub-agent added ✓
 next time: 6a
```

How placement is scored: compare the new skill's domains, words and steps with each agent's existing sub-agents. Show the best match first. User always makes the final choice.

If no agent exists at all, the card offers only "New agent" with a suggested name.

### 6c. A run with checkpoints and live view

```
 RUN 205 · GST › Registration · ABC Traders
   │
   ▼
 for each step:
   RULE CHECK ── rule? use it │ no rule → AI proposes → (allow → user confirms once)
   STEP ROUTER ─ API → replay → AI (tokens only) → you
   LOG ───────── run_steps · ai_usage · audit
   │
   ├─ checkpoint LOGIN/CAPTCHA/OTP ─► [your_turn card] ─► Live view, you type
   │      tracing OFF · AI paused · DBOS waits (survives restarts)
   │      you click "Continue" ─► check page ─► next step
   │
   ├─ page changed ─► REPAIR (AI) ─► fix saved as draft skill version
   │
   ├─ value missing ─► [missing_data card] ─► you fill ─► saved to profile
   │
   ▼
 [field_review] every field shown (masked where needed) → you SUBMIT
   │
   ▼
 portal next steps (GST example):
   Aadhaar OTP link  or  GSK slot booking + visit  (15-day clock, reminders)
   DSC (company/LLP) or EVC (others) ─► you
   │
   ▼
 receipt (ARN) ─► masked evidence to S3 ─► [result card] ─► audit chain
```

Controls on every running run: **Pause**, **Take over**, **Stop**. Stop ends the run at once; the browser container is wiped.

---

## 7. Features and acceptance criteria

| # | Feature | User story | Acceptance criteria |
|---|---|---|---|
| F1 | Sign up / log in | As a user I sign up and log in with MFA. | MFA required. Session timeout 12 h idle. User A cannot read User B data (isolation tests pass). |
| F2 | API keys | As a user I add my own Anthropic key. | Add → **Test** (one small call) → save only if test passes. Shows label, provider, **last 4 chars**, status (active/spare/failed), created date. **Remove** deletes at once, writes audit, shows "also revoke it in the Anthropic console". Key encrypted with KMS envelope; decrypted only in AI proxy; never in logs, traces, browser. |
| F3 | Spend limit | As a user I set a monthly token or spend limit. | Warn at 80 %. Block new AI calls at 100 % (replay still works). Limit shown in side nav key status. |
| F4 | Spare key | As a user I add a backup key. | If main key fails (auth/limit), proxy switches to spare and shows a notice. |
| F5 | Orchestrator chat | As a user I type a task in one chat. | Answer is a template card in < 3 s for routing. Plain text only when no template fits. |
| F6 | Routing | As a user I get the right sub-agent. | Keyword/example match first (0 tokens). AI only if unclear. If many fit → `subagent_pick`. Logged with method and tokens. |
| F7 | Run existing sub-agent | As a user I run a saved sub-agent. | "Run here" starts a run with its own context. Signature checked before load; unsigned/changed skill blocks the run. |
| F8 | Teach mode | As a user I teach a new task. | Options: tell steps / show in live view / upload guide. All steps recorded. On success, `save_subagent` appears. |
| F9 | Placement | As a user I choose where a new sub-agent goes. | Card shows best-match agent with score, other options, and "New agent". User choice saved. |
| F10 | Skill signing | As a user I trust that a skill did not change. | Save signs a hash manifest of all skill files with KMS. Any file change fails verification. |
| F11 | Live view | As a user I see and type in the cloud browser. | Opens from the card or right panel. Typing works. Start < 10 s (warm pool). |
| F12 | Checkpoints | As a user I do the human steps. | Every checkpoint in R4 opens a `your_turn` card and a right-panel item. Trace off during checkpoint. AI cannot submit or pay. |
| F13 | Pause / Take over / Stop | As a user I control a run. | Pause stops after current step. Take over gives full input. Stop ends at once and wipes the container. |
| F14 | Replay + Repair | As a user my second run is fast. | Unchanged steps: 0 AI calls. Changed page: AI repair; fix saved as draft version; user approves. |
| F15 | Rule confirm | As a user I approve a new action once. | `rule_confirm` shows site, action, reason, source. Yes → saved rule. Next time no question. |
| F16 | Field review | As a user I check before submit. | Every filled field shown with its source. Sensitive values masked; reveal on click (logged). |
| F17 | Missing data | As a user I give a missing value. | `missing_data` card with typed input + validation (PAN/GSTIN/IFSC/etc.). Saved to profile with source "you". |
| F18 | Token usage | As a user I see tokens per run. | Each run shows input, output, cache read, cache write tokens, by step and purpose. Usage page: per day, month, agent, sub-agent. First-run vs replay share. Browser minutes and storage MB. **No money, no billing.** |
| F19 | Evidence | As a user I keep proof. | Masked screenshots, trimmed trace, receipt in S3 Mumbai. Download per run. Each item has a delete date. |
| F20 | Files | As a user I upload documents. | Upload to S3 (encrypted). Linked to a profile/context. Delete date shown. |
| F21 | Retention | As a user I set how long data stays. | Retention class per record type. Auto-delete job. Legal retention wins over user choice. |
| F22 | Right panel | As a user I see what needs me. | Your turn, Running, Recent. Counts from DB. Collapsible. |
| F23 | Notifications | As a user I learn when a checkpoint opens. | In-app bell + email. No client data in messages (only "Run 205 needs you"). |
| F24 | Audit | As a user I see what happened. | Every key, rule, skill, run action logged; hash chain; hourly chain head to S3 Object Lock. |
| F25 | Deadlines (GST) | As a user I do not miss the 15-day GSK window. | Deadline stored; reminders day 1, 7, 12, 14. |

---

## 8. Token usage (no billing yet)

| Field (table `ai_usage`, one row per AI call) | Example |
|---|---|
| user_id, run_id, step_no, subagent_id | u_12, r_205, 7, sa_gst_reg |
| purpose | `route` / `plan` / `repair` / `teach` / `skill_write` / `chat` |
| adapter, model | anthropic_key / bedrock_in, claude-sonnet-5 |
| input_tokens, output_tokens | 12 400, 850 |
| cache_read_tokens, cache_write_tokens | 9 000, 2 100 |
| at | timestamp |

Also per run: `browser_seconds`, `storage_bytes`. Store raw numbers only, never money. Prices change; billing later applies a price table to raw numbers.

---

## 9. API key settings

```
 SETTINGS › API keys
 ┌──────────────────────────────────────────────────────────┐
 │ Label    Provider   Key        Status      Actions        │
 │ Main     Anthropic  sk-…a7F2   ● Active    [Test] [✕]     │
 │ Backup   Anthropic  sk-…91Qe   ○ Spare     [Test] [✕]     │
 │ India    Bedrock    in. profile ○ Off      [Test] [✕]     │
 │ [+ Add key]                                               │
 │ Monthly limit: [ 2,000,000 ] tokens   Warn at: [ 80 ] %   │
 │ Default model: [ claude-sonnet ▾ ]                        │
 │ Get a key → console.anthropic.com                         │
 └──────────────────────────────────────────────────────────┘
```

| Action | Behaviour |
|---|---|
| Add | Paste → Test → save if pass. Full key never shown again. |
| Test | One tiny call. Shows ok / auth failed / rate limited. |
| Remove | Delete at once; audit; reminder to revoke at provider. |
| No key | Orchestrator shows the "Add your API key" empty state. Browse works; runs that need AI do not start. Pure replay runs still work. |
| Zero data retention | Not promised. ZDR is per Anthropic organisation by agreement. Notice tells the data owner that tokens (not real values) are processed outside India when the Anthropic adapter is used. |

---

## 10. Non-goals

| # | Not in this product |
|---|---|
| N1 | AI solving captchas, entering OTPs, signing DSC/EVC, paying or pressing final submit. |
| N2 | Scraping, bulk queries, bypassing portal limits or access controls. |
| N3 | Storing portal passwords, cookies or keystrokes. |
| N4 | Billing, invoices, plans (v1 only records usage). |
| N5 | Roles beyond "user" in v1. |
| N6 | Writing back to SharePoint, Zoho, Tally (connectors are read-only in v2). |
| N7 | Free-form AI-generated UI. All answers use templates. |
| N8 | Storing full Aadhaar numbers. |
| N9 | Replay on GST live portal before legal opinion (R11). |
| N10 | Using vendor clouds that send client data out of India. |

---

## 11. Success measures (pilot)

| Measure | Target |
|---|---|
| Real REG-01 runs to receipt (or "ready to submit" if R11 not cleared) | 10 |
| Run success without restart | ≥ 90 % |
| Active user time, second run vs first | < 30 % (GSK wait excluded) |
| AI calls on unchanged steps | 0 |
| Canary PII hits in AI requests, logs, traces | 0 |
| Routing answered with 0 AI tokens | ≥ 70 % of requests |
| Template answers vs plain text | ≥ 95 % templates |
| Open high security issues | 0 |
