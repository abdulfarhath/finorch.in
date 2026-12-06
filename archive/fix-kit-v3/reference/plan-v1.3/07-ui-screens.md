# 07 · UI Screens and Design System

Status: v1.3 plan · 20 Nov 2026 · Style: tables first, simple English (ASD-STE100).
Final names: Orchestrator · Agent · Sub-agent · Skill · Run · Checkpoint / Your turn · Teach mode · Template.
Product name: **Orchesh** (D-050). Reference design: `reference/design/orchesh-home-dark.png` (draft, Home screen). The VCFO export in `reference/design/` is **obsolete** (D-036 superseded) — do not copy its look, tokens or patterns.

---

## 1. Screen map

```
                         ┌───────────────────┐
                         │  HOME             │
                         │  Orchestrator chat│
                         └─────────┬─────────┘
   ┌────────────┬────────────┬─────┼──────┬──────────┬──────────┬──────────┐
   ▼            ▼            ▼     ▼      ▼          ▼          ▼          ▼
 AGENT       SUB-AGENT     SKILLS  RUNS   FILES     USAGE     SETTINGS   (cards
 page        page          list    list   uploads   tokens    keys       open
 (sub-agent  (skill,       + editor  │    evidence  browser   limits     these)
  list)       versions,              ▼              storage   rules
              rules, runs)       RUN SCREEN                   retention
                                 (steps + live view)          connections(v2)
                                     │
                                     ▼
                                 YOUR TURN / HAND-OVER
```

## 2. Navigation

| From | To | How |
|---|---|---|
| Any page | Home | Logo or "＋ New chat" |
| Side nav agent ▾ | Agent page | Click agent name |
| Side nav sub-agent | Sub-agent page | Click sub-agent |
| Card `agent_suggest` | Run (in chat) / Agent page | Run here / Open agent |
| Card `run_progress`, right panel Running | Run screen | Open live view |
| Right panel Your turn | Run screen (focused on checkpoint) | Open |
| Card `save_subagent` | Skill editor (draft) | Review skill |
| Side nav key status | Settings › API keys | Click |
| Card `error` KEY_FAILED | Settings › API keys | Fix key |

URL pattern: `/` · `/agents/:id` · `/subagents/:id` · `/skills` · `/skills/:id/v/:ver` · `/runs` · `/runs/:id` · `/files` · `/usage` · `/settings/:tab`.

---

## 3. Home (Orchestrator)

```
┌──────────────────┬────────────────────────────────────────┬───────────────────────┐
│ ◆ Orchesh    [«] │                                        │ 🔔  YOUR TURN (3)  [»] │
│ [＋ New chat]     │                                        │ 🔑 Run 204 · Sign in   │
│ 🔍 Search         │                                        │    site.com   [Open]   │
│                  │        What should I do today?         │ ✋ Run 199 · Submit    │
│ AGENTS           │                                        │    GST portal [Review] │
│ ▾ GST Agent      │  ┌──────────────────────────────────┐  │ ❓ Allow "fill form"   │
│    ● Registration│  │ Ask any task…                    │  │    on shop.com?        │
│    ● GSTR-3B     │  │ [📎] [Agent ▾] [Context ▾]   [▶] │  │       [Yes] [No]       │
│    ● LUT renewal │  └──────────────────────────────────┘  │ 📜 Skill v4 to sign     │
│ ▸ Shopping Agent │                                        │       [Review]         │
│ ▸ Reports Agent  │  Try:  ▸ GST › Registration            ├───────────────────────┤
│ [＋ New agent]    │        ▸ Shopping › Reorder            │ RUNNING (2)            │
│                  │        ▸ Teach me a new task           │ Run 205 Export report  │
│ RECENT CHATS     │                                        │  4/9 · AI · 6.2k tok   │
│ Export report    │                                        │  [Live] [❚❚] [■]       │
│ GST for ABC      │                                        │ Run 206 Book appt      │
│ Reorder groceries│                                        │  2/6 · replay · 0 tok  │
│                  │                                        ├───────────────────────┤
│ ──────────────── │                                        │ RECENT                 │
│ 📜 Skills         │                                        │ ✓ 198 Book appt  0.9k  │
│ 🕘 Runs           │                                        │ ✕ 197 Export     8k    │
│ 📁 Files          │                                        │ ✓ 196 Reorder    0.4k  │
│ 📊 Usage          │                                        │              [All →]   │
│ ⚙ Settings       │                                        │                        │
│ 🔑 Key ● · 62 %   │                                        │ 1.2 M tokens · month   │
│ 👤 You ▾          │                                        │                        │
└──────────────────┴────────────────────────────────────────┴───────────────────────┘
```

