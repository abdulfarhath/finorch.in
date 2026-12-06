# E2E_FINDINGS.md — real app + real extension, driven in a real browser

Date: 2026-11-23. Branch `fix-kit-v3`. Dev server `pnpm dev` (localhost:3100, dev auth bypass = demo user),
simulator on localhost:4000, the unpacked extension (`apps/extension/dist`, built with `APP_URL=http://localhost:3100`)
in Playwright Chromium (persistent profile, headless "new" mode), side panel driven through CDP.
Screenshots: `.data/e2e-shots/` (git-ignored, inside the repo). `pnpm db:seed` was NOT used.

No real account was used or created. No sign-in, payment, purchase or final submit was done on a real site. The fake
gates of the simulator (sim_user / captcha 7XK2QF / OTP 123456) were done by the test script.

## Summary

| Result | Count | Scenarios / steps |
|---|---|---|
| pass | 9 | S0, S1, S2, S3, S6, S7, S8, owner bug "send email" (site choice), owner tests 2–4 (AUTO) |
| fail (not fixed) | 1 | S4 replay with a new search term (B16) |
| blocked | 1 | S5 Myntra: the site refuses the headless browser (ERR_HTTP2_PROTOCOL_ERROR), see B17 |

Tokens used by this job (`ai_usage`, all purposes): 492,191 − 265,159 = **227,032** (budget 500,000).

## S0 — smoke test of every nav page

| Step | Result | Evidence | Bug |
|---|---|---|---|
| command deck, chat, runs, skills, templates, officers, sessions, new session, files, usage, settings (keys, rules, security, pair), welcome, teach, side panel | pass after fixes | `01-s0_*.png` … `17-s0-panel.png` | B1, L1, L2, L3 |
| officer soldier counts and session file/value/run counts | were always 0, fixed | `06-s0_agents.png`, `07-s0_sessions.png` | B1 |
| runs table hid the state column; sign-out button squashed to a tall oval; favicon 404 | fixed | `03-s0_runs.png` | L1–L3 |

## S1 — auto-pairing (D-96)

| Step | Result | Evidence | Bug |
|---|---|---|---|
| fresh profile: the app pairs the browser by itself | pass | `01-s1-panel-fresh.png` | — |
| storage cleared, app reloaded: pairs again | pass | `03-s1-app-repaired.png`, `04-s1-panel-repaired.png` | — |
| browser relaunched (storage.session gone): pairs again, then a start goes through in one go | pass | log | — |
| many fresh launches: "too many pairing tries" after 5 codes in 10 min | pass (the limit works as designed) | log | — |
| side panel kept a stale "not paired" line | fixed | — | B14 |

## S2 — training on the simulator (A1–A6)

| Step | Result | Evidence | Bug |
|---|---|---|---|
| A1 order with no soldier → teach card → start training | pass (after B2) | `01-s2-order.png`, `02-s2-after-start.png` | B2 |
| A2 gates (captcha / OTP) in chat + right panel + side panel; the script does the fake gate | pass | `05-s2-panel-gate-captcha.png` | — |
| A3 ASK → order-values → missing_data card, answered on the card | pass (after B3, B4) | `07-s2-ask.png`, `08-s2-after-ask-card.png` | B3, B4 |
| A4 STUCK / 3 failed tries → one human step, recorded once | pass (after B7) | `09-s2-panel-human-step.png` | B7 |
| A4b chat "continue" pressed during a human step | was a bug: the run went on and the step vanished; fixed | `18-s2c-chat-continue-on-stuck.png` | B8 |
| A5 end → save_subagent card → save page → save and sign → soldier "sim part a fill" under gst | pass | `13-s2-save-page.png`, `14-s2-after-sign.png`, `19-s2c-soldier.png` | — |
| A6 run page during and after the run; tokens of the run | pass (after B6) | `10-s2-run-page-done.png` | B6 |
| reply typed in the order box while a run waits for values | pass as designed: the reply is not stored (values go through the card only), the card is shown again | chat text | F6 |

