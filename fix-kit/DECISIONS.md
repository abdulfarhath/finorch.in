# DECISIONS.md — final decisions for the fix (owner-approved, 23 Nov 2026)

These decisions are binding. They replace anything different in `reference/` and in the
current code. If code or an old doc disagrees with this file, this file wins.

| ID | Decision | Source | Replaces in the old build |
|---|---|---|---|
| F-01 | **Base = the owner's original plan (v1.3)**, with only the changes in this file. | Owner, 23 Nov | Plan v2.1 as a whole |
| F-02 | **New task = Training.** The commander opens the website in the user's own browser and the **AI does the task step by step**. Every step that works is **saved at once**. The user does only the gates. Next time the soldier **replays** the saved steps. | Owner (original idea) | "Teach by demonstration" (user does the task by hand, recorder watches) |
| F-03 | Training fallbacks: (a) AI stuck 3 times on one step → the user does **that one step**, the extension records it, the run goes on with the AI. (b) "I will show you" (full manual demo) and (c) "upload a guide" stay as **options**, not the main path. | Owner | Recorder as the only path |
| F-04 | **Browser = Orchesh extension in the user's own Chrome/Edge.** The AI acts in the user's real tab; the user watches it there. No cloud browser in v1 (v2 option behind `BrowserProvider`). | Owner, 21 Nov | — (kept) |
| F-05 | **No client segregation.** Delete clients, client profiles, client fields, per-client consent, tasks table, deadlines. **Data lives in a Session**: files the user attaches and values the user types (or the AI asks for). Session data is stored (encrypted) and can be reused by opening the session again. | Owner, 23 Nov | `clients`, `client_fields`, `consents`, `tasks`, `deadlines`, Clients pages, Queue |
| F-06 | **UI names: Commander / Officer / Soldier.** Code names stay `orchestrator` / `agent` / `subagent` (no big rename in code). All UI words come from one file `packages/shared/src/terms.ts`. | Owner, 23 Nov | Orchestrator/Agent/Sub-agent labels |
| F-07 | **Look = the Hallmark (Lumen) home screen + the avatars.** Use `design/css/hallmark.css`, `design/css/screens.css`, `design/avatars/`, `design/screens/`. Where the Lumen design system forbids avatars or rank words, **ignore that rule**. | Owner, 21–23 Nov | Plain shadcn look; tile avatars (A-07) |
| F-08 | **All 17 answer templates** from the original plan (`plan/TEMPLATES.md`). The AI returns `{t, v, data}` only. | Original plan | 8 cards |
| F-09 | **No autonomy slider.** The AI does all non-gate steps; the user checks fields (`field_review`) before submit. | Owner, 23 Nov | Slider (suggest / fill+pause / fill all) |
| F-10 | **Home = Command deck** (commander greeting, order box, route of last order, officers, right panel: your turn, on mission, tokens). No Queue page. A **Runs** page lists runs. | Owner (Hallmark screen) | Queue page, table-first home |
| F-11 | **Privacy: the AI never sees values.** It sees labels, roles, field states and static page text. Values are typed by code from the session at the last moment. | Original R3 (made stronger) | — (kept) |
| F-12 | **Saved steps are semantic** (intent + target label + value name + expected result), with a resolver cache, so a renamed label does not break the soldier. Small fixes go into the cache. A real change (new field, new gate, new site) makes a **new soldier version** that the user saves. | Kept from review | — (kept) |
| F-13 | **Usage = tokens per session and per run** (input, output, cache). No billing. | Owner | Usage-by-day charts, limits pages |
| F-14 | **API keys:** add / test / remove, a spare key, one monthly token limit with a warning at 80 %. | Original F2–F4 | — |
| F-15 | **Site rules:** AI proposes, user confirms once, saved. Gates (login, captcha, OTP, Aadhaar, DSC, EVC, payment, final submit) are always the user's. | Original R4, R5 | — (kept) |
| F-16 | **Government portals:** env `ORCHESH_GOV_AUTOMATION` = `off` (default: copy buttons only, "prepare + check") or `fill` (AI fills, the user still does every gate and submit). The owner switches it. | Original R11 | — (kept, now with `fill`) |
| F-17 | **Remove extras not asked for:** 9 retention classes (use one setting: delete session data after N days, default 90), hash-chain audit (use a plain audit log), incidents table, weekly terms watch, extension device list page, usage-by-day charts, cost/risk docs in the app. | Owner, 23 Nov | Those items |
| F-18 | **Evidence:** masked screenshot before submit + the receipt. Nothing is captured during a gate. | Original F19 (made smaller) | 3-moment rule |
| F-19 | **Build mode:** no questions, no approvals, no tests; "done" = typecheck + build pass. Major choices go into `FIX_DECISIONS_TAKEN.md`. | Owner, 21 Nov | — (kept) |
| F-20 | **Do not touch** what already works and is in this plan (auth, MFA, keys, AI proxy, vault, value-blind snapshot, extension transport, resolver, gate detector). Change it only where a FIX item says so. | Planner | — |