| Area | Content | Data source |
|---|---|---|
| Side nav | Agents ▾ with sub-agents (status dot: ● signed, ◐ draft, ○ never run), New agent, Recent chats, pages, key status dot + % of limit, user menu | DB |
| Center | Orchestrator chat; empty state shows greeting, ask box, 3 suggestions (most-used sub-agents + "Teach me") | DB |
| Ask box | Attach file, optional Agent picker, optional Context picker (client/project/none), send | — |
| Right panel | Your turn (checkpoints, rule confirms, skills to sign) · Running (step, method, tokens, Live/Pause/Stop) · Recent (status, tokens) · month tokens | DB, live push |
| Collapse | `[«]` collapses side nav to 56 px rail; `[»]` hides right panel | Saved per user |
| Bell | Notification list (same items as Your turn + finished runs) | DB |

---

## 4. Orchestrator chat with cards

```
┌──────────────────┬────────────────────────────────────────┬──────────────────┐
│ (side nav)       │ Orchestrator · "GST for ABC"           │ (right panel)    │
│                  │                                        │                  │
│                  │            do GST registration for ABC ▸│                  │
│                  │                                        │                  │
│                  │ ┌─ agent_suggest ──────────────────┐   │                  │
│                  │ │ GST Agent › Registration v3 ✓     │   │                  │
│                  │ │ For: ABC Traders                  │   │                  │
│                  │ │ Last run 3 d ago · avg 1.1k tok   │   │                  │
│                  │ │ [Run here] [Open agent] [Pick…]   │   │                  │
│                  │ └───────────────────────────────────┘   │                  │
│                  │                              Run here ▸ │                  │
│                  │ ┌─ run_progress ───────────────────┐   │                  │
│                  │ │ Run 205 ━━━━━░░░░ 3/12 ● running  │   │                  │
│                  │ │ ✓ Open portal   replay            │   │                  │
│                  │ │ ● Sign in       YOU               │   │                  │
│                  │ │ [Open live view] [Pause] [Stop]   │   │                  │
│                  │ └───────────────────────────────────┘   │                  │
│                  │ ┌─ your_turn (amber edge) ──────────┐   │                  │
│                  │ │ ✋ Sign in on the GST portal        │   │                  │
│                  │ │ [Open live view] [Continue]       │   │                  │
│                  │ └───────────────────────────────────┘   │                  │
│                  │ ┌──────────────────────────────────┐   │                  │
│                  │ │ Reply or give another task… [📎][▶]│   │                  │
│                  │ └──────────────────────────────────┘   │                  │
└──────────────────┴────────────────────────────────────────┴──────────────────┘
```

| Rule | Detail |
|---|---|
| Card order | Newest at bottom. `run_progress` cards update in place. |
| Many runs | Each run is its own card; runs never share context. |
| Long chats | Orchestrator keeps a short summary; old cards stay rendered from DB. |
| Teach mode | Happens in this chat (`teach` → recording run → `save_subagent`). |

---

## 5. Run screen (steps + live view)

