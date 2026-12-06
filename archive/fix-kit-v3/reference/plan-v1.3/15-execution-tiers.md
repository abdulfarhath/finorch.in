# 15 — Execution Tiers, Browser Hand-off and Live View

Version 1.4 · 21 Nov 2026 · Style: tables first, simple English (ASD-STE100).
Decisions: D-043 to D-050 (`docs/10-decisions-log.md`).

This doc adds 3 outside ideas to the plan:

| Source | What it is | How we use it |
|---|---|---|
| github.com/goodnight000/api-anything (MIT) | Learns a website request once, then calls it as plain HTTP. No LLM in the learn step. | **Tier 0** for read-only steps (v2). Library or copied code, `--local-only`. |
| github.com/browser-use/jev-ultrafast (MIT, MVP) | Fast browser agent: numbered element table, op + target in one call, no screenshots. | **Copy the ideas** into our AI repair / Teach mode (v1). Do not use the package (needs TypeSafe + other LLM keys). |
| Cloudflare Browser Run (Live View + Human in the Loop) | Hosted cloud browser with an interactive live link (`live.browser.run`) and a built-in hand-off. | **Option** behind a browser adapter. Steel in AWS Mumbai stays the default. |

---

## 1. Execution tiers

```
                     STEP IN A MISSION / RUN
                            |
                            v
              +----------------------------+
              | Step type?                 |
              +----------------------------+
   read-only, |            | normal        | login / captcha / OTP /
   site allows|            | step          | Aadhaar / pay / submit / DSC
              v            v               v
 +-----------------+ +-----------------+ +--------------------------+
 | TIER 0 (v2)     | | TIER 1 (v1)     | | HUMAN CHECKPOINT (v1)    |
 | api-anything    | | Recipe replay   | | Live view link; user     |
 | plain HTTP      | | Playwright in   | | types in the real portal |
 | 0 tokens, <1 s  | | Steel browser   | | AI hidden, no recording  |
 | --local-only    | | 0 tokens        | | "Done" -> run resumes    |
 +-----------------+ +-----------------+ +--------------------------+
        | fail               | page changed
        +--------->----------+
                             v
               +-------------------------------+
               | TIER 2 (v1) AI repair / Teach |
               | Claude, jev-style loop:       |
               | - element table, no screenshot|
               | - op + target in 1 call       |
               | - fixed ops incl. BLOCKED     |
               | - target = real DOM node only |
               | - verify after DONE           |
               | - masked (tokens only)        |
               +-------------------------------+
                             |
                             v
               fixed step saved to recipe --> next run = Tier 1
```

| Tier | Name | When | Tokens | Version |
|---|---|---|---|---|
| 0 | API call (api-anything) | Read-only step; site rule "API call allowed = yes"; not a government portal | 0 | v2 |
| 1 | Recipe replay (Playwright) | Every recorded step | 0 | v1 |
| 2 | AI repair / Teach (Claude, jev-style) | Page changed, or first run in Teach mode | Yes (low) | v1 |
| H | Human checkpoint | Login, captcha, OTP, Aadhaar, GSK, DSC, EVC, payment, submit, or AI returns `BLOCKED` | 0 | v1 |

---

## 2. Tier 0 — api-anything (v2)

| # | Rule |
|---|---|
| T0.1 | Read-only operations only. Writes stay OFF. |
| T0.2 | Run with `--local-only`. No shared catalog search, no sharing of learned operations, no repair reports. |
| T0.3 | Session cookies are kept in the KMS token vault, not on disk. Run in our AWS Mumbai account. |
| T0.4 | Each site needs a rule `api_call_allowed = yes`. The AI proposes, the human confirms once (same as other rules, D-004). |
| T0.5 | Government portals (GST, MCA, Income Tax, EPFO, etc.) = always `no`. |
| T0.6 | Result `blocked` or failure → fall back to Tier 1. |
| T0.7 | Response JSON goes through the page filter before any AI sees it. |
| T0.8 | Check the LICENSE file before code is copied (R12 supply-chain rule). |

| Agent | Tier 0 use |
|---|---|
| GST Agent | NO |
| Shopping Agent | YES — prices, stock |
| Reports Agent | YES — reads from the user's own web app |
| New taught agents | Only after the legality check |

---

## 3. Tier 2 — AI repair with the jev pattern (v1)

### 3.1 Loop

```
 page ─► element table (a11y tree, visible controls only, numbered)
         [1] textbox "Legal name"   [2] button "Save & Continue" ...
          │  values replaced by tokens (page filter, doc 03 §3)
          ▼
 Claude tool call: act({op, target_id, text_var?})       ← 1 round trip
          │  op ∈ CLICK | TYPE | SELECT | SCROLL_UP | SCROLL_DOWN | WAIT | DONE | BLOCKED
          ▼
 executor checks: target_id exists in this table · page not changed · element not covered
          │  TYPE uses a variable name (client.pan) → swap-back in browser worker
          ▼
 DONE → independent outcome check (expected text / URL / field values)
 BLOCKED → your_turn card (human checkpoint)
          ▼
 step written to recipe draft → user approves new skill version
```