## S3 — replay (A7)

| Step | Result | Evidence | Bug |
|---|---|---|---|
| "sim part a fill" with a new value (Fakeco Two) → replay | pass: 0 AI calls for steps, route + order-values only (304 in / 63 out), 5 steps by rule, 4 yours, 1.1k tok | `16-s3-replay-start.png`, `20-s3-sim-after-replay.png`, `21-s3-result-page.png` | — |
| unlabeled links saved with the page heading as label → replay blocked / ambiguous | fixed (positional label) | — | B9 |
| step 6 blocked: the training's human step was a URL navigation | open (see "still does not work") | run page | F2 |

## S4 — new public site: "search wikipedia for pant", then replay with "shirt"

| Step | Result | Evidence | Bug |
|---|---|---|---|
| order → teach → rule_confirm card (terms not readable, "decide yourself") → allow → training goes on by itself | pass | `02-s4-after-start.png`, `03-s4-after-allow.png` | — |
| training takes "pant" from the order, searches, lands on /wiki/Pant; 2 steps, 15.8k tok; save and sign | pass | `04-s4-wiki.png`, `05-s4-save-page.png`, `06-s4-soldier.png` | B15 (officer name) |
| replay "search wikipedia for shirt" | **fail**: after typing "shirt" the search box's suggestion list changes the page signature on the same URL → "portal page changed (new page signature)" pause, 3 repairs (~11k tok), tab ends on a search with an empty term | `07-s4-replay-wiki.png`, `08-s4-replay-chat.png`, `09-s4-replay-runpage.png` | B16 |

## S5 — Myntra "order a pant" (stop before sign-in / checkout)

| Step | Result | Evidence | Bug |
|---|---|---|---|
| "order a pant" with myntra.com allowed → "Opening Myntra (www.myntra.com) for this order." (AUTO, no card) | pass | chat text | — |
| www.myntra.com in the run tab | **blocked**: ERR_HTTP2_PROTOCOL_ERROR in the headless browser (bot block). One page load, no retry loop. | `s5-myntra.png` | — |
| the run then sat in "queued" with no message | fixed: 3 retries, then the run pauses with "The page of www.myntra.com did not load in the run tab …" | `s5-myntra-paused-card.png` (card taken before the paused wording fix) | B17 |
| tokens per step on Myntra | not measured in this job (blocked). From the owner's earlier runs in `ai_usage`: "need to order pant on myntra" 67.3k explore tokens / 8 steps = 8.4k per step; "order tshirt on myntra" 106.9k / 13 steps = 8.2k per step | SQL | — |

## S6 — leaving the allowed site (away your-turn)