```
┌──────────────────┬────────────────────────────┬─────────────────────────────────────┐
│ (side nav)       │ Runs / 205 · GST › Registration · ABC Traders      ● running     │
│                  ├────────────────────────────┼─────────────────────────────────────┤
│                  │ (icon) Registration v3      │ 🔒 Your session. AI can only type in │
│                  │ ━━━━━━━━━░░░░░  5 of 12     │    form fields. It cannot sign in,   │
│                  │                            │    enter OTP, submit or pay.         │
│                  │ ✓ 1 Open portal   replay 0 │ ┌─────────────────────────────────┐ │
│                  │ ✓ 2 Sign in       you    0 │ │ ● ● ●  🔒 services.gst.gov.in/…   │ │
│                  │   You, 11:02. Not seen.    │ │                                 │ │
│                  │ ✓ 3 New reg.      replay 0 │ │        LIVE VIEW (Steel)        │ │
│                  │ ● 4 Part A        repair   │ │                                 │ │
│                  │   Page changed. Fixing.    │ │   [AI is typing: field 3] ▸     │ │
│                  │   6.2k tokens              │ │                                 │ │
│                  │ ○ 5 Upload docs   replay   │ │                                 │ │
│                  │ ○ 6 Review        you      │ │                                 │ │
│                  │ ○ 7 Submit        you      │ │                 [Only you] Submit│ │
│                  │ Tokens 6.2k · 4 min        │ └─────────────────────────────────┘ │
│                  │ [❚❚ Pause] [✋ Take over]    │ Filled 13 of 21 fields              │
│                  │ [■ Stop]                    │                                     │
│                  │ ┌────────────────────────┐ │                                     │
│                  │ │ Tell it what to change ▶│ │                                     │
│                  │ └────────────────────────┘ │                                     │
└──────────────────┴────────────────────────────┴─────────────────────────────────────┘
```

| Element | Rule |
|---|---|
| Step row | Number, title, method chip (`API` `replay` `AI` `repair` `code` `you`), tokens, one-line note |
| Live row | Tinted with `hover` token; dot `accent-mid` |
| Checkpoint row | Amber (`warn`) chip "Your turn" |
| Live view | Steel viewer iframe; user can type; banner states what AI may do |
| Take over | Stops AI input; user drives; "Give back" button returns control |
| Stop | Confirm dialog (`danger` button inside dialog only) |
| Sensitive fields | Masked in our UI; the portal page shows real values only inside the isolated browser |

---

## 6. Your turn / hand-over screen

```
┌──────────────────┬────────────────────────────┬─────────────────────────────────────┐
│ (side nav)       │ Runs / 205 ……………………………………………………………  🟠 Your turn             │
│                  ├────────────────────────────┼─────────────────────────────────────┤
│                  │ Registration v3            │ ✓ All fields filled and checked.     │
│                  │ stopped at 11:09; AI will  │   AI has let go of the page.         │
│                  │ not touch the page again.  │ ┌─────────────────────────────────┐ │
│                  │ ✓ 1–6 done                 │ │        LIVE VIEW                │ │
│                  │ ┌────────────────────────┐ │ │   (form, totals visible)        │ │
│                  │ │ 🟠 YOUR TURN            │ │ │                                 │ │
│                  │ │ 1. Check the fields    │ │ │                                 │ │
│                  │ │ 2. Press Submit        │ │ │                       [Submit]  │ │
│                  │ │ 3. Do Aadhaar OTP/GSK  │ │ └─────────────────────────────────┘ │
│                  │ │ 4. Enter the ARN below │ │                                     │
│                  │ │ ARN [______________]   │ │                                     │
│                  │ │ [Save and finish]      │ │                                     │
│                  │ │ [I found a problem]    │ │                                     │
│                  │ └────────────────────────┘ │                                     │
└──────────────────┴────────────────────────────┴─────────────────────────────────────┘
```

---

## 7. Agent page (sub-agent list)

```
┌──────────────────┬──────────────────────────────────────────────────────────────┐
│ (side nav)       │ ← Agents                                                      │
│                  │ (icon) GST Agent                         [Rename] [Delete]    │
│                  │ Groups GST tasks. 3 sub-agents · 31 runs · avg 1.4k tokens    │
│                  │ ┌──────────────────────────────────────────────────────────┐ │
│                  │ │ Sub-agent      Skill  Status     Runs  Avg tok  Last run  │ │
│                  │ ├──────────────────────────────────────────────────────────┤ │
│                  │ │ Registration   v3     ✓ signed   24    1.1k     3 d ago   │ │
│                  │ │ GSTR-3B        v1     ✓ signed    6    2.3k     9 d ago   │ │
│                  │ │ LUT renewal    v1     ◐ draft     0    —        —         │ │
│                  │ └──────────────────────────────────────────────────────────┘ │
│                  │ [Run in orchestrator ▸]  [＋ Teach a new sub-agent]            │
└──────────────────┴──────────────────────────────────────────────────────────────┘
```

## 8. Sub-agent page

