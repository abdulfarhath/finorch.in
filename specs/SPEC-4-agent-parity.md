# SPEC-4 — FINORCH works like a Claude Code agent (Part J, milestone M12)

Frozen 6 Dec 2026. Copied from the owner's Part J plan (6 Dec 2026) at the restructure (D-restructure1).
State: **done except J1** (the owner's live test). Code: merges cb697e6, 8a26828, review fixes 7ad94ae (D-rev12).
Plan items: `loop/fix_plan.json`, milestone `M12-J`.

Note: the loop's own milestone `M12` in `loop/fix_plan.json` is a different thing (snapshot reach, SPEC-3).

## Goal

Owner, 6 Dec: FINORCH must work like a Claude Code agent that does browser automation (for example a GST
registration agent). It fills the login and shows one card [signed in]. The user logs in and presses it. It asks
for the captcha. It fills everything, asks before Submit, and clicks when the user says yes. Mid-chat the user can
ask for something else. It learns.

Our only new idea: at the end there is a saved script (a saved subagent). The next run of the same task replays
it with far fewer tokens. Everything else works like Claude Code.

## Owner decisions (6 Dec)

| Row | Decision |
|---|---|
| D-cc1 | Login: code fills the user name AND the saved password from the vault. The AI never sees them. The user types the captcha and presses Login. This changes R4 for the password field only. |
| D-cc2 | Next / Continue / Save: the agent clicks by itself. Submit / Send / File: it asks in chat "Click Submit?" [Yes] [No, do this instead]. On Yes it clicks. Payment, OTP, captcha, DSC/EVC signing stay the user's. Replaces D-108. |

## Gap table (Claude Code agent vs FINORCH before Part J)

```
+----+----------------------------+-------------------------------+-----------------------------+------+
| #  | Claude Code agent          | FINORCH before Part J         | What we took                | Item |
+----+----------------------------+-------------------------------+-----------------------------+------+
| 1  | One brain reads every      | M10 brain, not tested with    | Live test with real model   | J1   |
|    | message, replies in words  | the real model                |                             |      |
| 2  | Plan as a todo list,       | One-line plan, no list        | Live checklist in chat      | J2   |
|    | ticked live                |                               |                             |      |
| 3  | Permission prompt          | Never clicked final Submit    | "Click Submit?" [Yes] [No]  | J3   |
| 4  | Fills credentials          | Typed the user name only      | Code fills name + vault     | J4   |
|    |                            |                               | password; user presses Login|      |
| 5  | Hand-off card              | Gate card + auto-continue     | One sentence + one button   | J5   |
| 6  | Interrupt any time         | Guidance used from next step  | abort_step cuts the step    | J6   |
| 7  | Side task mid-chat         | "task already open"           | Park run, side task, resume | J7   |
| 8  | Question with options      | No option buttons             | ask_choice, 2-4 options     | J8   |
| 9  | Remembers the whole chat   | Last 12 turns                 | Rolling summary; rule line  | J9   |
| 10 | You see what it sees       | User saw nothing              | "What I see" grey line      | J10  |
| 11 | Ends with a summary        | Result card + [Save]          | Summary + token saving      | J11  |
+----+----------------------------+-------------------------------+-----------------------------+------+
```

Kept on purpose (better than a plain Claude Code agent): the AI never sees a real value (R2/R3); payment, OTP,
captcha and signing stay the user's; the saved script.

## Items

| Item | What | State | Decision row |
|---|---|---|---|
| J1 | Live test of the brain: the owner's WhatsApp transcript and the `/lite/*` simulator flow against the real small model. Tune `prompts/system/brain.md` from what is seen. | OPEN (owner runs it; the agent makes no paid calls) | — |
| J2 | Live plan list: one plan card per run, updated in place, ticked from run events. | done | D-cc3 |
| J3 | Ask, then click: SUBMIT/SEND gate becomes an approve gate [Yes] [No, do this instead]. Yes = the extension clicks the element saved at gate open (fingerprint check). Replay asks again. | done | D-cc2, D-rev12 |
| J4 | Login fill: value kind `secret` (`isSecretName`), typed by the extension, never in a prompt, log or card. No saved password: ask once with a masked input. | done (not done: login fill on replay) | D-cc1, D-rev12 |
| J5 | Hand-off words: one sentence + one button per kind (signed in / captcha done / OTP done). Auto-continue stays. | done | D-cc10 |
| J6 | Interrupt now: `abort_step` frame (zod + `apps/extension/CONTRACT.md`); guidance used on the next step. | done | D-cc7 |
| J7 | Side task: start() with an open run parks it, runs the new task, then asks "Back to <goal>?" [resume]. | done (migration 0014) | D-cc4 |
| J8 | `ask_choice(question, options[2-4])`: code-built buttons send the option text as a user message. | done | D-cc5 |
| J9 | Memory: rolling summary of turns older than 12; "using your rule: ..." line. | done | D-cc6 |
| J10 | What I see: grey line with page title + current field label (value-blind). | done | D-cc11 |
| J11 | End summary: what was done + "Saved as <name>: next time about N tokens instead of M". | done | D-cc12 |

## Checks

- Unit (done, in `pnpm test`): the approve gate never clicks without Yes; a page cannot fake Yes; PAYMENT is never
  approvable; the password is never in a prompt, log or card; park/resume; option buttons are code-built.
- Live (owner, J1): `/lite/*` flow and WhatsApp. Login filled, captcha by the owner, "Click Submit?" then Yes
  clicks. Mid-run "first check my email" gives a side task, then "Back to ...?". The second run uses the saved
  script with fewer tokens.
