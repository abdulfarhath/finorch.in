# PLAN.md — Orchesh v3 (the fixed plan)

Tables first, simple English. Base = owner's plan v1.3 + `DECISIONS.md`.

## 1. What Orchesh is

| Item | Text |
|---|---|
| One line | You give an order to the **Commander**. It sends the order to the right **Officer** and **Soldier**, or it **learns the task with you** (Training). Next time the soldier does the task fast, by replay, with few AI tokens. |
| Where work happens | In your own browser (Chrome/Edge), through the **Orchesh extension**. The AI clicks and types in your real tab. You watch it there. |
| You do | Login, captcha, OTP, Aadhaar, DSC, EVC, payment, final submit (the **gates**). |
| AI does | Everything else, step by step. |
| First example | GST REG-01 (new GST registration). The product is general: any website task can become a soldier. |
| Users | One role. Each user sees only own data. Own Anthropic API key (BYOK). |

## 2. Words (UI) and code names

| UI word | Code name | Meaning |
|---|---|---|
| Commander | orchestrator | The chat. Routes orders, starts training, places new soldiers. Does not do tasks itself. |
| Officer | agent | A group for one area of work (GST, Shopping, Reports, HR). |
| Soldier | subagent | One task (e.g. Registration). Runs one saved, signed skill version. |
| Skill | skill | The saved files behind a soldier: steps, value names, gates, rules. |
| Session | session | One piece of work in the chat: its files, its values, its runs. Stored; open it again to reuse. |
| Run | run | One use of a soldier (or one training run). |
| Your turn | gate | A step only you do. |
| Training | training run | First run of a new task: the AI does it with you and saves each step. |
| Replay | replay | Doing a saved step again with no AI. |
| Repair | repair | AI fixes one saved step that broke because the page changed. |

All UI words live in `packages/shared/src/terms.ts`.

## 3. The three loops

### 3.1 Order → existing soldier → run (replay)

```
 you: "GST registration for Sai Textiles" (+ attach PAN card, deed)
   |
   v
 COMMANDER router: keywords + saved examples (0 tokens) -> small AI only if unsure
   |
   v
 [agent_suggest]  GST officer / Registration soldier, v3, avg 1.1k tok  [run here]
   |
   v
 RUN (session = Sai Textiles registration)
   for each saved step:
     gate? -> YOU in the tab -> [i entered it, continue] -> code checks page
     resolve target: cache -> label rules -> AI (labels only)
     value needed? -> from session; missing -> [missing_data] in chat -> saved to session
     act in your tab (extension) -> code checks the expected result
     page changed? -> REPAIR (AI) -> fixed step to cache (or new version if big)
   |
   v
 [field_review]  every value + its source (session file / you)  -> YOU submit
   |
   v
 [result]  receipt / ARN + masked evidence + tokens for this run
```

### 3.2 Order → no soldier → TRAINING (the AI does it, saves every step)

```
 you: "Renew LUT for ABC Traders"
   |
   v
 COMMANDER: no soldier  ->  [teach] card
   "I open the portal in your browser and do the steps.
    You do login, OTP and submit. I save every step."
   [start training]   [upload a guide]   [i will show you]
   |
   v  start training
 site rule check (new site -> [rule_confirm] once)
   |
   v
 TRAINING RUN in your tab (extension)
   loop until the goal is reached:
     1 snapshot the page (labels, roles, states; NO values)
     2 EXPLORER AI picks ONE action toward the goal
         CLICK / TYPE(value name) / SELECT / UPLOAD(file name) / SCROLL / WAIT
         OPEN(url on an allowed site) / ASK(value) / GATE(kind) / DONE / STUCK
     3 code checks the action (target exists, site allowed, value name known)
     4 extension does it; code checks the result
     5 OK  -> SAVE the step (intent, target label, value name, expected result)
        ASK -> [missing_data] in chat -> value saved in the session
        GATE-> YOU act in the tab -> [continue] -> saved as a gate step
        fail 3x / STUCK -> "do this one step yourself" -> extension records it
                           -> saved as a step -> the AI goes on
   |
   v  DONE (goal reached; final submit was YOURS)
 [save_subagent]  name, steps, gates, "put it under: GST officer 92 %"
   [save and sign]
   |
   v
 new soldier v1 (signed)  ->  next time: loop 3.1 (replay, ~0–2k tok)
```

### 3.3 A gate (your turn)