```
┌──────────────────┬──────────────────────────────────────┬──────────────────────┐
│ (side nav)       │ GST Agent › Registration              │ VERSIONS             │
│                  │ Skill v3 ✓ signed 12 Nov · KMS key …8f│ v3 ✓ current  12 Nov │
│                  │ Domains: gst.gov.in, services.gst…    │ v2 ✓          02 Nov │
│                  │ Tabs: [Steps] [Fields] [Rules]         │ v1 ✓          20 Oct │
│                  │       [Tests] [Runs]                   │ [Compare v2↔v3]      │
│                  │ STEPS                                  ├──────────────────────┤
│                  │ 1 Open portal          replay          │ RULES USED           │
│                  │ 2 Sign in              you  (LOGIN)    │ fill fields  ✓ allow │
│                  │ 3 New registration     replay          │ upload docs  ✓ allow │
│                  │ 4 Part A               replay+repair   │ submit       ✋ human │
│                  │ …                                      │ pay          ✋ human │
│                  │ [Run in orchestrator] [Edit skill]     ├──────────────────────┤
│                  │ [Duplicate] [Move to agent ▾] [Delete] │ LAST RUNS            │
│                  │                                        │ ✓ 205 1.1k · ✓ 198 0 │
└──────────────────┴──────────────────────────────────────┴──────────────────────┘
```

## 9. Skills page and editor

```
┌──────────────────┬──────────────────────────────────────────────────────────────┐
│ (side nav)       │ Skills                    [＋ Write] [⬆ Upload] [✨ Ask AI]    │
│                  │ 🔍 Search   Status [All ▾]  Agent [All ▾]                       │
│                  │ ┌───────────────┬─────┬────────────┬──────────────┬────────┐ │
│                  │ │ Skill         │ Ver │ Status     │ Sub-agent    │ Method │ │
│                  │ ├───────────────┼─────┼────────────┼──────────────┼────────┤ │
│                  │ │ gst-reg       │ v3  │ ✓ signed   │ Registration │ rep+AI │ │
│                  │ │ gst-lut       │ v1  │ ◐ to sign  │ LUT renewal  │ rep+AI │ │
│                  │ │ shop-reorder  │ v2  │ ✓ signed   │ Reorder      │ replay │ │
│                  │ └───────────────┴─────┴────────────┴──────────────┴────────┘ │
└──────────────────┴──────────────────────────────────────────────────────────────┘

 EDITOR  /skills/gst-lut/v/1   (draft)
┌──────────────────┬────────────────┬─────────────────────────────────────────────┐
│ (side nav)       │ FILES          │ SKILL.md                                     │
│                  │ ● SKILL.md     │ ---                                          │
│                  │ ○ recipe.json  │ name: gst-lut                                │
│                  │ ○ fieldmap.json│ description: Renew LUT on the GST portal     │
│                  │ ○ gates.json   │ domains: [gst.gov.in]                        │
│                  │ ○ rules.json   │ ---                                          │
│                  │ ○ tests.json   │ ## Steps …                                   │
│                  │                │                                              │
│                  │ CHECKS         │                                              │
│                  │ ✓ format ok    │                                              │
│                  │ ✓ no secrets   │                                              │
│                  │ ✓ no banned act│                                              │
│                  │ ⚠ tests 2/3    │ [Run tests] [Save draft] [Approve and sign]  │
└──────────────────┴────────────────┴─────────────────────────────────────────────┘
```

| Rule | Detail |
|---|---|
| Sign | Only possible when all checks pass. Signing creates a new version. |
| Banned actions | Captcha solve, OTP entry, payment, submit as AI step → check fails. |
| Upload | User's own `SKILL.md` folder (zip) → same checks → draft. |

## 10. Runs list

```
┌──────────────────┬──────────────────────────────────────────────────────────────┐
│ (side nav)       │ Runs   Status [All ▾]  Agent [All ▾]  Date [30 d ▾]  🔍         │
│                  │ ┌────┬───────────────────┬──────────────┬─────────┬──────┬────┐│
│                  │ │ #  │ Task              │ Sub-agent    │ Status  │Tokens│Time││
│                  │ ├────┼───────────────────┼──────────────┼─────────┼──────┼────┤│
│                  │ │206 │ Book appointment  │ Booker v4    │● running│ 0    │ 2m ││
│                  │ │205 │ GST for ABC       │ Registration │🟠 yours  │ 6.2k │ 4m ││
│                  │ │198 │ Book appointment  │ Booker v4    │✓ done   │ 0.9k │ 3m ││
│                  │ │197 │ Export report     │ (teach)      │✕ stopped│ 8k   │ 9m ││
│                  │ └────┴───────────────────┴──────────────┴─────────┴──────┴────┘│
└──────────────────┴──────────────────────────────────────────────────────────────┘
```