### 3.2 Rules

| # | Rule | Reason |
|---|---|---|
| J1 | Default input = element table. Screenshot only as last resort, masked. | Fewer tokens, less PII |
| J2 | One tool call returns op + target together | Faster, fewer calls |
| J3 | Fixed op list. No free JS, selectors, coordinates or shell from the model. | Prompt-injection safety |
| J4 | Target must be an ID from the current table | Model cannot invent targets |
| J5 | Freshness + occlusion check before each action | Fewer wrong clicks |
| J6 | `BLOCKED` op → human checkpoint | AI never solves captcha/OTP |
| J7 | `DONE` needs an independent check | No false success |
| J8 | Each AI step becomes a recipe step | Next run is Tier 1, 0 tokens |
| J9 | Use only Claude via our AI proxy (user's key) | Keeps D-037 and BYO-key rule |

---

## 4. Live view and human hand-off

### 4.1 How the user types an OTP

The live view is an interactive remote browser, not a one-way video.

```
  USER'S SCREEN (Orchesh)                          CLOUD BROWSER (Mumbai)
 +------------------------------------+          +------------------------------+
 | Run 206 - "Your turn: enter OTP"   |          |  GST portal                  |
 | +--------------------------------+ |  picture |  +------------------------+  |
 | |  LIVE VIEW                     | | <======= |  | Enter OTP: [______]    |  |
 | |   Enter OTP: [ 4 8 2 _ ] <- you| |          |  | [ Verify ]             |  |
 | |   [ Verify ]  <- you click     | | =======> |  +------------------------+  |
 | +--------------------------------+ |  mouse + |                              |
 | [Take over]  [Done, continue]      |  keys    |                              |
 +------------------------------------+          +------------------------------+
```

| # | Event | Who |
|---|---|---|
| 1 | Run reaches a checkpoint and pauses (DBOS wait) | Orchesh |
| 2 | `your_turn` card + notification | Orchesh |
| 3 | AI hidden; tracing and screenshots stop | Orchesh |
| 4 | User opens live view / Take over and acts in the real portal | User |
| 5 | User presses Done, continue | User |
| 6 | Orchesh checks the page result, then replay continues | Orchesh |

| Checkpoint | In live view (v1) |
|---|---|
| Login, captcha, OTP, Aadhaar OTP, EVC, payment, submit | Yes |
| DSC | No (USB token on user's PC). v1 = manual sign + upload receipt. v2 = local runner. |

### 4.2 Live view link rules

| # | Rule |
|---|---|
| L1 | One link per run, short expiry (about 5–15 min), signed-in owner only |
| L2 | Page/tab mode only. No DevTools mode (it shows DOM, console, network). |
| L3 | Session recording OFF |
| L4 | Keystrokes go from viewer to browser. Orchesh does not log them. |
| L5 | No AI snapshot during the checkpoint |
| L6 | Mobile: tap the field, the phone keyboard opens |

---

## 5. Browser adapter (Steel default, Cloudflare option)

```
          run engine
              │
              ▼
   BrowserProvider interface
   ├─ startSession(region) ─► cdpUrl
   ├─ liveViewUrl(sessionId, mode="tab", expiresIn)
   ├─ handoff(sessionId, instructions) ─► waits for Done / Failed / timeout
   ├─ endSession(sessionId)   (wipe)
   │
   ├─► SteelProvider       (default, AWS Mumbai, self-hosted)
   └─► CloudflareProvider  (option; only if Q-032 = data stays in India)
```

| Check | Cloudflare Browser Run | Steel in AWS Mumbai |
|---|---|---|
| Interactive live link | Yes | Yes |
| Built-in hand-off (Done / Failed) | Yes | Build it (DBOS + `your_turn`) |
| Playwright | Yes | Yes |
| Data stays in India | Not confirmed (region control = Enterprise add-on) | Yes |
| Session recordings | Built in — must be OFF | We control |
| DevTools mode in link | Exists — must block | Not exposed |
| Setup effort | Low | Medium |
| Lock-in | Cloudflare CDP commands | Open source |

---

## 6. Evidence screenshot rule

| Moment | Stored screenshot (masked) |
|---|---|
| After each form page is filled | 1 |
| Before final submit (for `field_review`) | 1 |
| Result page (ARN / receipt) | 1 + receipt PDF |
| During any checkpoint | Never |
| AI snapshots (Tier 2) | Never stored |
| Extra | Skill author may mark extra steps |

---

## 7. Gains

| Measure | Before | After |
|---|---|---|
| Read steps | Browser, about 5–30 s | API call, under 1 s (v2) |
| AI repair tokens | Screenshot + DOM | Element table only |
| Prompt-injection risk | Medium | Low (fixed ops, real DOM targets) |
| Browser vendor risk | Steel only | Swappable |