```
 step needs login / captcha / OTP / Aadhaar / DSC / EVC / payment / submit
   -> run waits (state in Postgres, survives restarts)
   -> AI is OFF, no snapshot, no screenshot, keys are not read
   -> [your_turn] in chat + right panel + extension side panel
   -> you act in the real tab -> [i entered it, continue]
   -> code checks the page -> next step
```

## 4. Architecture (v1)

```
 USER'S PC
 +-------------------------------------------------------------+
 | Chrome / Edge                                                |
 |  Orchesh web app (commander chat, runs, officers, settings)  |
 |  Orchesh extension (MV3): side panel, snapshot, executor,    |
 |    gate detector, step saver, manual-step recorder           |
 |  portal tab  <---- AI acts here, you watch, you do gates     |
 +-------------------------------+------------------------------+
                                 | WebSocket, per-run token
 ============ AWS ap-south-1 (Mumbai) ==========================
 +-------------------------------v------------------------------+
 | ONE APP SERVICE (Next.js + TS)                               |
 |  commander + router | run state machine | explorer loop      |
 |  resolver + cache | AI proxy (user key) | vault (sessions)   |
 |  skills (save, sign) | rules | templates | usage             |
 +----------+---------------------------+-----------------------+
            v                           v
      Postgres (RLS)               S3 (session files, receipts,
                                   masked evidence)
            |
            v  labels + value names only
      Claude API (user's own key)
```

## 5. Rules (the builder keeps these true)

| # | Rule |
|---|---|
| R1 | One role; each user sees only own data (RLS on `user_id`). |
| R2 | The AI never sees, types or stores a real value. It names a value (`session.pan`); code types it. |
| R3 | The AI sees labels, roles, states and static page text only. |
| R4 | Gates are always the user's. The AI cannot pay, sign or enter OTP/captcha. Owner 6 Dec (M12): **login**: code fills the user name and the saved password from the vault (the AI never sees either; R2/R3 stay), the user types the captcha and presses Login (D-cc1). **Final buttons**: Next / Continue / Save = the agent clicks; Submit / Send / File (SUBMIT) = the agent asks in chat "Click <label> on <site>?" [Yes] [No, do this instead] and clicks only on Yes (D-cc2, replaces D-108). Payment, OTP, captcha, DSC / EVC signing never become approvable. |
| R5 | New site action → AI proposes a rule → user confirms once → saved. Unsure = human. |
| R6 | Step order at run time: replay (cache) → label rules → AI → you. |
| R7 | Code owns the loop. One AI action per turn. Max 3 tries per step, then you. |
| R8 | Each soldier version is hashed and signed; the run checks it first. |
| R9 | All stored data in AWS Mumbai, encrypted. |
| R10 | AI answers are templates `{t, v, data}`; facts come from the database. |
| R11 | Every AI call writes one `ai_usage` row (per run and session). No billing. |
| R12 | Government portals follow `ORCHESH_GOV_AUTOMATION` (`off` = copy buttons only; `fill` = AI fills, you do every gate and submit). |

## 6. Screens (see `docs/product/UI.md` and `pre-cleanup-2026-12-06:archive/design-old/screens/`)

| Screen | File |
|---|---|
| Command deck (home) | `Main.html` |
| Commander chat: route + missing data | `Commander.html` |
| Commander chat: training offer (teach card) | `Train.html` |
| Training run (AI does it, steps saved) | `RunTraining.html` |
| Run: your turn | `RunYourTurn.html` |
| Field review before submit | `FieldReview.html` |
| Run result | `RunResult.html` |
| Runs list | `Runs.html` |
| Officers + soldiers | `Officers.html` |
| Soldier page | `Soldier.html` |
| Save new soldier (placement) | `SaveSoldier.html` |
| 17 answer templates | `Templates.html` |
| Session data | `Session.html` |
| Usage | `Usage.html` |
| Settings: keys | `SettingsKeys.html` |
| Settings: site rules | `SettingsRules.html` |
| Files | `Files.html` |
| Sign in | `SignIn.html` |
| Welcome (first time) | `Welcome.html` |
| States | `States.html` |
| Extension: training | `ExtTraining.html` |
| Extension: your turn | `ExtYourTurn.html` |
| Extension: AI stuck, you do one step | `ExtStuck.html` |
| Extension: replay + repair | `ExtReplay.html` |

## 7. Not in v1

| Item | When |
|---|---|
| Cloud browser (Steel / Cloudflare) | v2, behind `BrowserProvider` |
| api-anything Tier 0 (read-only API calls) | v2 |
| Connectors (SharePoint, Zoho, Tally), local runner | v2 |
| Bedrock India adapter | v2 |
| Teams, billing, mobile layout | Later |