## 11. Files

```
┌──────────────────┬──────────────────────────────────────────────────────────────┐
│ (side nav)       │ Files     [⬆ Upload]   Type [All ▾]  Context [All ▾]           │
│                  │ ┌─────────────────────┬──────────┬──────────┬──────────────┐ │
│                  │ │ Name                │ Kind     │ From     │ Delete after │ │
│                  │ ├─────────────────────┼──────────┼──────────┼──────────────┤ │
│                  │ │ pan-card.pdf        │ upload   │ you      │ 17 Nov 2027  │ │
│                  │ │ run205-step4.png    │ evidence │ Run 205  │ 17 Nov 2034  │ │
│                  │ │ receipt-ARN.pdf     │ receipt  │ Run 205  │ 17 Nov 2034  │ │
│                  │ └─────────────────────┴──────────┴──────────┴──────────────┘ │
└──────────────────┴──────────────────────────────────────────────────────────────┘
```

## 12. Usage

```
┌──────────────────┬──────────────────────────────────────────────────────────────┐
│ (side nav)       │ Usage                                  Range [30 d ▾]          │
│                  │ Tokens 1.2 M · limit 2 M (62 %) · browser 6 h 20 m · 420 MB   │
│                  │ TOKENS BY DAY                                                 │
│                  │ ▁▂▅▃▂▁▁▆▂▁▃▅▂▁▁▃▂▁▂▅▃▂▁▁▆▂▁▃▅▂                                   │
│                  │ ┌───────────────────┬────────┬────────┬────────┬───────────┐ │
│                  │ │ Sub-agent         │ Runs   │ Tokens │ Avg    │ Replay %  │ │
│                  │ ├───────────────────┼────────┼────────┼────────┼───────────┤ │
│                  │ │ GST › Registration│ 24     │ 31k    │ 1.3k   │ 88 %      │ │
│                  │ │ (teach runs)      │ 5      │ 610k   │ 122k   │ 0 %       │ │
│                  │ │ Orchestrator route│ 140    │ 18k    │ 0.1k   │ —         │ │
│                  │ └───────────────────┴────────┴────────┴────────┴───────────┘ │
│                  │ Split: input / output / cache read / cache write              │
└──────────────────┴──────────────────────────────────────────────────────────────┘
```

No money is shown. Only raw counts (see 01-product-spec §8).

## 13. Settings

```
┌──────────────────┬──────────────────────────────────────────────────────────────┐
│ (side nav)       │ Settings                                                      │
│                  │ [API keys] [Limits] [Rules] [Retention] [Connections v2]      │
│                  │ [Account]                                                     │
│                  │ ── API keys ───────────────────────────────────────────────── │
│                  │ Label   Provider   Key         Status     Actions             │
│                  │ Main    Anthropic  sk-…a7F2    ● Active   [Test] [✕]          │
│                  │ Backup  Anthropic  sk-…91Qe    ○ Spare    [Test] [✕]          │
│                  │ India   Bedrock    in. profile ○ Off      [Test] [✕]          │
│                  │ [+ Add key]   Get a key → console.anthropic.com               │
│                  │ ── Limits ─────────────────────────────────────────────────── │
│                  │ Monthly tokens [2,000,000]  Warn at [80] %  Default model [▾] │
│                  │ ── Rules ──────────────────────────────────────────────────── │
│                  │ Domain           Action         Verdict   Since    [✕]        │
│                  │ shop.com         fill fields    ✓ allow   12 Nov              │
│                  │ gst.gov.in       submit         ✋ human   fixed (locked)       │
│                  │ ── Retention ──────────────────────────────────────────────── │
│                  │ Class        Period   Legal basis       Editable              │
│                  │ evidence     8 years  tax records (TBC)  no                    │
│                  │ uploads      1 year   —                  yes                   │
│                  │ token map    end of run —                no                    │
│                  │ ── Connections (v2) ───────────────────────────────────────── │
│                  │ Microsoft 365 / SharePoint  [Connect]  read-only              │
│                  │ Zoho Books                  [Connect]  read-only              │
│                  │ Google Drive                [Connect]  read-only              │
│                  │ Tally (local runner)        [Install runner]                  │
└──────────────────┴──────────────────────────────────────────────────────────────┘
```