| Step | Result | Evidence | Bug |
|---|---|---|---|
| Gmail training: mail.google.com redirects to accounts.google.com → "your turn: sign in" card, nothing typed there | pass | `site-1-google.png`, chat text | — |
| the card said "back on en.wikipedia.org" (the run had picked the user's Wikipedia tab, not its own loading tab) | fixed | chat text | B20 |
| after the fix: one tab, "I continue by myself when the tab is back on mail.google.com." | pass | chat text | — |

## S7 — failure paths

| Step | Result | Evidence | Bug |
|---|---|---|---|
| extension not connected (plain browser, no extension) → start | pass after fix: "Not started: the Orchesh extension did not answer in this browser …"; the run is ended | `s7-noext.png` | B19 |
| reply in the order box while a run waits | pass (see S2; and the site question, below) | — | — |
| order starting with `/` while a run waits ("/search wikipedia for shirt") | pass: routed as a new order to the Wikipedia soldier | chat text | — |
| stop from the chat card, stop from the side panel, stop on the run page | pass | `03-s7-stop-from-card.png` | — |
| pause / resume on the run page | pass | log | — |
| "i entered it, continue" in the chat (not the side panel) on a replay gate | **was a bug**: the extension kept its gate and refused every act ("gate"), the run stalled while the server re-sent WAIT every ~1.5 s. Fixed (new `gate_closed` frame); after the fix the replay went on to the OTP gate and the values card | frames log | B18 |
| server restart mid-training | pass: the run reconnected and finished | log | — |
| stale-run reaper: leaves a fresh run alone, ends the 30-min-old one after restart | pass | log | — |

## S8 — sessions, files, settings, usage, templates

| Step | Result | Evidence | Bug |
|---|---|---|---|
| demo session → add file → generated fake PDF (`FAKE TEST DOCUMENT - Fakeco Test Pvt Ltd`) → upload | pass: listed as `file.fake_test_doc`, 631 b; "No known values found in the file." | `02-s8-session-addfile.png` | — |
| files page lists it; download returns 200 application/pdf, 631 bytes, `%PDF-1.4` | pass | `03-s8-files.png` | — |
| settings → keys → "test" on the working key (never removed) | pass: "Anthropic accepted this key." | `05-s8-keys-test.png` | — |
| settings → rules: change discord.com stop → you do it → stop (Myntra rules not touched) | pass (DB verdict human, then stop) | `06-s8-rules.png` | — |
| usage page total vs `ai_usage` for the month | pass: page 492,173 = SQL for the demo user 492,173 (the other 18 tokens belong to another user, hidden by RLS) | `07-s8-usage.png` | — |
| templates gallery | pass: all 17 render (01 agent_suggest … 17 text), no page error; sample officer was "sample officer officer", fixed | `08-s8-templates.png` | B15 |

## Owner bug: "send email" and the site question (coordinator messages 1 and 2)

| Step | Result | Evidence | Bug |
|---|---|---|---|
| "send email" (no mail site allowed) → start training → ONE card "Where should I do this?" with buttons Gmail — mail.google.com / Outlook — outlook.live.com and an "another site" field | pass | `site-1-options-card.png` | B13 |
| reply "its for gmail" in the order box → selects Gmail with no AI call (option name match), never a new order | pass | chat text | B13 |
| rule card for mail.google.com → "yes, allow always" → training opens Gmail by itself → stops at the Google sign-in away card | pass | `site-1-google.png` | — |
| "send email" again (mail.google.com allowed) → "Opening Gmail (mail.google.com) for this order." → straight to the sign-in away card | pass (AUTO) | chat text | — |
| "order a pant" (Myntra allowed) → "Opening Myntra (www.myntra.com) for this order." | pass (AUTO) | chat text | — |
| "send sick leave email from gmail" → AUTO to Gmail | pass | chat text | — |
| card-field variant: "post a short message to my team chat" → card (Slack / Microsoft Teams / Google Chat) → typed `discord` in the card field → "Opening Discord (discord.com)" → rule card (AI proposes stop) → stop chosen | pass | `site-2-options-teamchat.png` | — |
| the old free-text question card is never shown with the options card; the same order again does not stack a second card | pass by code path (one card per pending order, `siteAsks` per chat) | — | — |

## Bug table

| Id | What the owner sees | Root cause (file:function) | Fix commit | Re-test |
|---|---|---|---|---|
| B1 | Officer soldier counts and session counts always 0 | `apps/web/src/lib/shell-data.ts:loadOfficers`, `lib/sessions.ts:listSessions` — Drizzle prints columns unqualified, the correlated subquery compared the inner table with itself | 8bbbabd | pass |
| L1–L3 | Runs table hid "state"; sign-out button a tall oval; favicon 404 | `RunsTable.tsx`, `app/screens.css`, no `app/icon.svg` | 8bbbabd | pass |
| B2 | Training on a localhost start page started with no tab; the explorer opened the GST portal (rule stop) | `chat/actions.ts:startTraining` dropped a localhost start URL | df491bd | pass |
| B3 | order-values refused the legal name because of "(As mentioned in PAN)" | `lib/order-values.ts:deniedName` | df491bd | pass |
| B4 | The value quoted from the order included the field name ("Legal Name Fakeco Two") | `lib/order-values.ts` (new `withoutLabel`) | 9657a99 | pass |
| B6 | Run tokens always 0 | `packages/ai-proxy/src/call.ts:logUsage` never updated `runs.tokens_total` | df491bd | pass |
| B7 | Human step titled with the stuck reason, not the action | `lib/engine/training.ts:manualChecked` | df491bd | pass |
| B8 | Chat "continue" during a human step set the run running and lost the step | `packages/db/src/runs.ts:closeGate` (now refuses while phase is stuck) | df491bd | pass |
| B9 | Unlabeled links saved with the page heading as label → replay ambiguous / blocked | `lib/engine/step-saver.ts:labelsOf`, `packages/resolver/src/index.ts:ruleMatch` (positional label, SHORTCUTS 206) | 9657a99 | pass |
| B10 | "teach a new one" lost the address in the order | `chat/actions.ts:startTraining` (new `urlInOrder`) | 353d4b9 | pass (AUTO tests use the same path) |
| B12 | A refusal in the chat read "run X failed, unknown" | `chat/actions.ts:refuse` | 353d4b9 | pass |
| B13 | "send email" → "which website?" → typing "gmail" (card or order box) was not understood; the reply became a new order; the question came back | `chat/actions.ts:answerSiteQuestion` accepted host names only; `startTraining` asked a free-text question | dd510f1 (D-104, order-site v2.0.0) | pass |
| B14 | Side panel kept a stale "not paired" line | `apps/extension/src/sidepanel.ts:renderAll` | 9657a99 | pass |
| B15 | Officer named "wikipedia article search officer officer"; gallery "sample officer officer" | `lib/engine/finish.ts:writeDraft` added " officer" to the name and the UI adds it again; `skills/templates/samples.ts` | 0f047d5, this commit | code fix; the existing officer row keeps its old name (rename it on the Officers page) |
| B16 | Replay "search wikipedia for shirt" pauses "portal page changed", 3 repairs, empty search | `lib/engine/loop.ts:onSnapshot` + `changedPage`: the search box's suggestion list gives a new page signature on the same URL, read as a portal release | not fixed | fail |
| B17 | A start page that never loads: the run stays "queued" with no message | `lib/engine/training.ts:onResult` ignored a failed snapshot WAIT | dd510f1 (D-105) | pass |
| B18 | "i entered it, continue" in the chat / run page: the run stalls, the extension refuses every act with "gate" | no server→extension signal when the gate is closed in the app; `apps/web/src/lib/ws/gateway.ts` + `apps/extension/src/background.ts` (new `gate_closed` frame) | 0f047d5 | pass |
| B19 | No extension: "Started. Open the Orchesh extension side panel…" while the run was already ended | `packages/shared/src/terms.ts:EXT_START_TERMS` | 1e94a2c | pass |
| B20 | A new training run took the user's other allowed tab (Wikipedia) instead of its own loading tab; away card named the wrong site | `apps/extension/src/background.ts:pickTab` (a loading tab has no URL for `tabs.query`), `training.ts:enterAway` | dd510f1 | pass |
| B21 | Gmail (owner, Brave, run 9812): the explorer clicked Compose 25 times, each shown "done, saved"; it never saw the compose window; the run stopped only at the token cap (121k) | (1) `apps/extension/src/page/snapshot.ts:isHidden` dropped the whole subtree of a `visibility:hidden` element, so a visible dialog inside a hidden dock never reached the snapshot (DB proof: one page signature across all Compose clicks in runs 9812, ea9e, 4224); (2) `packages/snapshot/src/core.ts:toBudgetTable` cut "everything else" from the end of the page, where the dialog is appended; (3) `apps/extension/src/background.ts:waitLoaded` fixed 300 ms sleep, no DOM-quiet wait; (4) `page/execute.ts:type` refused contenteditable; (5) no repeat guard in `lib/engine/training.ts:decide` | this commit (D-106 … D-109) | **not re-tested** (owner decision: no test run); fixture `http://localhost:4000/fixture/mail` is written but was not run |
| B22 | Gmail inbox (owner, Brave, run 01a20cda): "your turn: final submit" (SUBMIT gate) before any AI act, and again after continue | Not proven (no test run). Plausible causes from 0d36e85, all closed: (1) `apps/extension/src/page/snapshot.ts:isHidden` now walks into `visibility:hidden` wrappers, so a control Gmail re-shows by its own style but parks offscreen / opacity 0 / clipped / 0x0 (menus, feedback forms, preloaded dialogs) was read; (2) `packages/snapshot/src/dom.ts:innerName` names icon-only buttons by an inner `title` / `alt` / `aria-label`, and a gate word there opened a gate (`gates.ts:scanGates`). Fix: a re-shown part counts only when it is really on screen; an icon-named control (`icon` flag) guards only (code never clicks it; an AI click opens the gate, R4) and opens no gate by itself. Government portal rules unchanged. Dev log `gate: run <id> kind <K> by <role> "<label>"` in `lib/engine/training.ts:logGate` names the trigger | this commit | **not re-tested**; next owner run: read `gate:` lines in `.data/dev.log` |
| B23 | WhatsApp (owner, Brave, run …c166): the site opened before "start training" was meant; two rule cards for web.whatsapp.com (the second said "already confirmed"); a paused run could reopen the site on reconnect | `chat/actions.ts:placeOrder` posted the rule card at order time (`site-check.ts:siteCards`) and `startTraining` posted a second; `ws/gateway.ts:startFrame` sent `start_url` for a paused run and `apps/extension/src/background.ts:onStartFrame` opened it on every connect with no tab | this commit (D-110, D-111) | **not re-tested** (owner tests by hand) |
| B24 | WhatsApp loading screen ("End-to-end encrypted"): 59 acts, ~30 explorer calls per step, 120k tokens, the page "kept refreshing" | DB proof: `loop_state.training.recent` = 4 x `OPEN|||https://web.whatsapp.com`, each `moved: true`; dev log `els 0/3` (no control on the page). The explorer sent OPEN of the page the tab was on (a reload) again and again; `training.ts:repeatGuard` let it through because the reload counted as a URL change; nothing stopped AI calls on a page with no controls | this commit (D-112) | **not re-tested**; dev log should show `training: run … page loading` lines and no `explore:` lines with `els 0/` |
| F1 | Error card of a paused run read "failed" | `components/templates/renderers/run.tsx:ErrorTemplate`, `lib/cards/enrich.ts` (new `paused` fact) | dd510f1 | code fix; cards already in a thread keep their old facts |

## Findings not fixed (owner decision or AI judgement)

| Id | What | Why not fixed |
|---|---|---|
| B11 | The explorer cannot read link texts on the first visit to a page (value-blind: link text is a label only once seen in 2 sessions), so it guesses links (went to the TRN link twice) | Design trade-off of the value-blind rule; needs an owner decision |
| B16 | Replay pauses on in-page DOM changes (autocomplete lists) | Options: ignore a new signature on the same URL path when the next step still resolves, or exclude listbox options from the signature. Changes a drift guard, so left for the owner |
| F2 | Training saves a human step that was a URL navigation; replay cannot do it (blocked) | Needs a rule for saving navigations as OPEN steps |
| F3 | The explorer said DONE after filling only the 3 fields the order named | AI judgement |
| F4 | Save card says "4 yours", save page "3 yours" | Two different counts (gates + human steps vs gates); low |
| F5 | agent_suggest card shows "0 tok" while a ~5.7k route call was made | The card counts the run, the route call has no run |
| F6 | A value typed in the order box while a run waits is not kept ("Reply not kept"); the card is shown again | As designed (values only through the card), but the card is posted a second time |
| F7 | Two identical run_progress cards for one replay run | Duplicate card on start; low |
| F8 | rule_confirm card keeps its buttons after "stop" was chosen | The rule is saved; the card does not show the choice |
| F9 | Side panel allowed-sites list shows a new host only after a refresh | Low |
| F10 | Run page "browser" shows "brave browser" while the run is in Chromium | SHORTCUTS 180 (the owner's Brave is connected to the same server) |
| F11 | In dev, edits to shared files sent the browser into a reload loop until the dev server was restarted | Dev-only (HMR) |

## Next items after B21

| # | What | Why not now |
|---|---|---|
| N1 | Main-world history hook (flowprint `main-world/hooks.js:792`) so an SPA route change (pushState) is seen at once | **Built** on branch `loop/flowprint-port` (loop 1.4, D-117): `hook.js` in the MAIN world beside `content.js`. Unit-tested; not yet run in a real browser |
| N2 | Run the fixture `/fixture/mail` (simulator) as an E2E: one Compose click, To / Subject / body typed, stop at Send, no duplicate steps | Owner stopped all test runs for this fix |
| N3 | B11 (link texts on the first visit) is NOT the same root cause: it is the value-blind static-text rule. Only icon-only links / buttons got a name (inner alt / aria-label / title) | Owner decision still open |
| N4 | Screenshots: the explorer never gets a screenshot (value-blind table only). "screenshots off" in the side panel is the evidence capture (one masked shot before the final submit, one receipt); it does not change what the explorer sees | Not in scope |

## Not tested and why

| What | Why |
|---|---|
| Myntra steps (search, product, size), tokens per Myntra step | The site refuses the headless browser (bot block). Owner can run it in Brave |
| Any real sign-in (Google, Microsoft, Myntra) | Forbidden: no real accounts |
| Pause / resume from the side panel (run page pause/resume was tested) | The panel was not open in the last driver sessions; the panel buttons send the same control frames |
| Training "upload a guide" and "i will show you" (demo) | Not in the scenario list; time |
| Prepare + check mode | Not in the scenario list |
| Replay with a missing value answered on the card to the end | Stopped after the values card appeared (S3 already covered a full replay) |

## Tokens

| Scenario | Tokens (all purposes) | Notes |
|---|---|---|
| S0–S1 | ~0 | no AI calls |
| S2 (two simulator trainings + probes) | ~60k | run 955c: 24.6k total for 9 steps |
| S3 (replays) | ~4k | 1.0–1.1k per replay (route + order-values only) |
| S4 (Wikipedia training + replay) | ~31k | training 15.8k, failed replay 15.2k (3 repairs) |
| Site choice + S5 + S6 (send email, legality reads, AUTO tests) | ~75k | legality (terms reading) is the big one: 4 calls, 46.7k input |
| S7, S8 | ~5k | route calls only |
| Earlier probes and re-tests in this job | rest | |
| **Total this job** | **227,032** | `ai_usage` before 265,159, after 492,191 |

Tokens per training step (explore calls only, from `ai_usage`):

| Run | Site | Steps | Explore tokens | Per step |
|---|---|---|---|---|
| 955c | simulator | 9 | 22,680 | 2.5k (2.7k with tidy) |
| 4869 | simulator | 9 | 22,451 | 2.5k |
| 1e9c | en.wikipedia.org | 2 | 13,490 | 6.7k (7.9k with tidy) |
| 0719 (owner, before this job) | myntra.com | 8 | 67,318 | 8.4k |
| e6c7 (owner, before this job) | myntra.com | 13 | 106,875 | 8.2k |

A simulator explorer call: 117–368 uncached input + ~1.9k cache read + 90–160 output. A Wikipedia call: ~3.2k
uncached input (182 of 387 elements sent). Replay: 0 AI tokens per step when every step resolves by rule.

## For the owner

- The extension changed (dd510f1, 0f047d5): rebuild is in `apps/extension/dist`; **reload it in Brave**
  (brave://extensions → Orchesh → reload).
- Hand tests for the three sign-in flows (real accounts, not done here):
  1. "send email" → Gmail → sign in to Google on the away card → the run goes on in Gmail by itself.
  2. "order a pant" → Myntra (in Brave, where the site loads) → sign in to Myntra when asked; stop before checkout.
  3. "post a message to my team" → pick Microsoft Teams / Outlook → Microsoft sign-in on the away card → the run goes on.