## 14. Empty states

```
 NO API KEY (Home center)                     NO AGENTS YET (Home center)
 ┌──────────────────────────────────┐        ┌──────────────────────────────────┐
 │        🔑                         │        │        (icon)                     │
 │  Add your API key to start        │        │  You have no agents yet           │
 │  Orchesh uses your own Anthropic  │        │  Ask me any task. I will learn it │
 │  key. You pay Anthropic directly. │        │  with you once, then save it.     │
 │  [Add key]   How to get a key ↗   │        │  [Teach me a task]                │
 └──────────────────────────────────┘        └──────────────────────────────────┘

 SUB-AGENT NEVER RUN                          NO RUNS / NO FILES
 "Registration has no runs yet. [Run it]"     "Nothing here yet." + main action
```

## 15. Error / failed states

| State | Where | Look | Actions |
|---|---|---|---|
| Run stopped (rule stop / user stop) | Run card, runs list, right panel | Red chip `bad`, red edge on card | Try again · Open run |
| Run failed (repair failed twice) | Same | Red | Try again · Edit steps · Take over |
| Key failed | Side nav dot red, `error` card | Red dot | Fix key |
| Limit reached | Side nav %, `error` card | Red | Raise limit · Wait |
| Connection expired (v2) | `error` card | Red | Reconnect |
| Signature invalid | Sub-agent page, run blocked | Red | Review changes · Re-sign |
| Portal down | `error` card | Red | Retry later (auto-retry with backoff) |
| Waiting on you | Everywhere | Amber `warn` only | Open |

## 16. Mobile layout (< 768 px)

```
 ┌──────────────────────┐      ┌──────────────────────┐      ┌──────────────────────┐
 │ ☰  Orchesh      🔔 3 │      │ ← Agents   (drawer)  │      │ Run 205  🟠 Your turn │
 ├──────────────────────┤      │ ▾ GST Agent          │      │ [Steps] [Live view]  │
 │ Orchestrator chat    │      │   ● Registration     │      ├──────────────────────┤
 │ (cards full width)   │      │   ● GSTR-3B          │      │ live view, pinch zoom│
 │                      │      │ ▸ Shopping Agent     │      │ (typing works)       │
 │                      │      │ Skills · Runs · Files│      │                      │
 ├──────────────────────┤      │ Usage · Settings     │      │ [Continue] [Stop]    │
 │ [Ask any task…   ▶]  │      └──────────────────────┘      └──────────────────────┘
 ├──────────────────────┤
 │ 💬 Chat │ ✋ Yours │ ▶ Running │
 └──────────────────────┘
```

| Rule | Detail |
|---|---|
| Side nav | Left drawer (☰) |
| Right panel | Bottom tabs: Chat · Your turn · Running |
| Run screen | Tabs: Steps / Live view |
| Live view | Works on phone for OTP and review; long forms are better on desktop (show a hint) |

---

## 17. Design system

### 17.0 Current direction (D-050) — shadcn/ui dark + trackoffline palette

Style: shadcn/ui dark admin look (neutral zinc greys, thin borders, about 8–12 px radius, compact type). References from public internet sources only. Nothing from VCFO.

| Group | Token | Dark (default) | Light | Use |
|---|---|---|---|---|
| Surface | bg | #000000 | #F7F7F8 | Page background |
| | surface | #0D0D0F | #FFFFFF | Cards, side nav, panels |
| | surface-2 | #18181B | #F1F1F3 | Selected row, tab track, input well |
| Lines | border | #27272A | #E4E4E7 | Card and section edges |
| | border-strong | #3F3F46 | #D4D4D8 | Input box, focus area |
| Text | text | #FAFAFA | #18181B | Titles, values |
| | text-dim | #A1A1AA | #52525B | Body, labels |
| | text-faint | #52525B | #8E8E96 | Placeholders only |
| Brand | purple | #5F259F | #5F259F | Brand fills only (never text on dark) |
| | purple-bright | #7C3AED | #7C3AED | Primary button, focus ring 2 px |
| | purple-light | #A78BFA | #5F259F | Purple text / links on dark |
| | purple-dim | #3C1F63 | #EFE7F9 | Soft purple chip background |
| State | green | #00B8A3 | #00997F | Running live dot, done |
| | amber | #FFB800 | #9A6700 | **Your turn** |
| | red | #FF375F | #E11D48 | Stopped / failed |

| Item | Value |
|---|---|
| Font | Geist (fallback system-ui, Segoe UI, Roboto), 14–15 px body |
| Mono | Geist Mono / ui-monospace — numbers, versions, token counts |
| Animations | `live` pulse (opacity 1 → 0.4), skeleton pulse; off with reduced motion |
| Side nav | Sections split by a 1 px line; small-caps section titles; agent list in its own box; sub-agents nested with a left guide line |
| Avatars | Open — owner designs separately. Each agent has a colour + job icon; states: idle, working, your turn, done, stopped |

### 17.1 OBSOLETE — VCFO Spectrum tokens (kept only for history, D-036 superseded)


Source: `reference/design/vcfo-design-export/ds/vcfo-spectrum/tokens.json`. Keep the token names; drop VCFO/regulator-specific tokens from the product UI.

| Group | Token | Light | Dark | Use |
|---|---|---|---|---|
| Surface | canvas | #f6f8fb | #0b0c10 | Page background |
| | surface | #ffffff | #13151a | Cards, panels, dialogs |
| | raised | #f1f4f8 | #0f1115 | Input wells, tab tracks |
| | hover | #f4f6fa | #1a1d23 | Row hover, live step row |
| Lines | line | #e3e8ef | #242830 | Card edges 1.5 px |
| | line-2 | #cbd3de | #323742 | Control edges |
| Text | ink | #0a2540 | #f2f4f8 | Titles, values |
| | ink-2 | #3c4f69 | #b6beca | Body |
| | muted | #5e6e85 | #8e97a5 | Labels (4.5:1) |
| | faint | #8896a8 | #6b7482 | Placeholders only |
| Side nav | navy | #0a2540 | #0b1424 | Sidebar ground |
| | navy-ink / navy-faint | #c6d1e0 / #8fa3bf | — | Sidebar text / icons |
| | navy-on / navy-on-ink | rgba(122,114,255,.26) / #d9d6ff | — | Picked row |
| Action | primary (= btn) | #635bff | #7a72ff | The one action colour |
| | strong | #0a2540 | #f2f4f8 | Confirm/approve button |
| | danger | #d92d20 | #f04452 | Destructive, inside dialogs only |
| | focus | rgba(99,91,255,.24) | rgba(122,114,255,.32) | 4 px focus ring |
| State | accent / accent-soft / accent-mid | #4a3fe0 / #efeeff / #635bff | — | **Running / in progress** |
| | ok / ok-soft / ok-mid | #0b7a43 / #dff5e7 / #16a34a | — | **Done** |
| | warn / warn-soft / warn-mid | #9a4d00 / #fff0d9 / #f59e0b | — | **Your turn (waiting on a person)** |
| | bad / bad-soft / bad-mid | #c0182f / #ffe6e9 / #e11d48 | — | **Stopped / failed** |
| | idle / idle-soft / idle-mid | #4e5d73 / #edf0f5 / #94a3b8 | — | Idle / not started / draft |
| | teal / teal-soft | #06708c / #dff3f9 | — | Queued / waiting on system (portal, GSK date) |
| Banners | info / info-soft / info-line | #0a5fc2 / #e8f1fd / #bfd8f7 | — | Info banner ("Your session…") |
| | caution / caution-soft | #7a4100 / #fff6e0 | — | Warning banner |
| Brand | brand | #f26b1d | #ff7a2e | Logo only, never a button (replace with Orchesh brand) |

| Item | Value |
|---|---|
| Fonts | Sans: Roboto, Helvetica Neue, Arial. Mono: Roboto Mono (step ids, URLs, keys last 4). |
| Type scale | display 40/48 700 (landing only) · title 28/36 500 (one per page) · greeting 22/28 500 · heading 20/28 500 · card-title 15/22 500 · body 14/22 400 · small 13/20 400 |
| Spacing | 4 · 8 · 12 · 16 · 20 (card padding) · 24 · 28 (page top) · 32 (page side) · 40 · 48 |
| Radius | 6 px everywhere (cards, buttons, chips, inputs). 4 px marks. 3 px thin bars. |
| Sizes | Sidebar 248 px (rail 56 px) · top bar 60 px · row 44 px · button 36 px (small 30) · chip 24 px high, 104 px wide |
| Shadows | float (menus, toasts) · dialog · control hairline · shine on primary/strong buttons |

### 17.2 What to keep and change from the design export

| Part of the export | Verdict | Change |
|---|---|---|
| Side nav + chat center + right panel | ✅ Keep | Right panel holds Your turn / Running / Recent (not fixed sub-agent list) |
| Run screen (steps left, live browser right, Pause / Take over / Stop) | ✅ Keep | Add method chip + tokens per step |
| Hand-over screen ("Your turn", only you submit) | ✅ Keep | General wording; receipt field label from skill |
| Method badges ("Runs through APIs", "Works in the browser") | ✅ Keep | Expand to `API · replay · AI · repair · code · you` |
| States page (running, waiting, failed, blocked, idle, empty) | ✅ Keep | Map to tokens in §17.3 |
| VCFO Spectrum tokens | ✅ Keep | Drop `reg-*`, `violet` (MCA owner), SBC `info` owner meaning; replace brand |
| Agent icon style (mascot + badge) | 🔁 Change | Generic agent glyph + user-chosen colour/emoji badge per agent |
| 6 fixed agents A1–A6, fixed sub-agents | 🔁 Change | User-created agents and sub-agents |
| VCFO nav (Today, Work, Compliances, Registrations, People, Email…) | 🔁 Change | Agents ▾ · Recent chats · Skills · Runs · Files · Usage · Settings |
| "Manager", "Approvals", "Tell an admin" | 🔁 Change | One role; "Your turn"; "Fix in Settings" |
| "Pick a client first" | 🔁 Change | Optional **Context** picker (client / project / none) |
| Sample data labels | ❌ Remove | — |
| Skills page, save_subagent, tokens, API keys, rules confirm | ➕ Add | Not in export |

### 17.3 State colour rules

| State | Token | Rule |
|---|---|---|
| Running / in progress | accent | Dot + chip; live step row tinted `hover` |
| Done | ok | Check icon + chip |
| **Your turn (waiting on a person)** | **warn (amber)** | **Amber is used ONLY for a step that waits on a person.** |
| **Stopped / failed** | **bad (red)** | **Red is used ONLY for a stopped or failed run/step, a failed key, or a broken signature.** |
| Waiting on system (queued, portal date, GSK appointment booked) | teal | Not amber: the person need not act now |
| Idle / draft / never run | idle | Grey |
| Destructive buttons | danger | Only inside confirm dialogs |

### 17.4 Icons

| Item | Rule |
|---|---|
| Set | Lucide (MIT) line icons, 16/20 px, 1.5 px stroke |
| Agent icon | Generic agent glyph in a circle; user picks colour (from a 8-colour safe set) and optional emoji badge |
| Sub-agent icon | Agent icon small + 2–4 letter monogram (e.g. "REG") |
| Method chips | `API` code-brackets · `replay` repeat · `AI` sparkle · `repair` wrench · `code` function · `you` person |
| Checkpoints | key (login) · hash (OTP) · shield (captcha) · pen (DSC/EVC) · card (payment) · send (submit) |
| No brand logos of third parties inside agent icons | — |

### 17.5 Accessibility

| # | Rule |
|---|---|
| X1 | WCAG 2.2 AA. Text contrast ≥ 4.5:1 (muted is the lowest allowed for text; faint only for placeholders). |
| X2 | State never by colour only: always icon + word ("Your turn", "Stopped"). |
| X3 | Full keyboard use: Tab order side nav → chat → right panel; `/` focuses ask box; `Esc` closes drawers. |
| X4 | Focus ring 4 px `focus` token on every control. |
| X5 | Live regions (`aria-live="polite"`) for run progress; `assertive` for new "Your turn". |
| X6 | Targets ≥ 36 px desktop, ≥ 44 px mobile. |
| X7 | Live view has a text description of the current step for screen readers. |
| X8 | Respect `prefers-reduced-motion` (no progress animations). |
| X9 | Dark theme uses the `dark` token values. |
